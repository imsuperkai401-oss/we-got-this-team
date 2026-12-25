import assert from 'node:assert/strict'
import { test } from 'node:test'
import { duel, modes } from '../packages/contracts/index.ts'
import type { Rules } from '../packages/contracts/index.ts'
import { eligible, footprint, planDeck } from '../apps/server/src/deck.ts'
import type { Card } from '../apps/server/src/deck.ts'
import { decided, leaders } from '../apps/server/src/standings.ts'
import type { Standing } from '../apps/server/src/standings.ts'
import { adaptiveTiers } from '../apps/server/src/room.ts'
import { fixtures, World } from './support/world.ts'

const bundle = fixtures().current
const plan = (rules: Partial<Rules>, seed = 's', extra = {}) => planDeck({ bundle, rules: { ...duel, ...rules }, excluded: new Set<string>(), seed, ...extra })
const frames = (cs: Card[]) => cs.flatMap(c => footprint(bundle, c.question))

test('eight-question decks: distinct shows, varied formats, no repeated frame anywhere', () => {
  for (let i = 0; i < 40; i++) {
    const d = plan({ boss: true }, `seed${i}`), all = [...d.cards, ...d.reserves, d.boss!, ...d.bossReserves], marks = frames(all)
    assert.equal(d.cards.length, 8)
    assert.equal(new Set(d.cards.map(c => c.question.franchise)).size, 8)
    const formats = d.cards.map(c => c.question.category)
    assert.ok(new Set(formats).size >= 4)
    assert.ok(formats.every(f => formats.filter(x => x === f).length <= 2))
    assert.equal(new Set(marks).size, marks.length)
    assert.ok(d.boss!.question.boss && d.boss!.question.tier === 'hard')
    const kinds = d.cards.map(c => c.presentation.kind).filter(k => k !== 'still' && k !== 'ladder' && k !== 'dna' && k !== 'connect')
    assert.ok(kinds.every(k => kinds.filter(x => x === k).length <= 2))
  }
})
test('same seed, same deck; recent frames avoided when supply allows', () => {
  const ids = (s: string, extra = {}) => plan({}, s, extra).cards.map(c => c.question.id + c.presentation.id)
  assert.deepEqual(ids('x'), ids('x'))
  assert.notDeepEqual(ids('x'), ids('y'))
  const recent = new Set(frames(plan({}, 'x').cards))
  assert.ok(!frames(plan({}, 'z', { recent }).cards).some(f => recent.has(f)))
})
test('filters, spoilers, focus and static rules', () => {
  const pool = (r: Partial<Rules>, ex: string[] = []) => eligible(bundle, { ...duel, ...r }, new Set(ex))
  assert.ok(pool({}, ['naruto']).every(q => q.animeId !== 'naruto' && q.franchise !== 'naruto'))
  assert.ok(pool({ genres: ['sports'] }).every(q => q.genres.includes('sports')))
  const focus = pool({ mode: 'focus', seriesId: 'attack-on-titan' })
  assert.ok(focus.length >= 8 && focus.every(q => q.target !== 'anime' && q.animeId === 'attack-on-titan'))
  assert.ok(plan({ hints: false }).cards.every(c => c.presentation.kind === 'still'))
  assert.ok(plan({ mode: 'memory' }).cards.every(c => c.presentation.stages.length === 3 && c.presentation.stages[0]!.visibleMs === 1000))
  assert.ok(plan({ mode: 'dna' }).cards.every(c => c.presentation.kind === 'dna'))
  assert.ok(plan({ mode: 'connect' }).cards.every(c => c.presentation.stages.length === 1 && c.presentation.stages[0]!.assetIds.length === 9))
  assert.ok(plan({ boss: true, difficulty: 'easy' }).boss, 'boss is hard even in an easy match')
})
test('a narrow pool gives a shorter deck, never a duplicate', () => {
  const d = plan({ mode: 'focus', seriesId: 'naruto', count: 8 })
  assert.ok(d.cards.length > 0 && d.cards.length < 8)
  assert.equal(d.reserves.length, 0)
})
test('every mode can plan a deck from the fixtures', () => {
  for (const mode of modes) assert.ok(plan({ mode, ...(mode === 'focus' ? { seriesId: 'attack-on-titan' } : {}) }).cards.length >= 8, mode)
})
test('mixed ramps and adaptive moves exactly a quarter', () => {
  const rank = { easy: 0, medium: 1, hard: 2 }, t = plan({ mode: 'mixed' }).cards.map(c => rank[c.question.tier])
  assert.deepEqual(t, [...t].sort())
  const sum = (s: 'up' | 'down' | 'hold') => adaptiveTiers(8, s).reduce((n, x) => n + rank[x], 0)
  assert.equal(sum('up') - sum('hold'), 2); assert.equal(sum('hold') - sum('down'), 2)
})
test('winner rules', () => {
  const s = (id: string, o: Partial<Standing> = {}): Standing => ({ id, score: 0, correct: 0, unaided: 0, lives: 3, outAt: Infinity, forfeited: false, ...o })
  assert.deepEqual(leaders('rush', [s('a', { score: 5, correct: 1 }), s('b', { score: 5, correct: 2 })]), ['b'])
  assert.deepEqual(leaders('rush', [s('a', { score: 9, forfeited: true }), s('b')]), ['b'])
  assert.deepEqual(leaders('survival', [s('a', { score: 900, lives: 0, outAt: 2 }), s('b', { lives: 0, outAt: 4 }), s('c', { lives: 0, outAt: 4, score: 1 })]), ['c'])
  assert.deepEqual(leaders('tower', [s('a', { lives: 2, score: 1 }), s('b', { lives: 1, score: 99 })]), ['a'])
  assert.ok(decided('mastery', [s('a', { unaided: 3 }), s('b')])); assert.ok(!decided('mastery', [s('a', { unaided: 2 }), s('b')]))
  assert.deepEqual(leaders('mastery', [s('a', { unaided: 3, score: 1 }), s('b', { unaided: 2, score: 999 })]), ['a'])
})

test('Connecting Images needs all three rows, including on spare boards', () => {
  for (let k = 0; k < 12; k++) {
    const { cards, reserves } = plan({ mode: 'connect' }, 'board' + k)
    assert.equal(cards.length, 8)
    const all = [...cards, ...reserves]
    assert.equal(new Set(frames(all)).size, frames(all).length)
    for (const c of all) {
      const ids = c.presentation.stages[0]!.assetIds
      const rows = [0, 3, 6].map((start) =>
        ids.slice(start, start + 3).map((id) => bundle.assets.get(id)!.animeId),
      )
      rows.forEach((row, i) => {
        assert.equal(new Set(row).size, 3)
        assert.equal(row.filter((a) => rows[(i + 1) % 3]!.includes(a)).length, 2)
        assert.equal(ids[i * 3 + row.indexOf(c.question.animeId)], c.links![i])
      })
      assert.deepEqual(
        rows[0]!.filter((a) => rows.every((row) => row.includes(a))),
        [c.question.animeId],
      )
    }
  }
})
test('server accepts only a correct title and a complete ordered link, with retries', () => {
  const w = new World(['a', 'b'], { mode: 'connect' })
  w.start()
  w.open()
  const cmd = { type: 'guess' as const, ...w.target, selectedId: w.room.solution('a')! }
  const links = w.room.solutionLinks('a')!
  assert.equal(links.length, 3)
  assert.equal(w.state.reveal, null)
  assert.equal(w.send('a', cmd), 'retry')
  assert.equal(w.send('a', { ...cmd, links: [...links].reverse() }), 'retry')
  assert.equal(w.send('a', { ...cmd, links }), 'locked')
  w.answer('b', 'pass')
  assert.deepEqual(w.room.view().reveal?.links, links)
})
test('staged clues keep the original clear frame for the last step', () => {
  for (const mode of ['show', 'dna', 'memory', 'mastery', 'speedrun'] as const) {
    const d = plan({ mode, categories: mode === 'mastery' ? ['scenes'] : [] })
    for (const c of d.cards) {
      const steps = c.presentation.stages
      if (!['scenes', 'cast', 'dna', 'show', 'connect'].includes(c.question.category)) continue
      assert.notEqual(steps[0]!.effect, 'still')
      assert.equal(steps[2]!.effect, 'still')
      assert.equal(steps[2]!.atMs, mode === 'speedrun' ? 6500 : 14000)
    }
  }
})
