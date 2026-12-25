// Difficulty, picture quality, clues, curation and calibration.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { duel } from '../packages/contracts/index.ts'
import type { Rules, Tier } from '../packages/contracts/index.ts'
import { calibrate, limits, shiftsFrom, usablePlays } from '../apps/server/src/calibrate.ts'
import type { Play } from '../apps/server/src/calibrate.ts'
import { cluesFor, faultsOf, shown } from '../apps/server/src/clues.ts'
import type { Sight, View } from '../apps/server/src/clues.ts'
import { ContentStore, recalibrate } from '../apps/server/src/content.ts'
import type { BuiltAsset, Presentation } from '../apps/server/src/content-schema.ts'
import { availability, eligible, planDeck } from '../apps/server/src/deck.ts'
import { blend, characterKnowledge, pictureDifficulty, showKnowledge, tierOf } from '../apps/server/src/difficulty.ts'
import { readCuration } from '../apps/server/src/evidence.ts'
import { inspect, spells } from '../apps/server/src/quality.ts'
import { difficultyReport, reportPage } from '../apps/server/src/report.ts'
import { Store } from '../apps/server/src/store.ts'
import { disguise } from '../apps/server/src/style.ts'
import { World, fixtures } from './support/world.ts'
import { serve } from './support/live.ts'

const none = new Set<string>(), drafts = new ContentStore({ drafts: true }), real = drafts.current, installed = real.questions.length > 500
const sight = (light: number | ((i: number) => number), detail: number | ((i: number) => number) = 60): Sight => ({
  light: Uint8Array.from({ length: 144 }, (_, i) => typeof light === 'number' ? light : light(i)), detail: Uint8Array.from({ length: 144 }, (_, i) => typeof detail === 'number' ? detail : detail(i)),
  colour: new Uint8Array(48).fill(100), hues: new Uint8Array(12), vivid: 20, sharp: 90
})
const view = (s: Sight, faces: View['faces'] = []): View => ({ sight: s, faces, focus: null })
const single = (kind: Presentation['kind']): Presentation => ({ id: kind, version: 1, kind, notes: [''], stages: [{ atMs: 0, assetIds: ['x'], effect: 'still' }] })

test('show and picture difficulty are separate halves', () => {
  assert.ok(showKnowledge(1_000_000) < 5 && showKnowledge(20_000) > 95); assert.ok(characterKnowledge(2000) < 5 && characterKnowledge(0) === 100)
  const clear = { face: 0.1, richness: 0.6, unique: 1, keyArt: false, early: true }, plain = { face: 0, richness: 0.3, unique: 0, keyArt: false, early: false }
  assert.equal(tierOf(blend('scenes', showKnowledge(1_000_000), pictureDifficulty(plain, 'scenes'))), 'medium', 'a famous show can have a harder picture')
  assert.ok(blend('scenes', 70, pictureDifficulty(clear, 'scenes')) < blend('scenes', 70, pictureDifficulty(plain, 'scenes')) - 20, 'an obscure show can have an accessible one')
})
test('what a stage shows is worked out from the crop, tiles or effect on screen', () => {
  const half = sight(i => i % 12 < 6 ? 5 : 160, i => i % 12 < 6 ? 0 : 60) // black on the left
  assert.equal(shown(half, { effect: 'zoom', crop: [0, 0, 0.5, 1] }).clue, 0); assert.ok(shown(half, { effect: 'zoom', crop: [0.5, 0, 0.5, 1] }).clue > 0.99)
  assert.equal(shown(half, { effect: 'tiles', tiles: [0, 4, 8, 12] }).light, 5)
  const view1 = () => view(half), stages = (crop: [number, number, number, number]) => [{ atMs: 0, assetIds: ['x'], effect: 'zoom' as const, crop }, { atMs: 7000, assetIds: ['x'], effect: 'still' as const }]
  assert.deepEqual(faultsOf(stages([0, 0, 0.5, 0.5]), view1), ['opening_dark', 'opening_empty']); assert.deepEqual(faultsOf(stages([0.5, 0, 0.4, 0.9]), view1), [])
  assert.deepEqual(faultsOf([{ atMs: 0, assetIds: ['x'], effect: 'tiles', tiles: [2, 3] }, { atMs: 1, assetIds: ['x'], effect: 'tiles', tiles: [2, 3, 0] }], view1).at(-1), 'stage_adds_nothing')
})
test('every planned clue has a usable start, adds something, and keeps the face for later on Hard', () => {
  const face: [number, number, number, number] = [0.35, 0.1, 0.3, 0.3], patchy = sight(i => i % 12 < 5 ? 6 : 150, i => i % 12 < 5 ? 2 : 70)
  let r = 1; const random = () => (r = r * 16807 % 2147483647) / 2147483647
  for (const s of [sight(120), patchy, sight(60, 30)]) for (const kind of ['zoom', 'tiles', 'pixel', 'blur'] as const) for (const tier of ['easy', 'medium', 'hard'] as const) for (let i = 0; i < 10; i++) {
    const p = cluesFor({ presentation: single(kind), category: 'cast', mode: 'rush', tier, random, view: () => view(s, [face]) })
    assert.equal(p.stages.length, 3); assert.equal(p.stages[2]!.effect, 'still'); assert.deepEqual(faultsOf(p.stages, () => view(s, [face])), [], `${kind} ${tier}`)
    if (tier === 'hard' && p.kind === 'tiles') assert.ok(!p.stages[0]!.tiles!.includes(1) || !p.stages[0]!.tiles!.includes(2), 'the whole face is not open at once')
  }
})
test('unfit pictures are held back with a reason, and names in the picture are found despite misreadings', () => {
  const a = { id: 'x', width: 400, height: 225 } as BuiltAsset, codes = (s: Sight, text?: string) => inspect(a, view(s), text ? { text: [[0.1, 0.1, 0.3, 0.1, 0.9, text]] } : undefined, false, { titles: ['Attack on Titan', '進撃の巨人'], subject: [] }).filter(f => f.level === 'block').map(f => f.code)
  assert.deepEqual(codes(sight(120)), []); assert.ok(codes(sight(8)).includes('near_black')); assert.ok(codes(sight(250, 4)).includes('too_bright')); assert.ok(codes(sight(120, 2)).includes('empty')); assert.ok(codes({ ...sight(120), sharp: 8 }).includes('blurred'))
  assert.deepEqual(codes(sight(120), 'ATTACK 0N TITAN'), ['title_visible']); assert.deepEqual(codes(sight(120), 'EXIT'), [])
  assert.equal(spells(['Gin'], ['Gintama']), null); assert.equal(spells(['新撃の巨人'], ['進撃の巨人']), null, 'one different kanji in a short name is no proof'); assert.equal(spells(['進撃の巨人'], ['進撃の巨人']), '進撃の巨人')
})
test('a curation manifest is checked entry by entry and can never break the game', () => {
  const { curation, issues } = readCuration({ version: 1, assets: { a: { focus: [0.5, 0.3], difficulty: 40 }, b: { focus: [2, 0], prominence: 90 }, __proto__x: 5 }, questions: { q: { tier: 'hard', modes: ['rush'], clueOrder: ['1', '2', '3'], nonsense: 1 }, r: { modes: ['party'] } }, extra: {} }, 'x.json')
  assert.deepEqual(curation.assets.a, { focus: [0.5, 0.3], difficulty: 40 }); assert.deepEqual(curation.assets.b, { prominence: 90 }); assert.deepEqual(curation.questions.q, { tier: 'hard', modes: ['rush'], clueOrder: ['1', '2', '3'] })
  assert.equal(issues.length, 5); assert.ok(issues.every(i => i.level === 'warn')); assert.equal(readCuration({ version: 2 }, 'y').issues.length, 1); assert.equal(readCuration(null, 'z').issues.length, 1)
  assert.equal(readCuration(JSON.parse('{"version":1,"assets":{"__proto__":{"difficulty":3}}}'), 'p').curation.assets.x, undefined)
})
const play = (o: Partial<Play>): Play => ({ question: 'q', anime: 's', format: 'tiles', mode: 'rush', player: '1', match: 'm', correct: true, result: 'correct', elapsed: 4000, duration: 20_000, stage: 0, wrongs: 0, known: false, seenBefore: false, reliable: true, ...o })
test('calibration sets aside answers that say nothing about the question', () => {
  const miss = { correct: false, result: 'timeout', elapsed: null, stage: null }
  const { plays, dropped } = usablePlays([play({}), play({ player: 'bot:1' }), play({ known: true }), play({ seenBefore: true }), play({ reliable: false }), play({ elapsed: 90 }), play({ mode: 'revenge' }), play({ player: '9', match: 'afk', ...miss }), play({ ...miss })])
  assert.equal(plays.length, 2); assert.ok(Object.values(dropped).every(n => n === 1), JSON.stringify(dropped))
})
test('a few players change nothing, a crowd changes a little, and strong players do not make a question easy', () => {
  const qs = Array.from({ length: 20 }, (_, i) => ({ id: `q${i}`, animeId: `s${i}` })), score = new Map(qs.map(q => [q.id, 50]))
  const crowd = (people: number, solves: (p: number, q: number) => boolean) => Array.from({ length: people }, (_, p) => qs.map((q, i) => { const ok = solves(p, i); return play({ question: q.id, anime: q.animeId, player: `${p}`, match: `${p}`, correct: ok, result: ok ? 'correct' : 'pass', elapsed: 5000 }) })).flat()
  const shifts = (plays: Play[]) => shiftsFrom(calibrate(plays, score), qs)
  assert.equal(shifts(crowd(limits.questionPlayers - 1, () => true)).size, 0)
  const s = shifts(crowd(60, (p, q) => q === 0 ? false : q === 1 ? true : (p + q) % 2 === 0))
  assert.ok(s.get('q0')! > 5 && s.get('q1')! < -5); assert.ok([...s.values()].every(v => Math.abs(v) <= limits.totalShift)); assert.ok(!s.has('q5'))
  const strong = shifts([...crowd(30, () => true)]); assert.ok([...strong.values()].every(v => Math.abs(v) < 2), 'the players explain it, not the questions')
})
test('corrections make a new bundle, leave the daily baseline alone and can be undone', () => {
  const base = { ...real, questions: real.questions.length ? real.questions : [] }; if (!installed) return
  const q = base.questions.find(q => q.category === 'cast' && q.difficulty.score === 37)!, next = recalibrate(base, new Map([[q.id, 9]])), moved = next.questions.find(x => x.id === q.id)!
  assert.deepEqual([q.tier, moved.tier, moved.difficulty.score, moved.difficulty.source], ['easy', 'medium', 46, 'measured']); assert.equal(next.version, base.version); assert.equal(next.baseline, base); assert.equal(recalibrate(next, new Map()), base)
})
test('answers keep their context; wrong tries and faults reach storage; bots never do; old saves still open', () => {
  const store = new Store(':memory:'), w = new World(['a', 'bot:x'], { count: 3 }, { store }); (store as any).run("INSERT INTO players(id,name,avatar,created) VALUES('a','a','a',0)")
  w.start(); w.round({ a: { do: 'wrong', at: 900 } }); const p = store.plays(); assert.equal(p.length, 1); assert.equal(p[0]!.wrongs, 1); assert.equal(p[0]!.mode, 'rush'); assert.equal(p[0]!.duration, 20_000); assert.ok(!JSON.stringify(p).includes('"a"'), 'no player ID leaves the store')
  const save = store.exportPlayer('a'), other = new Store(':memory:'); save.attempts = save.attempts.map(a => a.slice(0, 13)); other.importPlayer(JSON.parse(JSON.stringify(save))); assert.deepEqual([other.plays()[0]!.wrongs, other.plays()[0]!.reliable], [null, true])
})
test('only Connecting Images boards get 25 seconds', () => {
  for (const mode of ['connect', 'rush', 'show', 'dna'] as const) { const w = new World(['a', 'b'], { mode, count: 2 }); w.start(); assert.equal(w.state.question!.durationMs, mode === 'connect' ? 25_000 : 20_000, mode) }
})
test('the style check knows an obvious board from a hidden one', () => {
  const s = (v: number) => Float32Array.from([v, 0]); assert.equal(disguise([[s(0), s(5), s(9)], [s(0), s(6), s(3)], [s(0), s(8), s(4)]], [0, 0, 0]), 0); assert.ok(disguise([[s(0), s(5), s(5)], [s(9), s(5), s(5)], [s(4), s(5), s(5)]], [0, 0, 0]) > 0.9)
})
test('availability is honest, offers a real alternative and never swaps by itself', () => {
  const b = fixtures().current, series = 'attack-on-titan', rules = (difficulty: Rules['difficulty']): Rules => ({ ...duel, mode: 'focus', seriesId: series, difficulty })
  for (const d of ['easy', 'medium', 'hard'] as Tier[]) { const a = availability(b, rules(d), none), pool = eligible(b, rules(d), none); assert.equal(a.eligible, pool.length); assert.equal(a.deck, planDeck({ bundle: b, rules: rules(d), excluded: none, seed: 'q' }).cards.length); assert.ok(pool.every(q => q.tier === d)); if (!a.enough && a.alternative) assert.ok(a.byDifficulty[a.alternative.difficulty] > a.eligible) }
  assert.deepEqual(availability(b, { ...rules('easy'), seriesId: 'naruto-shippuden', genres: ['sports'] }, none).alternative, null)
})
test('a first visitor can see the limits before having an identity, but nothing else', async () => {
  const app = await serve(); try {
    const ask = (rules: unknown) => fetch(`${app.url}/api/v1/availability`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rules }) })
    const r = await ask(duel); assert.equal(r.status, 200); assert.ok((await r.json() as any).eligible > 0); assert.equal(r.headers.get('set-cookie'), null); assert.equal((await ask({ mode: 'nope' })).status, 400)
    assert.equal((await fetch(`${app.url}/api/v1/me/progress`)).status, 401)
  } finally { await app.stop() }
})
test('real content: Series Focus always has all three difficulties, ranked by fame inside the show', { skip: !installed && 'pictures are not installed' }, () => {
  for (const s of drafts.stats().series.filter(s => s.focusQuestions >= 8)) { const v = Object.values(s.byDifficulty); assert.ok(Math.min(...v) >= 2 && Math.max(...v) - Math.min(...v) <= 2, s.id); assert.equal(v.reduce((a, b) => a + b), s.focusQuestions) }
  const focus = (d: Tier) => planDeck({ bundle: real, rules: { ...duel, mode: 'focus', seriesId: 'one-piece', difficulty: d }, excluded: none, seed: 'x' }).cards.map(c => c.question.answer)
  assert.ok(focus('easy').includes('Monkey D. Luffy') && focus('hard').includes('Arlong')); assert.equal(new Set(focus('hard')).size, focus('hard').length); assert.ok(focus('hard').length >= 7)
})
test('real content: every mode has full decks at every difficulty, and blocked pictures are never dealt', { skip: !installed && 'pictures are not installed' }, () => {
  const blocked = new Set(real.held.filter(h => h.kind === 'picture').map(h => h.id)); assert.ok(blocked.size > 5)
  for (const mode of ['rush', 'show', 'dna', 'connect', 'memory', 'mastery', 'mixed'] as const) for (const difficulty of ['easy', 'medium', 'hard', 'mixed'] as const) for (let i = 0; i < 3; i++) {
    const d = planDeck({ bundle: real, rules: { ...duel, mode, difficulty }, excluded: none, seed: `${i}` }); assert.equal(d.cards.length, 8, `${mode} ${difficulty}`); assert.ok(d.reserves.length >= 4)
    for (const c of [...d.cards, ...d.reserves]) { assert.ok(c.presentation.stages.flatMap(s => s.assetIds).every(a => !blocked.has(a))); if (difficulty !== 'mixed' && d.cards.includes(c)) assert.equal(c.question.tier, difficulty) }
  }
})
test('the report is for the key holder only, names nobody, and explains missing evidence', async () => {
  const report = difficultyReport(new Store(':memory:'), fixtures().current, {}); assert.match(report.connectingImages.advice, /Not enough/); assert.ok(reportPage(report).includes('None proven yet')); assert.equal(report.insufficientlyTested.count, fixtures().current.questions.length)
  const app = await serve({}, { adminKey: 'a-long-test-key' })
  try {
    const at = `${app.url}/api/v1/admin/report`, as = (key: string) => ({ headers: { authorization: `Basic ${Buffer.from(`x:${key}`).toString('base64')}` } })
    assert.equal((await fetch(at)).status, 401); assert.equal((await fetch(at, as('wrong-key-here'))).status, 401)
    const page = await fetch(at, as('a-long-test-key')); assert.equal(page.status, 200); assert.match(await page.text(), /difficulty report/); assert.equal((await (await fetch(`${at}?format=json`, as('a-long-test-key'))).json() as any).evidence.players, 0)
  } finally { await app.stop() }
  const closed = await serve(); try { assert.equal((await fetch(`${closed.url}/api/v1/admin/report`)).status, 404) } finally { await closed.stop() }
})
