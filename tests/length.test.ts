// Match length, the climb in Mixed matches, and who counts as well known.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { duel } from '../packages/contracts/index.ts'
import type { Mode, Rules, Tier } from '../packages/contracts/index.ts'
import { lengths, modeInfo, modes, rulesFor } from '../apps/web/src/modes.ts'
import type { PlayMode } from '../apps/web/src/modes.ts'
import { ContentStore } from '../apps/server/src/content.ts'
import { availability, footprint, planDeck, ramp, towerTiers } from '../apps/server/src/deck.ts'
import { borders, floorOf, knownBy, showKnowledge } from '../apps/server/src/difficulty.ts'
import { disguise } from '../apps/server/src/style.ts'
import { adaptiveTiers, checkRules } from '../apps/server/src/room.ts'
import { fixtures, World } from './support/world.ts'

const none = new Set<string>(), rank = { easy: 0, medium: 1, hard: 2 }
const real = new ContentStore({ drafts: true }).current, installed = real.questions.length > 500
const setup = { mode: 'rush' as PlayMode, difficulty: 'mixed' as const, pictures: 'all' as const, series: 'one-piece', length: 8 }
const sized = (Object.keys(modes) as PlayMode[]).filter(m => modeInfo(m).length)

test('only the last quarter is hard at every length: 2, 3, 4 and 5 questions', () => {
  for (const [n, hard] of [[8, 2], [12, 3], [16, 4], [20, 5]] as const) {
    const t = ramp(n); assert.equal(t.length, n); assert.ok(t.slice(0, n - hard).every(x => x !== 'hard')); assert.ok(t.slice(n - hard).every(x => x === 'hard'))
    assert.deepEqual(t.map(x => rank[x]), t.map(x => rank[x]).sort()); assert.ok(t.filter(x => x === 'easy').length >= n / 4)
    for (const s of ['up', 'down', 'hold'] as const) assert.ok(adaptiveTiers(n, s).slice(0, n - hard).every(x => x !== 'hard'), `adaptive ${s} ${n}`)
  }
  assert.ok([...towerTiers, 'hard'].filter(x => x === 'hard').length <= 3)
})
test('players choose the length where it makes sense, and fixed modes ignore it', () => {
  assert.deepEqual(lengths, [8, 12, 16, 20])
  assert.deepEqual(sized.sort(), ['adaptive', 'connect', 'dna', 'memory', 'mindgames', 'mixed', 'revenge', 'rush', 'show'])
  for (const mode of Object.keys(modes) as PlayMode[]) for (const length of lengths) {
    const r = rulesFor({ ...setup, mode, length }), usual = rulesFor({ ...setup, mode }).count
    assert.equal(r.count, modeInfo(mode).length ? length : usual, mode); checkRules(r, fixtures().current.anime.has('one-piece') ? fixtures().current : real)
  }
  assert.equal(rulesFor({ ...setup, length: 500 }).count, 8, 'a damaged saved setting falls back')
})
test('rarely known shows are always Hard and side characters are never Easy', () => {
  assert.equal(floorOf(showKnowledge(900_000), true), 0); assert.equal(floorOf(showKnowledge(900_000), false), borders.medium)
  assert.equal(floorOf(showKnowledge(180_000), true), borders.medium); assert.equal(floorOf(showKnowledge(60_000), true), borders.hard)
})
const skip = !installed && 'pictures are not installed'
test('real content: nothing rarely known before the last quarter, at any length, in any sized mode', { skip }, () => {
  for (const mode of sized.filter(m => m !== 'revenge' && (m !== 'mindgames' || real.mind!.length))) for (const count of lengths) {
    const rules: Rules = { ...duel, ...modeInfo(mode).rules, mode: mode as Mode, count }, edge = count * 3 / 4
    const d = planDeck({ bundle: real, rules, excluded: none, seed: `${mode}${count}` }), at = `${mode} ${count}`
    assert.equal(d.cards.length, count, at); assert.equal(new Set(d.cards.map(c => c.question.franchise)).size, count, `${at}: every show once`)
    const marks = [...d.cards, ...d.reserves].flatMap(c => footprint(real, c.question)); assert.equal(new Set(marks).size, marks.length, at)
    d.cards.forEach((c, i) => {
      if (i < edge) { assert.notEqual(c.question.tier, 'hard', `${at} question ${i + 1}: ${c.question.answer}`); assert.ok(c.question.difficulty.source === 'curated' || !c.question.difficulty.floor || c.question.difficulty.floor < borders.hard) }
      if (i && !c.question.boss && c.question.tier === d.cards[i - 1]!.question.tier) assert.ok(c.question.difficulty.score >= d.cards[i - 1]!.question.difficulty.score, `${at}: the climb is gradual`)
    })
    for (const difficulty of ['easy', 'medium', 'hard'] as Tier[]) if (mode !== 'adaptive') assert.ok(planDeck({ bundle: real, rules: { ...rules, difficulty }, excluded: none, seed: at }).cards.every(c => c.question.boss || c.question.tier === difficulty), `${at} ${difficulty} stays ${difficulty}`)
  }
})
test('real content: Easy characters are leads or famous, from famous shows', { skip }, () => {
  const easy = real.questions.filter(q => q.category === 'cast' && q.tier === 'easy' && q.difficulty.source !== 'curated'); assert.ok(easy.length > 100)
  assert.ok(easy.every(q => !q.difficulty.floor))
  assert.ok(!real.questions.some(q => q.difficulty.source === 'estimate' && q.tier === 'easy' && (q.difficulty.floor ?? 0) >= borders.medium)); assert.ok(knownBy.easy < knownBy.medium)
})
test('a pool too small for the chosen length says so before the match', { skip }, () => {
  const rules: Rules = { ...duel, mode: 'dna', difficulty: 'hard', genres: ['sports'], count: 20 }, a = availability(real, rules, none)
  assert.ok(a.deck < 20 && !a.enough); assert.equal(a.requested, 20)
})
test('real content: a full match of every length plays to the end', { skip }, () => {
  for (const count of lengths) {
    const w = new World(['a', 'b'], { count }, { bundle: real }); w.start(); let played = 0
    while (w.state.phase !== 'results' && played <= count) {
      w.round({ a: { do: 'right', at: 1000 }, b: { do: played % 2 ? 'right' : 'wrong', at: 2000 } }); played++; w.next()
    }
    assert.equal(played, count); assert.equal(w.state.phase, 'results'); assert.deepEqual(w.state.winnerIds, ['a'])
    assert.equal(w.store.review(w.state.matchId!, 'a')!.questions.length, count)
  }
})
test('real content: no Connecting Images board gives its answer away by look, even for a very unusual style', { skip }, () => {
  const check = (seed: string, count: number) => {
    const d = planDeck({ bundle: real, rules: { ...duel, mode: 'connect', count }, excluded: none, seed }), all = [...d.cards, ...d.reserves]
    for (const c of all) {
      const ids = c.presentation.stages[0]!.assetIds, rows = [0, 3, 6].map(i => ids.slice(i, i + 3)), hidden = disguise(rows.map(r => r.map(x => real.styles.get(x)!)), rows.map((r, k) => r.indexOf(c.links![k]!)))
      assert.ok(hidden > 0 && hidden < 1, `${seed}: ${c.question.answer}`)
    }
    return d.cards
  }
  assert.equal(check('audit:connect:70', 8).length, 8); for (let i = 0; i < 12; i++) assert.equal(check(`look${i}`, 20).length, 20)
  // Kaiba as a wanted answer every time: a fair board, or none.
  const kaiba = real.questions.find(q => q.id === 'set-connect-kaiba')!; let built = 0
  for (let i = 0; i < 12; i++) {
    const d = planDeck({ bundle: real, rules: { ...duel, mode: 'connect' }, excluded: none, seed: `kaiba${i}`, required: [kaiba] }); assert.equal(d.cards.length, 8)
    const c = d.cards.find(c => c.question.id === kaiba.id); if (!c) continue
    built++; const ids = c.presentation.stages[0]!.assetIds, rows = [0, 3, 6].map(k => ids.slice(k, k + 3)); assert.ok(disguise(rows.map(r => r.map(x => real.styles.get(x)!)), rows.map((r, k) => r.indexOf(c.links![k]!))) < 1)
  }
  assert.ok(built >= 6, `Kaiba boards built: ${built} of 12`)
})
