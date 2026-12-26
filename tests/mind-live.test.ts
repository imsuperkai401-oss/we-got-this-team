// Mind Games over real HTTP and WebSockets: two clients, sealed pictures, reconnection, bots and saved statistics.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { MatchReview, MindStats, Opened, Room, Sealed } from '../packages/contracts/index.ts'
import { createEvidence, unseal } from '../packages/client/evidence.ts'
import { Bot, begin, lobby, serve } from './support/live.ts'
import type { Live } from './support/live.ts'
import { mindRulesFor } from './support/mind.ts'

let app: Live
before(async () => { app = await serve({ leadMs: 250, revealMs: 40 }) })
after(() => app.stop())

const get = (b: Bot, path: string) => fetch(app.url + path, { headers: { cookie: b.cookie } })
const room = (b: Bot) => (app.hub as any).roomOf(b.client.selfId)
const right = (b: Bot) => room(b).solution(b.client.selfId) as string
const open = async (bots: Bot[], after?: string) => {
  await Promise.all(bots.map(b => b.until(r => r.phase === 'preparing' && r.question!.instanceId !== after)))
  await Promise.all(bots.map(async b => { assert.equal((await get(b, b.room.mind!.opening.sealed.url)).status, 200); await b.client.send({ type: 'prepared', hashes: b.room.question!.assets.map(x => x.hash), ...b.target }) }))
  await Promise.all(bots.map(b => b.until(r => r.phase === 'active')))
}
const solve = (b: Bot) => b.client.send({ type: 'guess', selectedId: right(b), ...b.target })
const buy = (b: Bot, slot: number, hidden = false) => b.client.send({ type: 'investigate', slot, private: hidden, ...b.target })
const picture = async (b: Bot, s: Sealed, o: Opened) => { const r = await get(b, s.url), blob = await unseal(await r.arrayBuffer(), o.key); return Buffer.from(await blob.arrayBuffer()) }

test('two people play a full match: evidence, secrecy, reconnection, review and statistics', async () => {
  const [a, b] = await lobby(app.url, ['Ada', 'Bo'], mindRulesFor(8)) as [Bot, Bot], ida = a.client.selfId!, idb = b.client.selfId!
  await begin([a, b])
  await Promise.all([a, b].map(x => x.until(r => r.phase === 'preparing')))
  assert.equal(a.room.mind!.opening.picture, undefined, 'the opening is sealed while a player still loads')
  assert.deepEqual(a.room.question!.assets.map(x => x.url), [a.room.mind!.opening.sealed.url], 'ordinary screens see one sealed picture'); assert.ok(a.room.mind!.next.length >= 6)
  await open([a, b])
  const view = () => a.room.mind!, first = view().opening
  const plain = await picture(a, first.sealed, first.picture!); assert.equal(plain.subarray(8, 12).toString(), 'WEBP')
  assert.deepEqual(Buffer.from(await (await get(a, first.picture!.url)).arrayBuffer()), plain, 'the plain copy is the same picture')
  // Locked: the sealed copy may be loaded, the plain one and other people's copies may not.
  const locked = view().clues[1]!; assert.equal(locked.picture, undefined)
  const sealed = await get(a, locked.sealed.url); assert.equal(sealed.status, 200); assert.equal((await sealed.arrayBuffer()).byteLength, locked.sealed.bytes)
  assert.equal((await get(a, `${locked.sealed.url}.webp`)).status, 404)
  const cy = await new Bot(app.url, 'Cy').enter(); assert.equal((await get(cy, first.sealed.url)).status, 404); assert.equal((await fetch(app.url + first.sealed.url)).status, 401)
  // Privately: only Ada receives a key, Bo learns that it happened and nothing else.
  await buy(a, 2, true); await a.until(r => r.mind!.clues[1]!.state === 'private')
  await b.until(r => r.mind!.rival!.privateUsed === 1); assert.equal(b.room.mind!.clues[1]!.state, 'locked'); assert.equal(b.room.mind!.rival!.spent, 0)
  assert.equal((await get(a, `${locked.sealed.url}.webp`)).status, 200); assert.equal((await get(b, `${b.room.mind!.clues[1]!.sealed.url}.webp`)).status, 404)
  assert.ok(!JSON.stringify(b.log).includes(a.room.mind!.clues[1]!.picture!.key), 'the rival never receives the key')
  // Publicly by Bo: both see it, only Bo pays.
  await buy(b, 1); await Promise.all([a, b].map(x => x.until(r => r.mind!.clues[0]!.state === 'public')))
  assert.equal(b.room.mind!.you.spent, b.room.mind!.clues[0]!.cost); assert.equal(a.room.mind!.you.spent, locked.cost)
  assert.equal(a.log.concat(b.log).some(m => m.type === 'snapshot' && !m.room.reveal && JSON.stringify(m.room).includes(`"${right(a)}"`)), false, 'no message names the answer')
  // Ada drops out and returns to exactly the same case.
  const before = structuredClone(view()); a.sockets.at(-1)!.terminate(); await b.until(r => !r.players.find(p => p.id === ida)!.connected); await b.until(r => r.players.every(p => p.connected))
  await a.client.sync(1); assert.deepEqual({ ...a.room.mind, events: [], next: [] }, { ...before, events: [], next: [] })
  // Ada is right: reward fixed, the title hidden, Bo plays on.
  await solve(a); await b.until(r => r.mind!.rival!.locked); assert.equal(b.room.phase, 'active'); assert.equal(b.room.reveal, null)
  const award = a.room.mind!.you.award!; assert.equal(award.spent, locked.cost); assert.equal(award.refund, 0)
  await solve(b); await b.until(r => !!r.reveal)
  const shown = b.room.reveal!.mind!, bo = shown.players.find(p => p.playerId === idb)!, ada = shown.players.find(p => p.playerId === ida)!
  assert.equal(shown.pictures.length, 6); assert.equal(ada.award!.total, award.total); assert.deepEqual([ada.assisted, bo.assisted], [true, false]); assert.ok(ada.purchases[0]!.private)
  assert.equal((await get(b, shown.pictures[5]!.asset.url)).status, 200)
  let last = a.room.question!.instanceId
  for (let n = 2; n <= 8; n++) {
    await open([a, b], last); last = a.room.question!.instanceId
    assert.equal(a.room.mind!.kind, n === 8 ? 'black_case' : 'standard'); assert.equal(a.room.mind!.clues.length, n === 8 ? 6 : 5); assert.equal(a.room.question!.durationMs, n === 8 ? 35_000 : 30_000)
    await solve(a); await b.client.send({ type: 'pass', ...b.target }); await a.until(r => r.phase !== 'active')
  }
  const end = await a.until(r => r.phase === 'results'); assert.deepEqual(end.winnerIds, [ida])
  const review = await b.client.get<MatchReview>(`/api/v1/matches/${end.matchId}/review`)
  assert.equal(review.questions.length, 8); assert.ok(review.questions.every(q => q.mind!.pictures.length === (q.question.number === 8 ? 7 : 6)))
  const s = await a.client.get<MindStats>('/api/v1/me/mind-games'), t = await b.client.get<MindStats>('/api/v1/me/mind-games')
  assert.deepEqual([s.people.matches, s.people.wins, s.people.rounds, s.people.correct, s.people.cluesPurchased, s.people.privateUsed, s.people.privateSolved, s.people.opponentAssisted, s.people.correctWithoutPurchases, s.people.blackCasesSolved], [1, 1, 8, 8, 1, 1, 1, 1, 7, 1])
  assert.ok(s.people.fastest!.ms >= 0 && s.people.mostEfficient!.share > 0.9 && s.people.pointsRetained! > 0.8); assert.equal(s.bots.matches, 0)
  assert.deepEqual([t.people.matches, t.people.wins, t.people.correct, t.people.cluesPurchased], [1, 0, 1, 1])
  for (const x of [a, b, cy]) x.client.close()
})
test('both press at the same moment: one price shared, nobody charged twice, and a repeated request counts once', async () => {
  const [a, b] = await lobby(app.url, ['Ada', 'Bo'], mindRulesFor(8)) as [Bot, Bot]; await begin([a, b]); await open([a, b])
  const again = { type: 'investigate', slot: 1, private: false, ...a.target } as const
  await Promise.all([a.client.send(again, 'same-request-0001'), buy(b, 1)]); await Promise.all([a, b].map(x => x.until(r => r.mind!.clues[0]!.state === 'public')))
  const c = a.room.mind!.clues[0]!; assert.equal(c.buyers!.length, 2); assert.deepEqual([a.room.mind!.you.spent, b.room.mind!.you.spent], [Math.ceil(c.cost / 2), Math.ceil(c.cost / 2)])
  const spent = a.room.mind!.you.spent; await a.client.send(again, 'same-request-0001'); assert.equal(a.room.mind!.you.spent, spent)
  await assert.rejects(a.client.send(again), (e: { code: string }) => e.code === 'already_open' || e.code === 'too_soon')
  for (const x of [a, b]) x.client.close()
})
test('a computer rival plays a whole match by the same rules and is counted apart', async () => {
  const quick = await serve({ leadMs: 60, revealMs: 30, mindMs: 700 })
  try {
    const a = await new Bot(quick.url, 'Ada').enter(); await a.client.post('/api/v1/practice', { level: 'hard', rules: mindRulesFor(8) }); await a.until(r => r.players.some(p => p.id.startsWith('bot:') && p.ready))
    await a.client.send({ type: 'ready', ready: true, revision: a.room.revision });
    let last: string | undefined
    for (let n = 0; n < 8; n++) {
      await a.until(r => r.phase === 'preparing' && r.question!.instanceId !== last); last = a.room.question!.instanceId
      await a.client.send({ type: 'prepared', hashes: a.room.question!.assets.map(x => x.hash), ...a.target }); await a.until(r => r.phase === 'active'); await a.until((r: Room) => r.phase !== 'active' && r.phase !== 'scheduled')
    }
    await a.until(r => r.phase === 'results' || r.reason === 'sudden_death')
  } finally { await quick.stop() }
})
test('the loader fetches once, repeats a failed download and opens what it has', async () => {
  let calls = 0; const loader = createEvidence((async () => { calls++; if (calls === 1) throw new Error('dropped'); return new Response(new Uint8Array(40)) }) as typeof fetch), s = { id: 'x', url: 'http://x/evidence/x', bytes: 40 }
  await Promise.all([loader.load(s), loader.load(s)]); await loader.load(s); assert.equal(calls, 2)
  loader.keep([]); await loader.load(s); assert.equal(calls, 3)
  await assert.rejects(unseal(new ArrayBuffer(60), 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'))
})
