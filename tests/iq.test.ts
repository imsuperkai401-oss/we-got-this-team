import assert from 'node:assert/strict'
import { test } from 'node:test'
import { iqRules, measureIq, viewIq } from '../packages/rules/iq.ts'
import type { Evidence } from '../packages/rules/iq.ts'

const genres = ['action', 'comedy', 'romance', 'mystery', 'sports']
const answer = (i: number, o: Partial<Evidence> = {}): Evidence => ({
  question: `q${i}`, anime: `a${i}`, frames: [`f${i}`], genres: [genres[i % 5]!], tier: 'medium', match: `m${Math.floor(i / 8)}`, mode: 'rush', at: i, correct: true, result: 'correct', wrongs: 0,
  elapsed: 6000, duration: 20_000, stage: 0, stages: 3, choices: null, score: 50, known: false, reliable: true, ...o
})
const miss = (i: number, o: Partial<Evidence> = {}) => answer(i, { correct: false, result: 'pass', elapsed: null, stage: null, ...o })
const run = (n: number, make: (i: number) => Evidence) => viewIq(measureIq(Array.from({ length: n }, (_, i) => make(i))))
const random = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
/** Someone who truly has this ability, playing a mixed deck. */
const person = (ability: number, n: number, seed: number, scores = [24, 48, 74]) => {
  const next = random(seed)
  return run(n, i => { const score = scores[i % scores.length]!, tier = score < 38 ? 'easy' : score < 58 ? 'medium' : 'hard', hard = (score - 50) * iqRules.perPoint, sees = [0, 1, 2].find(k => next() < 1 / (1 + Math.exp(-(ability - hard + iqRules.clue * k))) - (k ? 1 / (1 + Math.exp(-(ability - hard + iqRules.clue * (k - 1)))) : 0))
    return sees === undefined ? miss(i, { score, tier }) : answer(i, { score, tier, stage: sees, elapsed: 7000 * sees + 3500 }) })
}

test('it finds who knows more, and says how sure it is', () => {
  const at = (ability: number) => [1, 2, 3, 4, 5].map(s => person(ability, 200, s)), average = (l: ReturnType<typeof at>) => l.reduce((n, v) => n + v.value!, 0) / l.length
  const weak = average(at(-1)), middle = average(at(0)), strong = average(at(1.5))
  assert.ok(weak < middle - 8 && middle < strong - 10, `${weak} ${middle} ${strong}`)
  const few = person(0, 16, 3), many = person(0, 240, 3)
  assert.ok(many.high! - many.low! < (few.high! - few.low!) * 0.6); assert.equal(few.provisional, true); assert.ok(few.needs.length); assert.equal(many.provisional, false, JSON.stringify(many.needs))
  assert.equal(run(0, answer).value, null); assert.equal(run(0, answer).provisional, true)
})
test('knowledge outweighs speed: instant answers cannot make up for one harder question', () => {
  const slow = run(80, i => answer(i, { elapsed: 6900 })), quick = run(80, i => answer(i, { elapsed: 800 })), harder = run(80, i => answer(i, { elapsed: 6900, score: 62, tier: 'hard' }))
  assert.ok(quick.value! >= slow.value! && quick.value! - slow.value! <= 3, `${slow.value} ${quick.value}`); assert.ok(harder.value! > quick.value!)
  // A miss costs far more than being slow.
  assert.ok(run(80, i => i % 4 ? answer(i, { elapsed: 800 }) : miss(i)).value! < slow.value! - 10)
  // Needing clues is worth less than recognising the first one.
  assert.ok(run(60, i => answer(i, { stage: 2, elapsed: 16_000 })).value! < run(60, answer).value!)
})
test('farming fails: Easy questions hit a ceiling, repeats and one favourite show add nearly nothing', () => {
  const easy = (n: number) => run(n, i => answer(i, { score: 24, tier: 'easy' })), few = easy(100), lots = easy(3000), top = iqRules.centre + iqRules.perUnit * ((24 - 50) * iqRules.perPoint + iqRules.speed + Math.log(9))
  assert.ok(lots.value! <= Math.ceil(top) && lots.value! < 122, String(lots.value)); assert.ok(lots.value! - few.value! < 8); assert.ok(lots.ignored.too_easy! > 1000)
  assert.equal(lots.provisional, true, 'Easy alone never settles it'); assert.ok(run(300, i => answer(i, { score: 74, tier: 'hard' })).value! > lots.value! + 15)
  const once = run(40, answer), again = run(400, i => answer(i % 40, { match: `m${i}` })); assert.equal(again.value, once.value); assert.equal(again.ignored.repeat, 360)
  // Another crop of a frame already seen is a repeat too.
  assert.equal(run(20, i => answer(i, { frames: ['same'] })).counted, 1)
  assert.ok(run(60, i => answer(i, { anime: 'one' })).value! < run(60, answer).value!); assert.equal(run(200, i => answer(i, { anime: 'one' })).provisional, true)
})
test('answers that say nothing about knowledge are left out and counted openly', () => {
  const v = viewIq(measureIq([answer(0), answer(1, { known: true }), answer(2, { mode: 'revenge' }), miss(3, { reliable: false }), answer(4, { elapsed: 300 }), ...[8, 9, 10].map(i => miss(i, { result: 'timeout', match: 'away' }))]))
  assert.equal(v.counted, 1); assert.deepEqual(v.ignored, { title_known: 1, revenge: 1, connection: 1, too_fast: 1, idle: 3 })
  // Guessing between four options is worth less than naming it.
  assert.ok(run(40, i => answer(i, { choices: 4 })).value! < run(40, answer).value!)
  const h = run(24, i => i % 2 ? answer(i) : miss(i)).history; assert.equal(h.length, 3); assert.ok(h[0]!.high - h[0]!.low > h[2]!.high - h[2]!.low)
})
test('a lucky start does not stick: misses always count, and a strong player survives the odd slip', () => {
  const lucky = run(16, answer), after = run(136, i => i < 16 || i % 2 ? answer(i) : miss(i)); assert.ok(lucky.value! > 120); assert.ok(after.value! < 112, `${lucky.value} ${after.value}`)
  const strong = (slips: number) => run(180, i => { const hard = i % 3 === 2, o = { score: hard ? 74 : 24, tier: hard ? 'hard' : 'easy' }; return (hard ? i % 2 : slips && i % slips === 0) ? miss(i, o) : answer(i, o) }).value!
  assert.ok(strong(0) - strong(30) <= 4, `${strong(0)} ${strong(30)}`)
})
