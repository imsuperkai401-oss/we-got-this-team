import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Command } from '../packages/contracts/index.ts'
import { isServerMessage } from '../packages/contracts/index.ts'
import { award } from '../packages/rules/index.ts'
import { fixtures, World } from './support/world.ts'

const right = (at?: number) => ({ do: 'right' as const, ...(at === undefined ? {} : { at }) })
const wrong = { do: 'wrong' as const }, pass = { do: 'pass' as const }

test('lobby: concurrent ready works, stale rules do not, roster changes reset ready', () => {
  const w = new World(['a', 'b'], { capacity: 3 }), seen = w.state.revision
  assert.equal(w.send('a', { type: 'ready', ready: true, revision: seen }), 'ok')
  assert.equal(w.send('b', { type: 'ready', ready: true, revision: seen }), 'ok', 'both acted on the same lobby')
  w.join('c')
  assert.ok(w.state.players.every(p => !p.ready))
  assert.equal(w.send('a', { type: 'ready', ready: true, revision: seen }), 'stale_revision')
  assert.equal(w.send('b', { type: 'configure', rules: w.state.rules }), 'not_host')
  assert.equal(w.send('a', { type: 'start', revision: w.state.revision }), 'not_ready')
  assert.equal(w.start(), 'ok')
  assert.equal(w.send('a', { type: 'configure', rules: w.state.rules }), 'wrong_phase')
})
test('question is hidden until preparing and answers until reveal', () => {
  const w = new World(['a', 'b'])
  assert.equal(w.state.question, null)
  w.start()
  assert.equal(w.state.phase, 'preparing')
  const secret = w.current()
  w.prepare(['a']); assert.equal(w.state.phase, 'preparing')
  w.prepare(['b']); assert.equal(w.state.phase, 'scheduled')
  assert.equal(w.answer('a', 'right'), 'premature')
  w.open(); w.answer('a', 'wrong')
  for (const m of [...w.inbox.get('a')!, ...w.inbox.get('b')!]) {
    assert.ok(isServerMessage(m))
    const text = JSON.stringify(m)
    assert.ok(!text.includes(secret.id) && !text.includes(secret.answer) && !text.includes('rationale') && !text.includes('acceptedIds'))
  }
})
test('private retries, independent scoring, fixed public totals, shared reveal', () => {
  const all = fixtures().current, w = new World(['a', 'b'], {}, { bundle: { ...all, questions: all.questions.filter(q => !q.options) } }); w.start(); w.open() // a choice cannot be retried
  const q = w.state.question!, before = w.state.revision
  for (let i = 0; i < 5; i++) assert.equal(w.answer('a', 'wrong'), 'retry')
  assert.equal(w.state.revision, before, 'a wrong guess is invisible to the rival')
  w.clock.advance(3000); assert.equal(w.answer('a', 'right'), 'locked')
  assert.ok(w.state.players[0]!.locked && w.state.players[0]!.score === 0)
  assert.equal(w.answer('a', 'wrong'), 'locked', 'the first settled answer stands')
  w.clock.advance(5000); assert.equal(w.answer('b', 'right'), 'locked')
  assert.equal(w.state.phase, 'reveal')
  assert.equal(w.outcome('a')!.delta, award(q, 3000).total); assert.equal(w.outcome('b')!.delta, award(q, 8000).total)
  assert.ok(w.outcome('a')!.delta > w.outcome('b')!.delta)
  assert.equal(w.answer('b', 'right'), 'late')
})
test('deadline is exact: endAt itself is late', () => {
  const w = new World(['a', 'b']); w.start(); w.open()
  w.clock.t = w.state.endAt! - 1; assert.equal(w.answer('a', 'right'), 'locked')
  w.clock.t = w.state.endAt!; assert.equal(w.answer('b', 'right'), 'late')
  assert.deepEqual([w.outcome('a')!.result, w.outcome('b')!.result], ['correct', 'timeout'])
})
test('eight questions, winner, rematch with fresh frames and a rising revision', () => {
  const w = new World(['a', 'b']); w.start()
  const first = new Set<string>()
  for (let i = 1; i <= 8; i++) {
    assert.equal(w.state.question!.number, i)
    for (const a of w.state.question!.assets) { assert.ok(!first.has(a.hash)); first.add(a.hash) }
    w.round({ a: right(1000), b: i % 2 ? right(9000) : wrong }); w.next()
  }
  assert.equal(w.state.phase, 'results'); assert.deepEqual(w.state.winnerIds, ['a'])
  const { matchId, revision } = w.state
  assert.equal(w.send('a', { type: 'rematch', matchId: 'old' }), 'stale_match')
  w.send('a', { type: 'rematch', matchId: matchId! }); assert.equal(w.state.phase, 'results')
  w.send('b', { type: 'rematch', matchId: matchId! }); assert.equal(w.state.phase, 'preparing')
  assert.ok(w.state.revision > revision && w.state.matchId !== matchId && w.state.players.every(p => p.score === 0))
  for (let i = 0; i < 8; i++) { assert.ok(w.state.question!.assets.every(a => !first.has(a.hash)), 'fresh frames'); w.round({ a: pass, b: right() }); w.next() }
  assert.deepEqual(w.state.winnerIds, ['b'])
})
test('a level match goes to sudden death, then shares after three', () => {
  const w = new World(['a', 'b'], { count: 1 }); w.start(); w.round({ a: right(1000), b: right(1000) }); w.next()
  assert.equal(w.state.reason, 'sudden_death'); assert.equal(w.state.question!.number, 2)
  w.round({ a: wrong, b: right() }); w.next()
  assert.deepEqual([w.state.phase, ...w.state.winnerIds], ['results', 'b'])
  const v = new World(['a', 'b'], { count: 1 }); v.start()
  for (let i = 0; i < 4; i++) { assert.equal(v.state.phase, 'preparing'); v.round({ a: pass, b: pass }); v.next() }
  assert.deepEqual([v.state.phase, ...v.state.winnerIds], ['results', 'a', 'b'])
})
test('three-way: only tied leaders play sudden death', () => {
  const w = new World(['a', 'b', 'c'], { count: 1 }); w.start(); w.round({ a: right(1000), b: right(1000), c: pass }); w.next()
  w.open(); assert.equal(w.answer('c', 'right'), 'not_playing')
  w.answer('a', 'right'); w.answer('b', 'pass')
  assert.equal(w.state.phase, 'reveal'); assert.equal(w.outcome('c'), undefined)
})
test('choice questions allow one attempt and do not disclose the result', () => {
  const place = new World(['a', 'b']).bundle.questions.filter(q => q.options)
  const w = new World(['a', 'b'], { count: 1 }, { bundle: { ...new World([]).bundle, questions: place } }); w.start(); w.open()
  assert.equal(w.state.question!.input.kind, 'choice')
  assert.equal(w.send('a', { type: 'guess', selectedId: 'nope', ...w.target }), 'unknown_entry')
  assert.equal(w.answer('a', 'wrong'), 'locked'); assert.equal(w.answer('a', 'right'), 'locked')
  assert.equal(w.answer('b', 'right'), 'locked')
  assert.deepEqual([w.outcome('a')!.result, w.outcome('b')!.result], ['miss', 'correct'])
})
test('wrong target type, stale instance and foreign IDs are rejected', () => {
  const w = new World(['a', 'b']); w.start(); w.open()
  assert.equal(w.send('a', { type: 'guess', selectedId: 'not-a-show', ...w.target }), 'unknown_entry')
  const old = w.target; w.answer('a', 'pass'); w.answer('b', 'pass'); w.next()
  assert.equal(w.send('a', { type: 'guess', selectedId: 'naruto', ...old }), 'stale_question')
  assert.equal(w.send('a', { type: 'prepared', hashes: ['x'], ...w.target }), 'hash_mismatch')
})
test('load fault: one retry, then the same reserve for everyone, at no cost', () => {
  const w = new World(['a', 'b'], { mode: 'survival' }); w.start()
  const old = w.state.question!, fault = (): Command => ({ type: 'fault', reason: 'load', ...w.target })
  assert.equal(w.send('b', fault()), 'retry'); assert.equal(w.state.question!.instanceId, old.instanceId)
  assert.equal(w.send('b', fault()), 'ok')
  assert.notEqual(w.state.question!.instanceId, old.instanceId); assert.equal(w.state.reason, 'asset_replaced')
  assert.ok(w.state.question!.assets.every(a => !old.assets.some(o => o.hash === a.hash)))
  assert.ok(w.state.players.every(p => p.lives === 3)); assert.equal(w.state.question!.number, old.number)
})
test('live fault: one player cannot void, a majority or a broken file can; time is restored', () => {
  const w = new World(['a', 'b'], { mode: 'speedrun' }); w.start(); w.open()
  const fault = (): Command => ({ type: 'fault', reason: 'presentation', ...w.target })
  w.clock.advance(4000); w.send('a', fault()); w.send('a', fault()); assert.equal(w.state.phase, 'active')
  w.answer('b', 'right'); w.send('b', fault())
  assert.equal(w.state.reason, 'question_voided'); assert.equal(w.state.roundRemainingAtStartMs, 60_000)
  assert.ok(w.state.players.every(p => p.score === 0 && !p.locked))
  w.open(); w.broken.add(w.state.question!.assets[0]!.hash); w.send('a', fault())
  assert.equal(w.state.reason, 'question_voided')
})
test('repeated technical faults end the match without a contest', () => {
  const w = new World(['a', 'b']); w.start()
  for (let i = 0; i < 5; i++) for (let n = 0; n < 2; n++) w.send('a', { type: 'fault', reason: 'decode', ...w.target })
  assert.deepEqual([w.state.phase, w.state.reason, w.state.winnerIds.length], ['cancelled', 'technical_fault', 0])
})
test('unready participant: reserve, then back to the lobby', () => {
  const w = new World(['a', 'b']); w.start()
  const first = w.state.question!.instanceId
  w.prepare(['a']); w.clock.advance(12_000)
  assert.notEqual(w.state.question!.instanceId, first)
  for (let i = 0; i < 2; i++) { assert.equal(w.state.phase, 'preparing'); w.prepare(['a']); w.clock.advance(12_000) }
  assert.deepEqual([w.state.phase, w.state.reason], ['lobby', 'prepare_timeout'])
})
test('drop and rejoin: clock keeps running, lock survives, room holds between questions', () => {
  const w = new World(['a', 'b']); w.start(); w.open()
  const end = w.state.endAt
  w.answer('b', 'right'); w.room.disconnect('b')
  w.clock.advance(2000); w.answer('a', 'pass')
  assert.equal(w.state.phase, 'reveal'); w.clock.advance(6000)
  assert.deepEqual([w.state.phase, w.state.reason], ['reveal', 'waiting_for_player'])
  w.room.resume({ id: 'b', name: 'b', avatarId: 'a' }); w.room.tick(w.clock.now()); w.room.settleClock()
  assert.equal(w.state.phase, 'preparing'); assert.ok(w.state.players[1]!.score > 0); assert.ok(end)
  assert.equal(w.last('b')!.type, 'snapshot')
})
test('an unanswered question still times out for a disconnected player, then forfeits', () => {
  const w = new World(['a', 'b']); w.start(); w.open(); w.room.disconnect('b')
  w.clock.advance(15_000)
  assert.deepEqual([w.state.phase, w.state.reason, ...w.state.winnerIds], ['results', 'opponents_left', 'a'])
})
test('three players: one forfeits, the others finish; everyone gone cancels', () => {
  const w = new World(['a', 'b', 'c'], { count: 2 }); w.start(); w.open()
  assert.equal(w.state.hostId, 'a'); w.room.leave('a'); w.room.settleClock()
  assert.equal(w.state.hostId, 'b'); assert.equal(w.state.phase, 'active')
  w.answer('b', 'right'); w.answer('c', 'pass'); assert.equal(w.outcome('a')!.result, 'forfeit'); w.next()
  w.round({ b: right(), c: pass }); w.next(); assert.deepEqual(w.state.winnerIds, ['b'])
  const v = new World(['a', 'b']); v.start(); v.open(); v.room.disconnect('a'); v.clock.advance(100); v.room.disconnect('b'); v.clock.advance(60_000)
  assert.deepEqual([v.state.phase, v.state.reason], ['cancelled', 'everyone_left'])
})
test('repeated short drops cannot stall a match forever', () => {
  const w = new World(['a', 'b']); w.start()
  for (let i = 0; i < 10 && w.state.phase === 'preparing'; i++) { w.room.disconnect('b'); w.clock.advance(14_000); if (w.state.phase === 'preparing') { w.room.resume({ id: 'b', name: 'b', avatarId: 'a' }); w.room.settleClock() } }
  assert.equal(w.state.phase, 'results')
})
test('Final Boss: private simultaneous stakes, bonus and loss charged once', () => {
  const w = new World(['a', 'b', 'c'], { count: 3, boss: true }); w.start()
  for (let i = 0; i < 3; i++) { w.round({ a: right(), b: right(2000), c: right(3000) }); w.next() }
  assert.equal(w.state.phase, 'wager')
  const id = w.state.matchId!, score = Object.fromEntries(w.state.players.map(p => [p.id, p.score]))
  const stake = Math.min(100, Math.floor(score.a! / 10))
  assert.equal(w.send('a', { type: 'wager', matchId: id, amount: 100 }), stake < 100 ? 'bad_wager' : 'locked')
  assert.equal(w.send('a', { type: 'wager', matchId: id, amount: stake }), 'locked')
  assert.equal(w.send('a', { type: 'wager', matchId: id, amount: 'skip' }), 'locked', 'first decision stands')
  assert.ok(!JSON.stringify(w.last('b')).includes('stake'))
  w.send('b', { type: 'wager', matchId: id, amount: 5 }); w.send('c', { type: 'wager', matchId: id, amount: 'skip' })
  assert.ok(w.state.question!.boss)
  // a drop during the boss, then a technical swap: the stake is still charged only at settlement
  w.room.disconnect('b'); w.clock.advance(500); w.room.resume({ id: 'b', name: 'b', avatarId: 'a' })
  w.send('a', { type: 'fault', reason: 'load', ...w.target }); w.send('a', { type: 'fault', reason: 'load', ...w.target })
  assert.ok(w.state.question!.boss)
  w.round({ a: right(), b: pass })
  const a = w.outcome('a')!, b = w.outcome('b')!
  assert.equal(a.stakeDelta, stake); assert.equal(a.total, score.a! + a.baseAward + a.speedAward + stake)
  assert.deepEqual([b.stakeDelta, b.total], [-5, score.b! - 5])
  assert.deepEqual([w.outcome('c')!.result, w.outcome('c')!.total], ['skip', score.c!])
  w.next(); assert.equal(w.state.phase, 'results')
})
test('boss defaults to free play; all skip finishes', () => {
  const w = new World(['a', 'b'], { count: 1, boss: true }); w.start(); w.round({ a: right(), b: pass }); w.next()
  w.clock.advance(12_000); assert.ok(w.state.question!.boss); w.round({ a: pass, b: pass }); assert.equal(w.outcome('a')!.stakeDelta, 0)
  const v = new World(['a', 'b'], { count: 1, boss: true }); v.start(); v.round({ a: right(), b: pass }); v.next()
  for (const id of ['a', 'b']) v.send(id, { type: 'wager', matchId: v.state.matchId!, amount: 'skip' })
  assert.deepEqual([v.state.phase, ...v.state.winnerIds], ['results', 'a'])
})
test('Survival: lives, last survivor, simultaneous elimination', () => {
  const w = new World(['a', 'b'], { mode: 'survival', count: 12 }); w.start()
  for (let i = 0; i < 3; i++) { w.round({ a: right(), b: i === 1 ? undefined : pass }); w.next() }
  assert.deepEqual([w.state.phase, ...w.state.winnerIds, w.state.players[1]!.lives], ['results', 'a', 0])
  const v = new World(['a', 'b'], { mode: 'survival', count: 12 }); v.start(); v.round({ a: right(), b: right(4000) }); v.next()
  for (let i = 0; i < 3; i++) { v.round({ a: pass, b: pass }); v.next() }
  assert.deepEqual([v.state.phase, ...v.state.winnerIds], ['results', 'a'], 'level on lives, so points decide')
  const t = new World(['a', 'b'], { mode: 'survival', count: 12 }); t.start()
  for (let i = 0; i < 3; i++) { t.round({ a: pass, b: pass }); t.next() }
  assert.equal(t.state.reason, 'sudden_death'); assert.ok(t.state.players.every(p => p.lives === 0 && !p.eliminated), 'both may answer the tiebreak')
  t.round({ a: pass, b: right() }); t.next(); assert.deepEqual([t.state.phase, ...t.state.winnerIds], ['results', 'b'])
})
test('Speedrun: one 60 s budget, shorter last window, no unreachable clues', () => {
  const w = new World(['a', 'b'], { mode: 'speedrun', count: 20 }); w.start(); let played = 0
  while (w.state.phase === 'preparing') {
    const left = w.state.roundRemainingAtStartMs!, q = w.state.question!
    assert.equal(q.durationMs, Math.min(20_000, left)); assert.ok(q.stages.every(s => s.atMs < q.durationMs))
    w.round({ a: right(6000), b: right(16_000) }); played++; w.next()
  }
  assert.equal(played, 4); assert.ok(['results', 'preparing'].includes(w.state.phase))
})
test('Tower: five wrong guesses cost nothing, timeout costs a life, boss saves a checkpoint', () => {
  const w = new World(['a', 'b'], { mode: 'tower', count: 10 })
  w.store = w.store
  for (const id of ['a', 'b']) (w.store as any).run('INSERT INTO players(id,name,avatar,created) VALUES(?,?,?,0)', id, id, 'a')
  w.start(); w.open()
  for (let i = 0; i < 5; i++) w.answer('a', 'wrong')
  w.answer('a', 'right'); assert.equal(w.state.players[0]!.lives, 3)
  w.clock.advance(20_000); assert.equal(w.state.players[1]!.lives, 2); w.next()
  for (let f = 2; f <= 10; f++) { assert.equal(w.state.question!.number, f); assert.equal(w.state.question!.boss, f === 10); w.round({ a: right(), b: right(3000) }); w.next() }
  assert.deepEqual(w.state.winnerIds, ['a']); assert.equal(w.store.towerCheckpoint('a'), 11)
  w.send('a', { type: 'configure', rules: w.room.rules }); assert.equal(w.state.reason, 'tower_from_11')
  w.start(); assert.equal(w.state.question!.number, 11)
  const joint = new World(['a', 'c'], { mode: 'tower', count: 10 }, { store: w.store })
  assert.equal(joint.state.reason, 'tower_from_1', 'nobody starts above another player')
})
test('Tower refuses a section without enough fresh content', () => {
  const b = new World([]).bundle
  assert.equal(new World(['a', 'b'], { mode: 'tower', count: 10 }, { bundle: { ...b, questions: b.questions.slice(0, 6) } }).start(), 'pool_empty')
})
test('Mastery Clash: race to three unaided', () => {
  const w = new World(['a', 'b'], { mode: 'mastery', categories: ['scenes'] }); w.start()
  for (let i = 0; i < 3; i++) { w.round({ a: right(1000), b: right(500) }); if (i < 2) w.next() }
  w.next(); assert.ok(w.state.phase === 'results' || w.state.reason === 'sudden_death')
  const v = new World(['a', 'b'], { mode: 'mastery', categories: ['scenes'], hints: true }); v.start(); let n = 0
  while (v.state.phase === 'preparing') { v.round({ a: right(1000), b: pass }); v.next(); n++ }
  assert.equal(n, 3); assert.deepEqual(v.state.winnerIds, ['a'])
})
test('Daily: same deck for different players and histories; spoiler conflicts block', () => {
  const deck = (w: World) => { w.start(); const out: string[] = []; for (let i = 0; i < 8; i++) { out.push(w.state.question!.assets.map(a => a.hash).join()); w.round({ a: right(), c: right(), b: pass }); w.next() } return out }
  const one = new World(['a', 'b'], { mode: 'daily' }), a = deck(one)
  assert.deepEqual(a, deck(new World(['c', 'b'], { mode: 'daily' })))
  assert.equal(one.store.review(one.state.matchId!, 'a')!.daily!.firstAttempt, true)
  const again = new World(['a', 'b'], { mode: 'daily' }, { store: one.store }); assert.deepEqual(deck(again), a)
  assert.equal(one.store.review(again.state.matchId!, 'a')!.daily!.firstAttempt, false)
  const v = new World(['a', 'b'], { mode: 'daily' }); v.store.setExcluded('b', v.bundle.questions.map(q => q.animeId)); assert.equal(v.start(), 'daily_blocked')
})
test('spoiler filters bind the whole room without naming anyone', () => {
  const w = new World(['a', 'b']), all = w.state.eligible
  w.store.setExcluded('b', ['naruto']); w.room.refreshPool(); w.room.settleClock()
  assert.ok(w.state.eligible < all); assert.ok(!JSON.stringify(w.last('a')).includes('naruto'))
})
test('adaptive change is shown before anyone readies', () => {
  const w = new World(['a', 'b'], { mode: 'adaptive' }); w.overrides.shift = 'up'; w.room.refreshPool()
  assert.equal(w.state.reason, 'adaptive_up')
})
test('eight-player party reaches one identical result', () => {
  const ids = [...'abcdefgh'], w = new World(ids, { count: 3 }); w.start()
  for (let i = 0; i < 3; i++) { w.round(Object.fromEntries(ids.map((id, n) => [id, n % 3 === 2 ? pass : right(1000 + n * 700)]))); w.next() }
  assert.deepEqual(w.state.winnerIds, ['a'])
  const views = ids.map(id => { const m = w.last(id)!; return m.type === 'snapshot' ? JSON.stringify(m.room) : '' })
  assert.equal(new Set(views).size, 1)
})
test('boards are preloaded small, everything else full size', () => {
  for (const mode of ['connect', 'rush'] as const) { const w = new World(['a', 'b'], { mode, count: 2 }); w.start(); const u = w.room.upcoming(); assert.ok(u.assets.length); assert.ok(u.assets.every(a => a.url.endsWith('/480.webp') === (mode === 'connect')), mode) }
})
test('upcoming exposes only opaque images for the next two questions', () => {
  const w = new World(['a', 'b']); w.start(); const u = w.room.upcoming()
  assert.ok(u.assets.length >= 2); assert.deepEqual(Object.keys(u.assets[0]!).sort(), ['hash', 'height', 'id', 'url', 'width'])
  w.round({ a: pass, b: pass }); w.next(); assert.ok(w.state.question!.assets.every(a => u.assets.some(x => x.hash === a.hash)))
})

test('an answer is judged when it was sent, not when a slow connection delivered it', () => {
  const w = new World(['a', 'b']); w.start(); w.lags = { b: 200 }; w.open()
  const start = w.state.startAt!, end = w.state.endAt!
  w.clock.t = start + 5000; assert.equal(w.answer('a', 'right'), 'locked')
  w.clock.t = start + 5200; assert.equal(w.answer('b', 'right'), 'locked')
  assert.deepEqual([w.outcome('a')!.elapsedMs, w.outcome('b')!.elapsedMs], [5000, 5000])
  assert.equal(w.outcome('a')!.delta, w.outcome('b')!.delta)
  w.next(); w.open(); const e2 = w.state.endAt!
  w.clock.advance(e2 + 199 - w.clock.now()); assert.equal(w.answer('b', 'right'), 'locked', 'sent before the deadline')
  assert.equal(w.answer('a', 'right'), 'late', 'no allowance for a quick connection')
  w.next(); w.open(); w.clock.advance(w.state.endAt! + 200 - w.clock.now())
  assert.equal(w.state.phase, 'reveal', 'the allowance is bounded'); assert.ok(end)
})
test('the delay allowance uses the quickest recent trip and is capped', async () => {
  const { lagOf } = await import('../apps/server/src/hub.ts')
  assert.deepEqual([lagOf([]), lagOf([80]), lagOf([900, 80, 100]), lagOf([5000, 4000])], [0, 40, 40, 250])
})
test('the private receipt equals the points awarded at the reveal, stakes included', () => {
  const w = new World(['a', 'b'], { count: 2, boss: true }); w.start()
  for (let i = 0; i < 2; i++) { w.open(); w.clock.advance(1234.5 + i * 7000); w.answer('a', 'right'); const r = w.room.receipt('a')!; assert.equal(w.room.receipt('b'), undefined); w.answer('b', 'pass'); assert.equal(r.points.total, w.outcome('a')!.delta); assert.equal(r.elapsedMs, w.outcome('a')!.elapsedMs); w.next() }
  w.send('a', { type: 'wager', matchId: w.state.matchId!, amount: 5 }); w.send('b', { type: 'wager', matchId: w.state.matchId!, amount: 0 })
  w.open(); w.clock.advance(3000); w.answer('a', 'right'); const r = w.room.receipt('a')!; w.answer('b', 'pass')
  assert.equal(r.points.stake, 5); assert.equal(r.points.total, w.outcome('a')!.delta)
})
test('faults spread across a match never end it; only a run of them does', () => {
  const w = new World(['a', 'b'], { count: 8 }); w.start()
  for (let i = 0; i < 6; i++) { for (let n = 0; n < 2; n++) w.send('a', { type: 'fault', reason: 'load', ...w.target }); assert.equal(w.state.phase, 'preparing'); w.round({ a: right(1000), b: right(1000) }); w.next() }
  assert.equal(w.state.phase, 'preparing'); assert.equal(w.state.players[0]!.score > 0, true)
})
test('either adaptation answers a franchise question, and only the shown one answers an exact question', async () => {
  const { loadEquivalents } = await import('../apps/server/src/content.ts')
  const base = fixtures().current, equal = loadEquivalents()
  for (const g of new Set(equal.values())) for (const id of g) assert.ok(base.anime.has(id), `${id} is in the catalogue`)
  const q = base.questions.find(q => q.target === 'anime' && !q.options && equal.has(q.animeId))!
  assert.deepEqual(new Set(q.acceptedIds), new Set(equal.get(q.animeId)))
  assert.equal(q.acceptedIds[0], q.animeId)
  const other = q.acceptedIds[1]!, play = (accepted: string[]) => {
    const w = new World(['a', 'b'], { count: 1, seriesId: q.animeId }, { bundle: { ...base, questions: base.questions.filter(x => x.id === q.id).map(x => ({ ...x, acceptedIds: accepted })) } }); w.start(); w.open()
    return w.send('a', { type: 'guess', selectedId: other, ...w.target })
  }
  assert.deepEqual([play(q.acceptedIds), play([q.animeId])], ['locked', 'retry'])
})
