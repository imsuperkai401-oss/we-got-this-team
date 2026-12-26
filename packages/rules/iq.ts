// Anime IQ: how much anime a player knows, judged from which questions they get right. docs/ANIME-IQ.md explains it.
// A pure replay of recorded answers, so a better formula applies to everyone's past and nothing can drift.
import type { AnimeIq } from '../contracts/aniq-social-v1.ts'

/** One recorded answer, oldest first. `score` is the question's difficulty, 0 to 100. */
export type Evidence = {
  question: string; anime: string; frames: string[]; genres: string[]; tier: string; match: string; mode: string | null; at: number
  correct: boolean; result: string; wrongs: number | null; elapsed: number | null; duration: number | null
  /** Clue on screen when answered, from 0, and how many clues the question had. */
  stage: number | null; stages: number | null
  /** Options offered, when it was multiple choice. */
  choices: number | null
  score: number; known: boolean; reliable: boolean
}
export const iqVersion = 1
export const iqRules = {
  /** 100 means an even chance at a question of difficulty 50. One unit of ability is 15 points. */
  centre: 100, perUnit: 15,
  /** Units of difficulty per point of question score, as in calibrate.ts. */
  perPoint: 0.04,
  /** How much easier each further clue makes a question, in units, for at most two clues. */
  clue: 0.35, clues: 2,
  /** Mind Games shows whole pictures one by one instead of uncovering one, so each helps a little less but up to five count. */
  mind: { clue: 0.25, clues: 5 },
  /** The most that speed can ever be worth. About a third of one clue. */
  speed: 0.12,
  /** A right answer this likely proves nothing, so it earns nothing. This is what stops farming. A miss still counts. */
  obvious: 0.9,
  /** Anyone can slip, however well they know a show, so one odd miss costs a strong player little. */
  slip: 0.05,
  /** Uncertainty at the start, and how much of it returns per match because people learn. */
  start: 1.5 ** 2, drift: 0.0015,
  /** Another picture from a show already asked about counts for less, down to a fifth. */
  sameShow: 0.6, leastWeight: 0.2,
  tooFast: 700,
  /** Provisional until all of these hold. */
  need: { answers: 60, shows: 30, harder: 20, genres: 4, perGenre: 5, spread: 5 }
} as const
type Reason = keyof AnimeIq['ignored']
export type IqPoint = { match: string; at: number; value: number; spread: number; counted: number }
export type IqState = { ability: number; variance: number; counted: number; weight: number; shows: number; harder: number; genres: number; ignored: AnimeIq['ignored']; points: IqPoint[] }
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))
const valueOf = (ability: number) => iqRules.centre + iqRules.perUnit * ability
const spreadOf = (variance: number) => iqRules.perUnit * Math.sqrt(variance)

export const measureIq = (answers: Evidence[]): IqState => {
  const r = iqRules, seen = new Set<string>(), shows = new Map<string, number>(), genres = new Map<string, number>(), points: IqPoint[] = [], ignored: IqState['ignored'] = {}
  /** Someone who did nothing at all in a match was away, which says nothing about what they know. */
  const awake = new Set(answers.filter(a => a.correct || a.result === 'pass' || (a.wrongs ?? 0) > 0).map(a => a.match))
  let ability = 0, variance: number = r.start, counted = 0, weight = 0, harder = 0, match = ''
  for (const a of answers) {
    const marks = [`q:${a.question}`, ...a.frames], repeat = marks.some(m => seen.has(m))
    for (const m of marks) seen.add(m)
    const difficulty = (a.score - 50) * r.perPoint, guess = a.choices ? 1 / a.choices : 0
    // A miss means every clue was not enough. A solve is worth more the fewer clues it took.
    const by = a.mode === 'mindgames' ? r.mind : r, used = Math.min(by.clues, a.correct ? a.stage ?? 0 : Math.max(0, (a.stages ?? 1) - 1))
    const pace = a.correct && a.elapsed !== null && a.duration ? r.speed * Math.max(0, 1 - a.elapsed / a.duration) : 0
    const hard = difficulty - by.clue * used + pace, knows = sigmoid(ability - hard)
    const why: Reason | null = repeat ? 'repeat' : a.known ? 'title_known' : a.mode === 'revenge' ? 'revenge' : !a.reliable ? 'connection' : !awake.has(a.match) ? 'idle'
      : a.correct && (a.elapsed ?? 0) < r.tooFast ? 'too_fast' : a.correct && knows > r.obvious ? 'too_easy' : null
    if (why) ignored[why] = (ignored[why] ?? 0) + 1
    else {
      if (match !== a.match) variance += r.drift
      match = a.match
      const before = shows.get(a.anime) ?? 0, w = Math.max(r.leastWeight, 1 / (1 + r.sameShow * before))
      const p = guess + (1 - r.slip - guess) * knows, slope = (1 - r.slip - guess) * knows * (1 - knows)
      variance = 1 / (1 / variance + w * slope * slope / (p * (1 - p)))
      ability += variance * w * (a.correct ? slope / p : -slope / (1 - p))
      counted++; weight += w; shows.set(a.anime, before + 1)
      if (a.tier !== 'easy') harder++
      for (const g of a.genres) genres.set(g, (genres.get(g) ?? 0) + 1)
    }
    if (counted) {
      const point = { match: a.match, at: a.at, value: valueOf(ability), spread: spreadOf(variance), counted }
      if (points.at(-1)?.match === a.match) points[points.length - 1] = point; else if (!why) points.push(point)
    }
  }
  return { ability, variance, counted, weight, shows: shows.size, harder, genres: [...genres.values()].filter(n => n >= r.need.perGenre).length, ignored, points }
}
const one = (v: number) => Math.round(v * 10) / 10
export const viewIq = (s: IqState, keep = 100): AnimeIq => {
  const { need } = iqRules, spread = spreadOf(s.variance), value = valueOf(s.ability)
  const needs = [
    { text: 'Answers that count', have: Math.floor(s.weight), goal: need.answers }, { text: 'Different shows', have: s.shows, goal: need.shows },
    { text: 'Medium or Hard questions', have: s.harder, goal: need.harder }, { text: `Genres with ${need.perGenre} answers`, have: s.genres, goal: need.genres }
  ].filter(n => n.have < n.goal)
  return {
    value: s.counted ? Math.round(value) : null, low: s.counted ? Math.round(value - 1.96 * spread) : null, high: s.counted ? Math.round(value + 1.96 * spread) : null,
    provisional: needs.length > 0 || spread > need.spread, needs, counted: s.counted, ignored: s.ignored,
    history: s.points.slice(-keep).map(p => ({ matchId: p.match, at: p.at, value: one(p.value), low: one(p.value - 1.96 * p.spread), high: one(p.value + 1.96 * p.spread) })), version: iqVersion
  }
}
