import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { WebSocket } from 'ws'
import { duel } from '../packages/contracts/index.ts'
import type { Collection, MatchReview, QueueStatus } from '../packages/contracts/index.ts'
import { Bot, begin, lobby, openQuestion, serve } from './support/live.ts'
import type { Live } from './support/live.ts'

let app: Live
before(async () => { app = await serve() })
after(() => app.stop())

test('two real clients play eight questions, agree on the winner and rematch', async () => {
  const [a, b] = await lobby(app.url, ['Ada', 'Bo'], duel) as [Bot, Bot]
  await begin([a, b])
  let last: string | undefined
  for (let i = 0; i < 8; i++) {
    await openQuestion([a, b], last)
    assert.deepEqual(a.room.question, b.room.question)
    assert.equal(a.room.startAt, b.room.startAt)
    assert.ok(Math.abs(a.client.serverNow() - b.client.serverNow()) < 25, 'clocks agree')
    last = a.room.question!.instanceId
    if (a.room.question!.input.kind === 'search') assert.equal(await a.guess(false), 'retry')
    assert.equal(await a.guess(true), 'locked')
    const seen = await b.until(r => r.players.find(p => p.name === 'Ada')!.locked)
    assert.equal(seen.reveal, null); assert.equal(seen.phase, 'active')
    assert.equal((await b.client.send({ type: 'pass', ...b.target }) as { status: string }).status, 'locked')
    await Promise.all([a, b].map(x => x.until(r => r.phase !== 'active')))
  }
  const [ra, rb] = await Promise.all([a, b].map(x => x.until(r => r.phase === 'results')))
  assert.deepEqual(ra, rb); assert.deepEqual(ra!.winnerIds, [a.client.selfId])
  const review = await b.client.get<MatchReview>(`/api/v1/matches/${ra!.matchId}/review`)
  assert.equal(review.questions.length, 8); assert.equal(review.players.find(p => p.name === 'Ada')!.correct, 8)
  const stranger = await new Bot(app.url, 'Cy').enter()
  await assert.rejects(stranger.client.get(`/api/v1/matches/${ra!.matchId}/review`), { code: 'not_found' })
  await Promise.all([a, b].map(x => x.client.send({ type: 'rematch', matchId: ra!.matchId! })))
  const again = await a.until(r => r.phase === 'preparing')
  assert.notEqual(again.matchId, ra!.matchId); assert.ok(again.revision > ra!.revision)
  // No server message before a reveal contained the answer.
  for (const m of b.log) if (m.type === 'snapshot' && m.room.question && !m.room.reveal) assert.ok(!JSON.stringify(m).includes('"answer"'))
  for (const x of [a, b, stranger]) x.client.close()
})
test('brief trace: jjk, Enter, private retry, attac, Enter, correct lock', async () => {
  const bots = await lobby(app.url, ['Ada', 'Bo'], { ...duel, seriesId: 'attack-on-titan', categories: ['scenes'], count: 1 })
  await begin(bots); await openQuestion(bots)
  const [a, b] = bots as [Bot, Bot], quiet = b.log.length
  const first = await a.type('jjk'); assert.deepEqual([first.picked!.id, first.status], ['jujutsu-kaisen', 'retry'])
  assert.equal(b.log.length, quiet, 'the rival hears nothing about a wrong guess')
  const second = await a.type('attac'); assert.deepEqual([second.picked!.id, second.status], ['attack-on-titan', 'locked'])
  assert.deepEqual(await b.type('zzzzqq'), { picked: null, status: null }, 'no match means no network guess')
  bots.forEach(x => x.client.close())
})
test('dropped connection mid-question: same seat, same lock, retried command applied once', async () => {
  const bots = await lobby(app.url, ['Ada', 'Bo'], { ...duel, count: 1 }), [a, b] = bots as [Bot, Bot]
  await begin(bots); await openQuestion(bots)
  await a.guess(true); const start = a.room.startAt
  a.sockets.at(-1)!.terminate()
  await b.until(r => !r.players[0]!.connected)
  const pending = a.client.send({ type: 'guess', selectedId: 'naruto', ...a.target }) // sent while offline
  const r = await pending; assert.equal(r.type === 'ack' && r.status, 'locked')
  assert.equal(a.client.status, 'online'); assert.equal(a.room.startAt, start); assert.ok(a.room.players[0]!.locked)
  const command = { type: 'guess', selectedId: b.oracle().acceptedIds[0]!, ...b.target } as const
  const one = await b.client.send(command, 'same-id'), two = await b.client.send(command, 'same-id')
  assert.deepEqual(one, two)
  const end = await a.until(r => r.phase === 'reveal'); assert.equal(end.reveal!.outcomes.filter(o => o.playerId === b.client.selfId).length, 1)
  bots.forEach(x => x.client.close())
})
test('eight clients share one party match', async () => {
  const bots = await lobby(app.url, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], { ...duel, capacity: 8, count: 2 })
  await assert.rejects((await new Bot(app.url, 'I').enter()).client.send({ type: 'join', code: bots[0]!.room.code }), { code: 'room_full' })
  await begin(bots); let last
  for (let q = 0; q < 2; q++) {
    await openQuestion(bots, last); last = bots[0]!.room.question!.instanceId
    await bots[0]!.guess(true)
    await Promise.all(bots.slice(1).map((b, i) => i % 2 ? b.guess(true) : b.client.send({ type: 'pass', ...b.target })))
    await Promise.all(bots.map(b => b.until(r => r.phase !== 'active')))
  }
  const ends = await Promise.all(bots.map(b => b.until(r => r.phase === 'results' || r.reason === 'sudden_death')))
  assert.equal(new Set(ends.map(e => JSON.stringify(e.players.map(p => [p.id, p.score])))).size, 1)
  bots.forEach(b => b.client.close())
})
test('quick match pairs compatible players and starts when both are ready', async () => {
  const [a, b, c] = await Promise.all(['Ada', 'Bo', 'Cy'].map(n => new Bot(app.url, n).enter())) as [Bot, Bot, Bot]
  const rules = { ...duel, count: 3 }
  assert.equal((await a.client.post<QueueStatus>('/api/v1/queue', { rules })).status, 'waiting')
  assert.equal((await c.client.post<QueueStatus>('/api/v1/queue', { rules: { ...rules, count: 12 } })).status, 'waiting', 'a different match length does not pair')
  const mb = await b.client.post<QueueStatus>('/api/v1/queue', { rules }), ma = await a.client.get<QueueStatus>('/api/v1/queue')
  assert.ok(ma.status === 'matched' && mb.status === 'matched' && ma.code === mb.code)
  if (ma.status !== 'matched') return
  await assert.rejects(c.client.send({ type: 'join', code: ma.code }), { code: 'room_full' })
  for (const x of [a, b]) await x.client.send({ type: 'join', code: ma.code })
  await a.until(r => r.players.length === 2)
  for (const x of [a, b]) await x.client.send({ type: 'ready', ready: true, revision: x.room.revision })
  await b.until(r => r.phase === 'preparing')
  for (const x of [a, b, c]) x.client.close()
})
test('protocol edges: malformed, unauthenticated, cross-site, wrong subprotocol, flooding', async () => {
  const bot = await new Bot(app.url, 'Ada').enter(), ws = bot.sockets[0]!
  const next = () => new Promise<any>(ok => ws.once('message', d => ok(JSON.parse(String(d)))))
  let p = next(); ws.send('{nope'); assert.equal((await p).code, 'bad_message')
  p = next(); ws.send(JSON.stringify({ type: 'guess', requestId: 'q1' })); const m = await p; assert.deepEqual([m.code, m.requestId], ['bad_message', 'q1'])
  await assert.rejects(bot.client.send({ type: 'join', code: 'NOPE22' }), { code: 'room_not_found' })
  await assert.rejects(bot.client.send({ type: 'ready', ready: true, revision: 0 }), { code: 'no_room' })
  await assert.rejects(bot.client.send({ type: 'create', rules: { ...duel, mode: 'focus' } }), { code: 'bad_rules' })
  const dial = (o: object, proto = 'aniq.v1') => new Promise<string>(ok => { const s = new WebSocket(app.url.replace('http', 'ws') + '/ws', proto, o); s.on('unexpected-response', (_q, r) => ok(String(r.statusCode))); s.on('open', () => { s.close(); ok('open') }); s.on('error', () => {}) })
  assert.equal(await dial({}), '401'); assert.equal(await dial({ headers: { cookie: bot.cookie, origin: 'https://evil.example' } }), '403')
  assert.equal(await dial({ headers: { cookie: bot.cookie } }, 'other'), '400')
  const codes: string[] = []; ws.on('message', d => { const x = JSON.parse(String(d)); if (x.type === 'error') codes.push(x.code) })
  for (let i = 0; i < 80; i++) ws.send(JSON.stringify({ type: 'leave', requestId: `f${i}` }))
  await new Promise(ok => setTimeout(ok, 200)); assert.ok(codes.includes('rate_limited'))
  bot.client.close()
})
test('a second tab replaces the first instead of duplicating the seat', async () => {
  const a = await new Bot(app.url, 'Ada').enter(); await a.client.send({ type: 'create', rules: duel })
  const tab = new Bot(app.url, 'Ada'); tab.cookie = a.cookie; await tab.client.connect()
  await new Promise(ok => setTimeout(ok, 50)); assert.equal(a.client.status, 'replaced')
  await tab.client.send({ type: 'resume', code: a.room.code, lastRevision: -1 }); assert.equal(tab.room.players.length, 1)
  tab.client.close()
})
test('HTTP: catalogue pinning, immutable images, spoilers, presets, second device, honest counts', async () => {
  const a = await new Bot(app.url, 'Ada').enter(), m = await a.client.manifest()
  const c = await a.client.catalogue('anime', m.anime!); assert.ok(c.entries.length >= 100)
  await assert.rejects(a.client.catalogue('anime', 'abc123'), { code: 'catalogue_changed' })
  const hash = [...app.content.current.assets.values()][0]!.hash
  const img = await fetch(`${app.url}/assets/${hash}.webp`); assert.match(img.headers.get('cache-control')!, /immutable/); assert.equal(img.headers.get('content-type'), 'image/webp')
  assert.ok((await fetch(`${app.url}/assets/${hash}/480.webp`)).ok)
  for (const p of ['/assets/../package.json', '/assets/%2e%2e%2fpackage.json', '/api/v1/nope', '/assets/' + 'a'.repeat(32) + '.webp']) assert.equal((await fetch(app.url + p, { headers: { cookie: a.cookie } })).status, 404)
  assert.deepEqual(await a.client.post('/api/v1/me/spoilers', { excluded: ['naruto'] }, 'PUT'), { excluded: ['naruto'] })
  await assert.rejects(a.client.post('/api/v1/me/spoilers', { excluded: ['x'] }, 'PUT'), { code: 'bad_spoilers' })
  assert.equal((await a.client.post<{ presets: unknown[] }>('/api/v1/me/presets/Friday%20night', duel, 'PUT')).presets.length, 1)
  const { code } = await a.client.post<{ code: string }>('/api/v1/me/link', {}), phone = new Bot(app.url, 'x')
  assert.equal((await phone.client.post<{ name: string }>('/api/v1/guest/link', { code })).name, 'Ada')
  assert.deepEqual(await phone.client.get('/api/v1/me/spoilers'), { excluded: ['naruto'] })
  await assert.rejects(phone.client.post('/api/v1/guest/link', { code }), { code: 'bad_link' })
  assert.equal((await fetch(`${app.url}/api/v1/me/spoilers`, { method: 'PUT', body: '{}', headers: { cookie: a.cookie, origin: 'https://evil.example', 'content-type': 'application/json' } })).status, 403)
  const stats = await a.client.get<{ playable: { questions: number }; fixtures: number }>('/api/v1/content'); assert.equal(stats.playable.questions, 0); assert.ok(stats.fixtures > 0)
  assert.equal((await a.client.get<Collection>('/api/v1/me/collection')).cards.length, 0)
  a.client.close(); phone.client.close()
})
test('stopping the server mid-match is clean: no timer or socket touches closed storage', async () => {
  const own = await serve({ graceMs: 30, graceBudgetMs: 30 }), bots = await lobby(own.url, ['Ada', 'Bo'], duel)
  await begin(bots); await openQuestion(bots)
  await own.stop(); await new Promise(ok => setTimeout(ok, 150)) // an uncaught error here would fail the run
})
test('a storage failure does not end the live match', async t => {
  const own = await serve(), bots = await lobby(own.url, ['Ada', 'Bo'], { ...duel, count: 1 }), log = t.mock.method(console, 'error', () => {})
  own.store.settled = () => { throw new Error('disk full') }
  await begin(bots); await openQuestion(bots); await bots[0]!.guess(true); await bots[1]!.client.send({ type: 'pass', ...bots[1]!.target })
  await bots[1]!.until(r => r.phase === 'results'); assert.equal(log.mock.callCount(), 1)
  await own.stop()
})
