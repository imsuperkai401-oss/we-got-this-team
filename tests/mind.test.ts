import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createDecipheriv } from 'node:crypto'
import { isClientMessage, isServerMessage } from '../packages/contracts/index.ts'
import type { Room as State, Rules, Tier } from '../packages/contracts/index.ts'
import { affordable, mindAward, mindBase, mindCosts, mindDecay, mindRules, shareAt } from '../packages/rules/mind.ts'
import { duel as playOut, plans, settle, table } from './tools/mind-balance.ts'
import { MindBrain, knowsShow, mindStyles } from '../apps/server/src/mind-bot.ts'
import { bossesOf } from '../apps/server/src/mind-content.ts'
import { planDeck, seeded } from '../apps/server/src/deck.ts'
import { Vault, seal, sealedSize } from '../apps/server/src/vault.ts'
import { mindRulesFor, MindWorld } from './support/mind.ts'
import { fixtures } from './support/world.ts'
import { mergeMind, mindStats } from '../apps/server/src/mind-stats.ts'
import { checkMind } from '../apps/server/src/mind-content.ts'
import type { MindSource } from '../apps/server/src/mind-content.ts'
import { emptyMind, emptyProfile } from '../packages/rules/progression.ts'
import { measureIq, viewIq } from '../packages/rules/iq.ts'
import type { Evidence } from '../packages/rules/iq.ts'
import { loadCatalogueSources } from '../apps/server/src/content.ts'
import type { Anime } from '../apps/server/src/content-schema.ts'

const at = (elapsed: number, o: Partial<Parameters<typeof mindAward>[0]> = {}) => mindAward({ base: 200, durationMs: 30_000, open: 0, hidden: 0, first: false, ...o }, elapsed)

test('scoring: decay, costs, floor and speed follow the published numbers', () => {
  assert.deepEqual([mindBase('easy', false), mindBase('medium', false), mindBase('hard', false), mindBase('hard', true)], [100, 150, 200, 250])
  assert.deepEqual(mindCosts(200, 5), [10, 20, 30, 40, 50]); assert.equal(mindCosts(250, 6).length, 6)
  assert.deepEqual([0, 7_999, 8_000, 16_000, 23_000, 27_000, 29_999].map(t => shareAt(mindDecay(30_000), t)), [1, 1, 0.9, 0.75, 0.6, 0.4, 0.4])
  assert.deepEqual(mindDecay(35_000).map(d => d.atMs), [0, 9_333, 18_667, 26_833, 31_500], 'the Black Case keeps the same proportions')
  assert.equal(at(0).total, 220); assert.equal(at(15_000).speed, 10); assert.equal(at(29_999).total, 80)
  assert.equal(at(0, { hidden: 30 }).base, 170); assert.equal(at(28_000, { open: 150 }).base, 40, 'never below a fifth of the base')
  const won = at(5_000, { open: 30, hidden: 20, first: true }), lost = at(5_000, { open: 30, hidden: 20 })
  assert.deepEqual([won.refund, won.finder, won.spent, lost.refund, lost.spent], [30, 10, 20, 0, 50]); assert.ok(won.total - lost.total === 40)
  assert.ok(affordable(200, 1, 0, 50) && !affordable(200, 0.4, 0, 50) && affordable(200, 0.4, 0, 40), 'a clue is only sold while its whole price counts')
})
test('balance: no simple strategy beats all others, and buying everything loses to all of them', () => {
  const names = ['never', 'early', 'analytic', 'secret', 'everything'], m = table(names, 700)
  const sensible = m.slice(0, 4).map(r => r.slice(0, 4))
  for (const row of sensible) for (const v of row) assert.ok(Math.abs(v) < 9, `gap of ${v.toFixed(1)} points a question`)
  assert.ok(m[4]!.slice(0, 4).every(v => v < -5), 'spamming purchases loses'); assert.ok(settle(m)[4]! < 0.05)
  assert.ok(playOut(plans.never!, plans.never!, seeded('x')).every(p => p >= 0))
})
test('rules: only two players, the four lengths and a Black Case', () => {
  for (const bad of [{ capacity: 3 }, { count: 10 }, { boss: false }, { hints: false }, { categories: ['scenes'] }] as Partial<Rules>[]) {
    const w = new MindWorld(8); assert.equal(w.send('a', { type: 'configure', rules: { ...mindRulesFor(8), ...bad } }), 'bad_rules', JSON.stringify(bad))
  }
  assert.ok(isClientMessage({ type: 'investigate', requestId: 'r', matchId: 'm', instanceId: 'i', slot: 3, private: true }))
  assert.ok(!isClientMessage({ type: 'investigate', requestId: 'r', matchId: 'm', instanceId: 'i', slot: 9, private: true }))
})
test('the opening is sealed until both are ready, and locked clues never identify their picture', () => {
  const w = new MindWorld(8); w.start()
  assert.equal(w.mind('a').opening.picture, undefined)
  w.open()
  assert.ok(w.mind('a').opening.picture!.key)
  const secret = w.hidden(), hashes = secret.assets.map(a => a.hash)
  for (const id of ['a', 'b']) for (const m of w.inbox.get(id)!) {
    assert.ok(isServerMessage(m)); const text = JSON.stringify(m)
    for (const s of [...hashes, ...hashes.map(h => h.slice(0, 16)), secret.id, secret.answer, ...secret.about, secret.animeId]) assert.ok(!text.includes(s), `${s} leaked`)
  }
  assert.ok(w.mind('a').clues.every(c => c.state === 'locked' && !c.picture && c.sealed.bytes > 0)); assert.deepEqual(w.room.upcoming(), { matchId: null, assets: [] })
  assert.equal(w.room.view().mind, undefined, 'a copy for nobody in particular has no evidence in it')
})
test('a public purchase charges the buyer, then opens for both at the same instant', () => {
  const w = new MindWorld(8); w.go()
  const cost = w.mind('a').clues[0]!.cost
  assert.equal(w.buy('a', 1), 'ok'); assert.equal(w.mind('a').clues[0]!.state, 'opening'); assert.equal(w.mind('b').clues[0]!.state, 'locked')
  assert.equal(w.mind('b').rival!.spent, 0, 'nothing tells the rival early')
  assert.equal(w.buy('a', 1), 'already_yours')
  w.clock.advance(mindRules.windowMs)
  const [a, b] = [w.mind('a'), w.mind('b')]
  assert.deepEqual([a.clues[0]!.state, b.clues[0]!.state, a.clues[0]!.atMs, a.you.spent, b.you.spent, b.rival!.spent], ['public', 'public', b.clues[0]!.atMs, cost, 0, cost])
  assert.deepEqual(b.clues[0]!.buyers, ['a']); assert.ok(a.clues[0]!.picture && b.clues[0]!.picture)
  assert.equal(w.buy('b', 1), 'already_open'); assert.equal(w.buy('a', 2), 'too_soon'); w.clock.advance(mindRules.gapMs); assert.equal(w.buy('a', 2), 'ok')
})
test('two purchases of one clue inside the window split the price; different clues are both honoured', () => {
  const w = new MindWorld(8); w.go()
  const cost = w.mind('a').clues[2]!.cost
  w.buy('a', 3); w.clock.advance(100); assert.equal(w.buy('b', 3), 'ok'); w.clock.advance(300)
  assert.deepEqual([w.mind('a').you.spent, w.mind('b').you.spent], [Math.ceil(cost / 2), Math.ceil(cost / 2)]); assert.deepEqual(w.mind('a').clues[2]!.buyers, ['a', 'b'])
  w.clock.advance(2_000); w.buy('a', 1); w.buy('b', 2); w.clock.advance(300)
  assert.ok([0, 1].every(i => w.mind('a').clues[i]!.state === 'public' && w.mind('b').clues[i]!.state === 'public'))
})
test('a slow connection still gets its place in the window', () => {
  const w = new MindWorld(8); w.lags.b = 200; w.go(); const cost = w.mind('a').clues[0]!.cost
  w.buy('a', 1); w.clock.advance(400); assert.equal(w.buy('b', 1), 'ok'); w.clock.advance(100)
  assert.equal(w.mind('b').you.spent, Math.ceil(cost / 2)); assert.equal(w.mind('a').clues[0]!.state, 'public')
})
test('a Private Investigation stays private, costs its price once and never comes back', () => {
  const w = new MindWorld(12); w.go()
  assert.equal(w.mind('a').you.privateLeft, 2)
  const cost = w.mind('a').clues[0]!.cost, before = w.inbox.get('b')!.length
  assert.equal(w.buy('a', 5, true), 'decisive_is_public'); assert.equal(w.buy('a', 1, true), 'ok')
  const key = w.mind('a').clues[0]!.picture!.key
  assert.equal(w.mind('a').clues[0]!.state, 'private'); assert.equal(w.mind('a').you.privateLeft, 1)
  const b = w.mind('b')
  assert.deepEqual([b.clues[0]!.state, b.clues[0]!.picture, b.rival!.privateUsed, b.rival!.spent], ['locked', undefined, 1, 0]); assert.deepEqual(b.events, [{ type: 'private', atMs: 0, playerId: 'a' }], 'which clue it was stays secret')
  assert.ok(!JSON.stringify(w.inbox.get('b')!.slice(before)).includes(key))
  assert.ok(w.room['vault'].get(b.clues[0]!.sealed.id, 'a', true) && !w.room['vault'].get(b.clues[0]!.sealed.id, 'b', true), 'nor can the rival fetch it')
  // The rival may still open the same clue for everyone. The first player does not pay again.
  assert.equal(w.buy('b', 1), 'ok'); w.clock.advance(300)
  assert.deepEqual([w.mind('a').you.spent, w.mind('b').you.spent, w.mind('a').clues[0]!.state], [cost, cost, 'public'])
  w.solve('a'); w.solve('b'); w.next(); assert.equal(w.mind('a').you.privateLeft, 1); assert.equal(w.mind('b').you.privateLeft, 2)
})
test('evidence opens by itself on schedule, weakest first and the decisive clue last', () => {
  const w = new MindWorld(8); w.go()
  const open = () => w.mind('a').clues.filter(c => c.state === 'public').map(c => c.slot)
  w.clock.advance(7_999); assert.deepEqual(open(), []); w.clock.advance(1); assert.deepEqual(open(), [1])
  w.buy('b', 2); w.clock.advance(8_000); assert.deepEqual(open(), [1, 2, 3]); w.clock.advance(7_000); assert.deepEqual(open(), [1, 2, 3, 4])
  w.clock.advance(3_999); assert.deepEqual(open(), [1, 2, 3, 4]); w.clock.advance(1); assert.deepEqual(open(), [1, 2, 3, 4, 5])
  assert.equal(w.mind('a').clues[4]!.by, 'auto'); assert.equal(w.mind('a').clues[1]!.by, 'purchase')
})
test('a right answer locks its reward, stops that player buying and leaves the rival the full time', () => {
  const w = new MindWorld(8); w.go(); const base = w.state.question!.base, cost = w.mind('a').clues[1]!.cost
  w.buy('a', 2); w.clock.advance(3_000); assert.equal(w.solve('a'), 'locked')
  const paid = w.room.receipt('a')!
  assert.equal(paid.points.total, base + Math.round(base * 0.05) + Math.round(base * 0.1 * 0.9), `first, so the ${cost} points come back`)
  assert.equal(w.buy('a', 1), 'already_solved'); assert.ok(w.mind('b').rival!.locked && w.seen('b').players[0]!.locked); assert.equal(w.mind('b').you.award, null)
  assert.ok(!JSON.stringify(w.seen('b')).includes(w.hidden().answer)); assert.equal(w.seen('b').players[0]!.score, 0, 'the total only moves at the reveal')
  assert.equal(w.state.endAt! - w.state.startAt!, 30_000); assert.equal(w.buy('b', 1), 'ok'); w.clock.advance(300)
  assert.equal(w.mind('a').you.award!.total, paid.points.total); assert.equal(w.solve('b'), 'locked'); assert.equal(w.state.phase, 'reveal', 'over as soon as both are right')
  const r = w.state.reveal!.mind!
  assert.equal(r.pictures.length, 6); assert.deepEqual(r.players.map(p => p.assisted), [false, true]); assert.equal(w.outcome('a')!.delta, paid.points.total); assert.equal(w.outcome('b')!.stage, 2)
})
test('wrong guesses are unlimited but paced, and tell the rival nothing', () => {
  const w = new MindWorld(8); w.go(); const revision = w.state.revision
  assert.equal(w.miss('a'), 'retry'); assert.equal(w.solve('a'), 'cooldown'); assert.ok(w.room.retryAt('a')!.guessAt - w.clock.now() === 600)
  w.clock.advance(600); for (const wait of [600, 1_500, 1_500, 1_500, 3_000, 3_000]) { assert.equal(w.miss('a'), 'retry'); assert.equal(w.miss('a'), 'cooldown'); w.clock.advance(wait) }
  assert.equal(w.state.revision > revision, true, 'only because evidence opened meanwhile'); assert.equal(w.mind('b').you.wrongs, 0); assert.equal(w.solve('a'), 'locked')
})
test('reconnecting restores evidence, spending, private pictures and a locked reward', () => {
  const w = new MindWorld(8); w.go(); w.buy('a', 1, true); w.clock.advance(2_500); w.buy('a', 2); w.clock.advance(500)
  const before = w.mind('a'); w.room.disconnect('a'); w.clock.advance(1_000); w.room.resume({ id: 'a', name: 'a', avatarId: 'a' }); w.room.settleClock()
  const after = w.mind('a'); assert.deepEqual(after.clues, before.clues); assert.deepEqual(after.you, before.you)
  w.solve('a'); const award = w.mind('a').you.award; w.room.disconnect('a'); w.room.settleClock(); w.room.resume({ id: 'a', name: 'a', avatarId: 'a' }); w.room.settleClock(); assert.deepEqual(w.mind('a').you.award, award)
})
for (const count of mindRules.counts) test(`a whole match of ${count} ends with the Black Case and repeats no picture`, () => {
  const w = new MindWorld(count), shown = new Set<string>(), shows = new Set<string>(); w.start()
  for (let n = 1; n <= count; n++) {
    const q = w.hidden(), last = n === count; assert.equal(w.state.question!.number, n); assert.equal(w.state.question!.boss, last)
    for (const a of q.assets) { assert.ok(!shown.has(a.hash)); shown.add(a.hash) } assert.ok(!shows.has(q.animeId)); shows.add(q.animeId)
    w.open(); const m = w.mind('a')
    assert.deepEqual([m.kind, m.clues.length, w.state.question!.durationMs], last ? ['black_case', 6, 35_000] : ['standard', 5, 30_000]); assert.equal(m.next.length, last ? 0 : n === count - 1 ? 7 : 6)
    if (last) assert.equal(w.state.question!.base, Math.round(mindRules.base[w.state.question!.tier] * 1.25))
    w.clock.advance(1_000 + n); w.solve('a'); if (n % 2) w.solve('b'); else w.clock.advance(40_000 - 1_000)
    if (w.state.phase === 'active') w.clock.advance(w.state.endAt! - w.clock.now())
    if (w.state.phase === 'reveal') w.next()
  }
  assert.equal(w.state.phase, 'results'); assert.deepEqual(w.state.winnerIds, ['a']); assert.equal(w.room['vault'].size, 0, 'nothing sealed is kept after the match')
  const review = w.store.review(w.state.matchId!, 'a')!
  assert.equal(review.questions.length, count); assert.ok(review.questions.every(q => q.mind && q.question.assets.every(a => a.url.startsWith('/assets/'))))
})
test('the match allowance of Private Investigations follows its length and carries into the Black Case', () => {
  assert.deepEqual([8, 12, 16, 20].map(n => { const w = new MindWorld(n); w.go(); return w.mind('a').you.privateLeft }), [1, 2, 2, 3])
  const w = new MindWorld(8); w.start(); for (let n = 1; n < 8; n++) { w.open(); w.solve('a'); w.solve('b'); w.next() }
  w.open(); assert.equal(w.mind('a').kind, 'black_case'); assert.equal(w.buy('a', 6, true), 'decisive_is_public'); assert.equal(w.buy('a', 5, true), 'ok'); w.clock.advance(3_000); assert.equal(w.buy('a', 4, true), 'no_private_left')
  w.solve('a'); w.solve('b'); w.next(); if (w.state.phase === 'results') { for (const id of ['a', 'b']) w.send(id, { type: 'rematch', matchId: w.state.matchId! }); w.open(); assert.equal(w.mind('a').you.privateLeft, 1, 'a new match starts afresh') }
})
const tie = () => { const w = new MindWorld(8); w.start(); for (let n = 0; n < 8; n++) { w.open(); w.clock.advance(1_000); w.solve('a'); w.solve('b'); w.next() } return w }
test('a tie goes to Sudden Death: nothing for sale, first right answer wins', () => {
  const w = tie(); assert.equal(w.state.reason, 'sudden_death'); w.open()
  assert.equal(w.mind('a').kind, 'sudden_death'); assert.equal(w.buy('a', 1), 'no_purchases'); assert.equal(w.buy('a', 1, true), 'no_purchases'); assert.deepEqual(w.mind('a').next.length, 6)
  w.clock.advance(9_000); assert.deepEqual(w.mind('a').clues.map(c => c.state), w.mind('b').clues.map(c => c.state)); const score = w.state.players[1]!.score
  w.solve('b'); assert.equal(w.state.phase, 'active', 'a moment is left for an equal answer'); w.clock.advance(mindRules.suddenTieMs); assert.equal(w.state.phase, 'reveal'); w.next()
  assert.deepEqual([w.state.phase, w.state.winnerIds, w.state.players[1]!.score], ['results', ['b'], score])
})
test('Sudden Death: answers within a quarter second are equal and another question follows', () => {
  const w = tie(); w.open(); w.clock.advance(2_000); w.solve('a'); w.clock.advance(200); w.solve('b'); w.next()
  assert.equal(w.state.phase, 'preparing'); w.open(); w.clock.advance(1_000); w.solve('a'); w.clock.advance(300); w.next(); assert.deepEqual(w.state.winnerIds, ['a'])
})
test('leaving during a question ends the match for the player who stayed', () => {
  const w = new MindWorld(8); w.go(); w.send('b', { type: 'leave' } as never); w.room.leave('b'); w.room.settleClock(); assert.equal(w.state.phase, 'results'); assert.deepEqual(w.state.winnerIds, ['a'])
})
test('every difficulty plans full decks, one show at a time, with a hard finish', () => {
  const b = fixtures().current
  for (const difficulty of ['mixed', 'easy', 'medium', 'hard'] as const) {
    const d = planDeck({ bundle: b, rules: { ...mindRulesFor(8), difficulty }, excluded: new Set(), seed: difficulty })
    assert.equal(d.cards.length, 8); assert.ok(d.cards.at(-1)!.question.boss && d.cards.at(-1)!.question.tier === 'hard'); assert.equal(new Set(d.cards.map(c => c.question.animeId)).size, 8); assert.ok(d.reserves.length)
    if (difficulty !== 'mixed') assert.ok(d.cards.slice(0, -1).every(c => c.question.tier === difficulty))
  }
  const out = b.anime.get(bossesOf(b, mindRulesFor(8), new Set())[0]!.animeId)!.franchise
  assert.ok(!planDeck({ bundle: b, rules: mindRulesFor(8), excluded: new Set([out]), seed: 'x' }).cards.some(c => c.question.franchise === out), 'spoiler filters hold')
})
test('sealed pictures open only with their key and hide their size', () => {
  const v = new Vault(), picture = Buffer.from('picture bytes'), { sealed, opened } = v.add('m', new Set(['a']), { hash: 'h', width: 1, height: 1, bytes: picture.length })
  const box = seal(picture, v.get(sealed.id, 'a', false)!.key, sealed.id), key = Buffer.from(opened.key, 'base64url')
  assert.equal(box.length, sealed.bytes); assert.equal(sealedSize(100), sealedSize(9_000)); assert.ok(!box.includes(picture))
  const d = createDecipheriv('aes-256-gcm', key, box.subarray(0, 12)); d.setAuthTag(box.subarray(-16)); const plain = Buffer.concat([d.update(box.subarray(12, -16)), d.final()])
  assert.deepEqual(plain.subarray(4, 4 + plain.readUInt32BE()), picture)
  assert.equal(v.get(sealed.id, 'b', false), null, 'only players of this match'); assert.equal(v.get(sealed.id, 'a', true), null); v.open(sealed.id, 'a'); assert.ok(v.get(sealed.id, 'a', true)); v.forget('m'); assert.equal(v.size, 0)
})
test('bots: skill, fame and evidence decide, and a brain never asks for what it cannot see', () => {
  assert.ok(knowsShow('hard', 20, 'easy', 0) > knowsShow('easy', 20, 'easy', 0)); assert.ok(knowsShow('normal', 20, 'medium', 0) > knowsShow('normal', 80, 'medium', 0)); assert.ok(knowsShow('normal', 50, 'medium', 12) > knowsShow('normal', 50, 'medium', -12))
  const w = new MindWorld(8); w.go(); w.buy('a', 2, true)
  assert.deepEqual(w.room.evidenceFor('b')!.sees.map(e => e.slot), [0]); assert.deepEqual(w.room.evidenceFor('a')!.sees.map(e => e.slot), [0, 2])
  const said = JSON.stringify(w.room.evidenceFor('b')); assert.ok(!said.includes(w.hidden().animeId) && !said.includes('hash'))
  assert.deepEqual([...new Set(Array.from({ length: 60 }, (_, i) => new MindBrain('normal', seeded(`s${i}`)).style))].sort(), [...mindStyles].sort())
})
test('bots against each other: a stronger one wins more, all styles buy, nobody overspends', () => {
  const play = (seed: string, tier: Tier) => { const w = new MindWorld(8, { difficulty: tier }, seed); return w.bots(['hard', 'easy'], seed) }
  let strong = 0, bought = 0, privates = 0
  for (let i = 0; i < 16; i++) { const r = play(`g${i}`, (['easy', 'medium', 'hard'] as const)[i % 3]!); strong += r.winner === 'a' ? 1 : 0; bought += r.bought; privates += r.privates; assert.ok(r.lowest >= 0) }
  assert.ok(strong >= 11, `the hard bot won ${strong} of 16`); assert.ok(bought > 10 && privates > 2, `${bought} bought, ${privates} privately`)
})
export type { State }

test('statistics: guest and account totals add up, bests stay, and an unused mode reads as empty', () => {
  const a = { ...emptyMind(), rounds: 4, correct: 2, retained: 1.5, spent: 30, fastest: { ms: 900, matchId: 'a' } }, b = { ...emptyMind(), rounds: 6, correct: 2, retained: 0.5, spent: 10, fastest: { ms: 700, matchId: 'b' }, efficient: { share: 0.9, matchId: 'b', number: 3 } }
  const both = mergeMind(a, b); assert.deepEqual([both.rounds, both.correct, both.spent, both.fastest!.matchId, both.efficient!.share], [10, 4, 40, 'b', 0.9]); assert.equal(a.rounds, 4)
  const s = mindStats('p', { ...emptyProfile(), mind: { people: both, bots: emptyMind() } }); assert.equal(s.people.pointsRetained, 0.5); assert.equal(s.bots.pointsRetained, null); assert.equal(mindStats('p', emptyProfile()).people.rounds, 0)
})
test('Anime IQ: fewer clues count for more, five clues can count here, and other modes keep their two', () => {
  const run = (mode: Evidence['mode'], stage: number, stages = 6) => viewIq(measureIq(Array.from({ length: 60 }, (_, i): Evidence => ({
    question: `q${i}`, anime: `a${i}`, frames: [`f${i}`], genres: ['action'], tier: 'medium', match: `m${i >> 3}`, mode, at: i, correct: i % 2 === 0, result: i % 2 ? 'pass' : 'correct', wrongs: 0, elapsed: i % 2 ? null : 9_000, duration: 30_000, stage: i % 2 ? null : stage, stages, choices: null, score: 50, known: false, reliable: true
  })))).value!
  const v = [0, 1, 3, 5].map(n => run('mindgames', n)); assert.ok(v.every((x, i) => !i || x < v[i - 1]!), String(v)); assert.equal(run('rush', 3), run('rush', 5))
})
test('evidence packs: the checks refuse leaks, repeats, a lead as opening and clues that get weaker', () => {
  const make = (change: (p: MindSource) => void) => {
    const p: MindSource = { pack: 't', version: 1, assets: Array.from({ length: 6 }, (_, i) => ({ id: `x${i}`, file: `x${i}`, frameId: `f${i}`, subjectId: 's', animeId: 'show', source: 'https://media.kitsu.app/x', credit: 'c' })), sets: [{ id: 'set', animeId: 'show', review: { by: 'ai' }, evidence: Array.from({ length: 6 }, (_, i) => ({ asset: `x${i}`, category: i === 5 ? 'decisive' as const : 'object' as const, strength: 20 + i * 10, about: 'thing' })) }] }
    change(p); return checkMind([p], new Map([['show', {} as Anime]])).map(i => i.message).join()
  }
  assert.equal(make(() => {}), '')
  assert.match(make(p => { p.sets[0]!.evidence[0]!.category = 'main-character' }), /may not open/); assert.match(make(p => { p.sets[0]!.evidence[4]!.strength = 1 }), /stronger/); assert.match(make(p => { p.assets[1]!.frameId = 'f0' }), /same frame/)
  assert.match(make(p => { p.assets[2]!.animeId = 'other' }), /another show/); assert.match(make(p => { p.sets[0]!.evidence[2]!.category = 'decisive' }), /last picture/); assert.match(make(p => { p.sets.push({ ...p.sets[0]!, id: 'two' }) }), /already in/)
})

test('the committed evidence: every set passes, covers all difficulties of show, uses allowed sources and keeps the exclusions', () => {
  const p = JSON.parse(readFileSync('content/packs/mind-evidence/evidence.json', 'utf8')) as MindSource, shows = new Map(loadCatalogueSources().anime.map(a => [a.id, a]))
  assert.deepEqual(checkMind([p], shows), []); assert.ok(p.sets.filter(s => !s.boss).length >= 600 && p.sets.filter(s => s.boss).length >= 60 && new Set(p.sets.map(s => s.animeId)).size >= 200)
  assert.ok(p.assets.every(a => ['media.kitsu.app', 'img1.ak.crunchyroll.com', 's4.anilist.co'].includes(new URL(a.source).hostname) && a.credit)); assert.ok(p.sets.every(s => s.review.by === 'ai'), 'nobody has checked these by eye yet')
  assert.ok(!p.sets.some(s => ['kiss-x-sis', 'yosuga-no-sora', 'keijo'].includes(s.animeId)))
  // A picture an earlier pack excluded must not return through this one.
  const pack = (n: string) => JSON.parse(readFileSync(`content/packs/${n}/pack.json`, 'utf8')) as { assets: { id: string; source: string }[] }, curation = ['00-late-clues', '20-visual-review', '30-dna-review', '30-lesser-known-shows', '40-new-shows', '50-chatgpt-review'].map(f => JSON.parse(readFileSync(`content/curation/${f}.json`, 'utf8')) as { assets?: Record<string, { exclude?: string }> })
  const banned = new Set(['anime-wide', 'anime-cast'].flatMap(n => pack(n).assets).filter(a => curation.some(c => c.assets?.[a.id]?.exclude)).map(a => a.source)); assert.ok(banned.size > 0); assert.deepEqual(p.assets.filter(a => banned.has(a.source)).map(a => a.id), [])
})
