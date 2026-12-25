// Corrects difficulty estimates from real matches. Works on anonymous rows: a player is only a number that says "same person".
export type Play = {
  question: string; anime: string; format: string; mode: string | null; player: string; match: string
  correct: boolean; result: string; elapsed: number | null; duration: number | null; stage: number | null; wrongs: number | null
  /** The player already knew the show, or had seen one of the frames. */
  known: boolean; seenBefore: boolean; reliable: boolean
}
export type Dropped = Record<'bot' | 'title already known' | 'picture seen before' | 'revenge rematch' | 'connection or loading fault' | 'impossibly fast' | 'player was idle', number>
export type Measured = { answers: number; players: number; rate: number; expected: number; medianMs: number | null; averageStage: number | null; averageWrongs: number; shift: number; confident: boolean }

/** Below these nothing moves. Eight people, so that a few friends cannot decide a question between them; simulations showed fewer only adds noise. */
export const limits = { questionPlayers: 8, questionAnswers: 12, showPlayers: 8, showAnswers: 40, questionShift: 12, totalShift: 15 } as const
const fastest = 700, perPoint = 0.04

export const usablePlays = (plays: Play[]) => {
  const dropped: Dropped = { bot: 0, 'title already known': 0, 'picture seen before': 0, 'revenge rematch': 0, 'connection or loading fault': 0, 'impossibly fast': 0, 'player was idle': 0 }
  const active = new Set(plays.filter(p => p.correct || p.result === 'pass' || (p.wrongs ?? 0) > 0).map(p => `${p.player}/${p.match}`))
  const why = (p: Play): keyof Dropped | null => p.player.startsWith('bot:') ? 'bot' : p.known ? 'title already known' : p.seenBefore ? 'picture seen before' : p.mode === 'revenge' ? 'revenge rematch' : !p.reliable ? 'connection or loading fault'
    : p.correct && (p.elapsed ?? 0) < fastest ? 'impossibly fast' : !active.has(`${p.player}/${p.match}`) ? 'player was idle' : null
  return { plays: plays.filter(p => { const w = why(p); if (w) dropped[w]++; return !w }), dropped }
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x)), clamp = (v: number, max: number) => Math.max(-max, Math.min(max, v))
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return Math.round(s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2) }

/**
 * Fits player ability, format, show and question together, so a question is not called easy because strong players met it.
 * Every effect is pulled towards "the estimate was right", and only a crowd can pull it away.
 */
export const calibrate = (plays: Play[], score: ReadonlyMap<string, number>) => {
  const rows = plays.filter(p => score.has(p.question)), perPlayer = new Map<string, number>()
  for (const p of rows) perPlayer.set(p.player, (perPlayer.get(p.player) ?? 0) + 1)
  // Nobody counts for more than a quarter of everything, however much they play.
  const most = Math.max(20, rows.length / 4)
  const data = rows.map(p => ({
    p, weight: Math.min(1, most / perPlayer.get(p.player)!), prior: -(score.get(p.question)! - 50) * perPoint,
    // A quick, clean solve says "easy" louder than a late one after many wrong tries.
    y: p.correct ? 1 - 0.3 * Math.min(1, (p.elapsed ?? 0) / (p.duration ?? 20_000)) - Math.min(0.15, 0.03 * (p.wrongs ?? 0)) : 0
  }))
  let centre = 0
  const maps = { player: new Map<string, number>(), format: new Map<string, number>(), anime: new Map<string, number>(), question: new Map<string, number>() }
  const pull = { player: 1, format: 6, anime: 12, question: 7 }
  const kinds = Object.keys(maps) as (keyof typeof maps)[]
  const at = (d: typeof data[number]) => kinds.reduce((n, k) => n + (maps[k].get(d.p[k]) ?? 0), centre + d.prior)
  if (data.length) for (let round = 0; round < 12; round++) {
    let g = 0, h = 0.1
    for (const d of data) { const p = sigmoid(at(d)); g += d.weight * (d.y - p); h += d.weight * p * (1 - p) }
    centre += clamp((g - 0.1 * centre) / h, 1)
    for (const k of kinds) {
      const sums = new Map<string, [number, number]>()
      for (const d of data) { const p = sigmoid(at(d)), s = sums.get(d.p[k]) ?? [0, 0]; s[0] += d.weight * (d.y - p); s[1] += d.weight * p * (1 - p); sums.set(d.p[k], s) }
      for (const [id, [a, b]] of sums) { const now = maps[k].get(id) ?? 0; maps[k].set(id, now + clamp((a - pull[k] * now) / (b + pull[k]), 1)) }
    }
  }
  const group = (k: 'question' | 'anime') => { const m = new Map<string, typeof data>(); for (const d of data) { const l = m.get(d.p[k]); if (l) l.push(d); else m.set(d.p[k], [d]) } return m }
  const people = (l: typeof data) => new Set(l.map(d => d.p.player)).size
  const shows = new Map([...group('anime')].map(([id, l]) => [id, l.length >= limits.showAnswers && people(l) >= limits.showPlayers ? -maps.anime.get(id)! / perPoint : 0]))
  const measured = new Map<string, Measured>()
  for (const [id, l] of group('question')) {
    const players = people(l), confident = l.length >= limits.questionAnswers && players >= limits.questionPlayers, solved = l.filter(d => d.p.correct)
    const own = confident ? clamp(-maps.question.get(id)! / perPoint, limits.questionShift) : 0
    const stages = solved.flatMap(d => d.p.stage ?? [])
    // What this same group would have scored had the estimate been right.
    const expected = l.reduce((n, d) => n + sigmoid(at(d) - maps.question.get(id)! - maps.anime.get(d.p.anime)!), 0) / l.length
    measured.set(id, {
      answers: l.length, players, rate: solved.length / l.length, expected, medianMs: median(solved.flatMap(d => d.p.elapsed ?? [])), averageStage: stages.length ? stages.reduce((a, b) => a + b, 0) / stages.length : null,
      averageWrongs: l.reduce((n, d) => n + (d.p.wrongs ?? 0), 0) / l.length, shift: clamp(own + shows.get(l[0]!.p.anime)!, limits.totalShift), confident
    })
  }
  return { measured, shows }
}
/** Corrections to apply: measured questions, plus the show's own correction for its questions nobody has met yet. */
export const shiftsFrom = (c: ReturnType<typeof calibrate>, questions: { id: string; animeId: string }[]) =>
  new Map(questions.map(q => [q.id, c.measured.get(q.id)?.shift ?? clamp(c.shows.get(q.animeId) ?? 0, limits.totalShift)] as const).filter(([, v]) => Math.abs(v) >= 1))
