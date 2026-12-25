import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { duel } from '../packages/contracts/index.ts'
import type { Outcome, Question } from '../packages/contracts/index.ts'
import type { LiveQuestion } from '../apps/server/src/content.ts'
import { footprint } from '../apps/server/src/deck.ts'
import type { Settled } from '../apps/server/src/room.ts'
import { Store, rankOf } from '../apps/server/src/store.ts'
import { World, fixtures } from './support/world.ts'

const bundle = fixtures().current
const of = (anime: string, category: string) => bundle.questions.find(q => q.animeId === anime && q.category === category && q.target === 'anime')!
let n = 0
const solve = (store: Store, q: LiveQuestion, o: Partial<Outcome> = {}, rules = duel, match = `m${++n}`) => {
  const outcome: Outcome = { playerId: 'a', result: 'correct', elapsedMs: 3000, stage: 0, baseAward: 0, speedAward: 0, stakeDelta: 0, delta: 0, total: 0, ...o }
  const asked = { number: 1, boss: false, stages: [{ effect: 'still' }] } as Question
  const s: Settled = { matchId: match, instanceId: `i${++n}`, rules, question: q, asked, reveal: { instanceId: 'x', answer: '', explanation: '', credits: [], outcomes: [outcome] }, frames: footprint(bundle, q), kind: 'regular', wrongs: new Map(), unreliable: new Set() }
  store.settled(s); return s
}
const card = (s: Store) => s.collection('a', bundle).cards[0]

test('Bronze, Silver, Gold, star; survives a reload; duplicates earn nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aniq-')), file = join(dir, 'x.sqlite')
  let store = new Store(file)
  const first = solve(store, of('naruto', 'scenes'), { elapsedMs: 4200 })
  assert.deepEqual([card(store)!.rank, card(store)!.bestUnaidedMs], ['bronze', 4200])
  store.settled(first); solve(store, of('naruto', 'scenes')); assert.equal(card(store)!.rank, 'bronze', 'same source again, any effect')
  assert.match(card(store)!.next!, /reach Silver/)
  solve(store, of('naruto', 'places')); assert.equal(card(store)!.rank, 'silver')
  store.close(); store = new Store(file); assert.equal(card(store)!.rank, 'silver')
  solve(store, of('naruto', 'food')); assert.equal(card(store)!.rank, 'gold')
  const hard = bundle.questions.find(q => q.animeId === 'naruto' && q.tier === 'hard' && q.target === 'anime' && !['scenes', 'places', 'food'].includes(q.category))!
  solve(store, hard, { stage: 1 }); assert.equal(card(store)!.rank, 'gold', 'aided solve is no star')
  store.close(); rmSync(dir, { recursive: true })
})
test('known titles, misses and thin coverage are honest', () => {
  const store = new Store(':memory:')
  solve(store, of('naruto', 'scenes'), {}, { ...duel, seriesId: 'naruto' }); assert.equal(card(store), undefined, 'series filter gives the title away')
  solve(store, of('naruto', 'places'), { result: 'timeout', elapsedMs: null, stage: null }); assert.equal(card(store), undefined)
  const locked = store.collection('a', bundle); assert.ok(locked.lockedCount > 0); assert.ok(!JSON.stringify(locked).includes('naruto'))
  solve(store, of('naruto', 'places'))
  const thin = { ...bundle, questions: [of('naruto', 'places')] }
  assert.deepEqual([store.collection('a', thin).cards[0]!.reachable, store.collection('a', thin).cards[0]!.next], ['bronze', 'More pictures needed'])
  assert.equal(rankOf([{ category: 'x', frames: ['1'], title: false, starry: true }], false), 'none')
})
test('Revenge needs an intervening match, uses fresh frames and retires after two', () => {
  const store = new Store(':memory:'), right = { do: 'right' as const }, wrong = { do: 'wrong' as const }
  const play = (w: World, plan: () => Record<string, any>) => { assert.equal(w.start(), 'ok'); while (w.state.phase === 'preparing') { w.round(plan()); w.next() } }
  assert.equal(new World(['a', 'b'], { mode: 'revenge' }, { store }).start(), 'revenge_unavailable')
  play(new World(['a', 'b'], { count: 4 }, { store }), () => ({ a: wrong, b: wrong }))
  const missed = new Set(['a', 'b'].flatMap(() => store.misses('a').map(m => m.subjectId)))
  assert.equal(missed.size, 0, 'no intervening match yet')
  play(new World(['a', 'b'], { count: 4, genres: ['sports'], difficulty: 'mixed' }, { store }), () => ({ a: right, b: { do: 'right', at: 2000 } }))
  const due = store.misses('a'); assert.ok(due.length > 0)
  const w = new World(['a', 'b'], { mode: 'revenge', count: 6 }, { store }); assert.equal(w.start(), 'ok')
  let revisited = 0
  while (w.state.phase === 'preparing') {
    const q = w.current(), old = due.find(m => m.subjectId === q.subjectId && m.target === q.target)
    if (old) { revisited++; assert.ok(!footprint(bundle, q).some(f => old.frames.includes(f)), 'fresh frame') }
    assert.ok(!JSON.stringify(w.state).includes('miss'), 'source of a miss stays private')
    w.round({ a: right, b: { do: 'right', at: 3000 } }); w.next()
  }
  assert.ok(revisited > 0)
  const s = new Store(':memory:'), [x, y, z] = ['scenes', 'places', 'food'].map(c => of('naruto', c))
  const count = () => (s as any).one('SELECT COUNT(*) n FROM misses').n
  solve(s, x!, { result: 'miss' }); solve(s, x!); assert.equal(count(), 1, 'same frame proves nothing'); solve(s, y!); assert.equal(count(), 1); solve(s, z!); assert.equal(count(), 0)
})
test('adaptive thresholds need twelve attempts from everyone', () => {
  const s = new Store(':memory:'), q = of('naruto', 'scenes')
  for (let i = 0; i < 11; i++) solve(s, q); assert.equal(s.adaptiveShift(['a']), 'hold')
  solve(s, q); assert.equal(s.adaptiveShift(['a']), 'up'); assert.equal(s.adaptiveShift(['a', 'b']), 'hold')
  for (let i = 0; i < 7; i++) solve(s, q, { result: 'miss' }); assert.equal(s.adaptiveShift(['a']), 'down')
})
