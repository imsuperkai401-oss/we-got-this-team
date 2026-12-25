// Everything a player can look back on, counted from finished matches. Nothing here trusts a browser.
import type { AnimeIq, MatchBreakdown, MatchPage, MatchSummary, MatchTotals, Mode, ModeSlice, PersonalRecord, PlayerStats, Result, RivalrySummary, Slice, Tier, TrendPoint, Versus } from '../../../packages/contracts/index.ts'
import type { MatchReview, Rewards, Rivalry } from '../../../packages/contracts/index.ts'
import { measureIq, viewIq } from '../../../packages/rules/iq.ts'
import type { Evidence, IqState } from '../../../packages/rules/iq.ts'
import { midpoint } from './difficulty.ts'
import type { Row, Store } from './store.ts'

const day = 86_400_000
const share = (a: number, b: number) => b ? Math.round(a / b * 1000) / 1000 : 0
const mean = (sum: number, n: number) => n ? Math.round(sum / n) : null
type Param = string | number

export const totalsOf = (results: { result: Result }[]): MatchTotals => {
  let wins = 0, losses = 0, draws = 0, run = 0, best = 0
  for (const { result } of results) {
    if (result === 'void') continue // called off, so it neither counts nor breaks a streak
    if (result === 'win') { wins++; best = Math.max(best, ++run) } else { run = 0; if (result === 'loss') losses++; else draws++ }
  }
  const matches = wins + losses + draws
  return { matches, wins, losses, draws, winRate: matches ? share(wins, matches) : null, longestWinStreak: best, currentWinStreak: run }
}
const slice = (r: Row): Slice => ({ answered: r.n, correct: r.c ?? 0, accuracy: share(r.c ?? 0, r.n), averageMs: r.ms === null || r.ms === undefined ? null : Math.round(r.ms), unaided: r.u ?? 0 })
/** Times leave out titles a filter had already given away, as the profile's fastest answer always has. */
const measures = "COUNT(*) n, SUM(result='correct') c, SUM(result='correct' AND stage=0 AND known=0) u, AVG(CASE WHEN result='correct' AND known=0 THEN elapsed END) ms"
const none = (): Slice => ({ answered: 0, correct: 0, accuracy: 0, averageMs: null, unaided: 0 })
const summary = (r: Row): MatchSummary => ({
  matchId: r.match, finishedAt: r.finished, mode: r.mode as Mode, difficulty: r.difficulty, result: r.result as Result, vs: r.vs as Versus, score: r.score,
  rival: r.rival_name === null ? null : { id: r.rival, name: r.rival_name, score: r.rival_score ?? 0, bot: r.vs === 'bot' },
  answered: r.answered, correct: r.correct, averageMs: mean(r.ms, r.correct), fastestMs: r.fastest, speedPoints: r.speed, bestStreak: r.run, detail: !!r.detail
})
const withDetail = "f.*, EXISTS(SELECT 1 FROM history h WHERE h.player=f.player AND h.match=f.match AND h.rewards IS NOT NULL) detail"

export class Stats {
  private readonly store: Store
  private readonly iqs = new Map<string, { last: number; n: number; state: IqState }>()
  constructor(store: Store) { this.store = store }

  view(player: string, vs: Versus | 'all', step: 'day' | 'week', now: number): PlayerStats {
    const s = this.store, only = vs === 'all' ? '' : ' AND vs=?', args: Param[] = vs === 'all' ? [player] : [player, vs]
    const facts = s.all(`SELECT * FROM facts WHERE player=?${only} ORDER BY finished, match`, ...args), played = facts.filter(f => f.result !== 'void')
    const all = slice(s.one(`SELECT ${measures} FROM attempts WHERE player=?${only}`, ...args)!), fastest = s.one(`SELECT MIN(elapsed) ms FROM attempts WHERE player=?${only} AND result='correct' AND known=0`, ...args)!.ms as number | null
    let run = 0, bestRun = 0
    for (const a of s.all(`SELECT result FROM attempts WHERE player=?${only} ORDER BY at, seq`, ...args)) { run = a.result === 'correct' ? run + 1 : 0; bestRun = Math.max(bestRun, run) }
    const difficulty = { easy: none(), medium: none(), hard: none() } as Record<Tier, Slice>
    for (const r of s.all(`SELECT tier, ${measures} FROM attempts WHERE player=?${only} GROUP BY tier`, ...args)) difficulty[r.tier as Tier] = slice(r)
    const genres = Object.fromEntries(s.all(`SELECT g.value genre, ${measures} FROM attempts a, json_each(a.genres) g WHERE player=?${only} GROUP BY g.value ORDER BY n DESC`, ...args).map(r => [r.genre, slice(r)]))
    const byMode = new Map(s.all(`SELECT mode, ${measures} FROM attempts WHERE player=?${only} AND mode IS NOT NULL GROUP BY mode`, ...args).map(r => [r.mode as string, slice(r)]))
    const modes: PlayerStats['modes'] = {}
    for (const mode of new Set(played.map(f => f.mode as Mode))) {
      const own = played.filter(f => f.mode === mode), { unaided: _, ...answers } = byMode.get(mode) ?? none()
      modes[mode] = { ...totalsOf(own as { result: Result }[]), answers, bestScore: Math.max(...own.map(f => f.score)) } satisfies ModeSlice
    }
    const p = s.profile(player)
    return {
      playerId: player, vs, matches: totalsOf(facts as unknown as { result: Result }[]),
      answers: { answered: all.answered, correct: all.correct, accuracy: all.accuracy, averageMs: all.averageMs, fastestMs: fastest, bestStreak: bestRun, speedPoints: facts.reduce((n, f) => n + (f.speed ?? 0), 0) },
      difficulty, genres, modes, trend: { step, points: trend(played, step, now) }, records: records(played),
      lifetime: { matches: p.played, wins: p.wins, botWins: p.botWins, losses: p.losses, draws: p.draws, answered: p.answered, correct: p.correct }, since: facts.find(f => f.speed !== null)?.finished ?? null
    }
  }

  /** Newest first. The cursor is the last row seen, so new matches never shift a page. */
  matches(player: string, o: { limit: number; cursor?: string | null; vs?: string | null; mode?: string | null; rival?: string | null }): MatchPage | null {
    const cut = o.cursor ? /^(\d{1,16})\.(.{1,60})$/.exec(o.cursor) : null
    if (o.cursor && !cut) return null
    const where = ['f.player=?'], args: Param[] = [player]
    if (o.vs) { where.push('f.vs=?'); args.push(o.vs) }
    if (o.mode) { where.push('f.mode=?'); args.push(o.mode) }
    if (o.rival) { where.push('f.rival=?'); args.push(o.rival) }
    if (cut) { where.push('(f.finished<? OR (f.finished=? AND f.match<?))'); args.push(Number(cut[1]), Number(cut[1]), cut[2]!) }
    const rows = this.store.all(`SELECT ${withDetail} FROM facts f WHERE ${where.join(' AND ')} ORDER BY f.finished DESC, f.match DESC LIMIT ?`, ...args, o.limit + 1), page = rows.slice(0, o.limit), last = page.at(-1)
    return { matches: page.map(summary), next: rows.length > o.limit && last ? `${last.finished}.${last.match}` : null }
  }
  breakdown(player: string, match: string, review: MatchReview | null, rewards: Rewards | null): MatchBreakdown | null {
    const f = this.store.one(`SELECT ${withDetail} FROM facts f WHERE f.player=? AND f.match=?`, player, match)
    if (!f) return null
    const by = (sql: string) => Object.fromEntries(this.store.all(sql, player, match).map(r => [r.k as string, slice(r)]))
    const points = this.iq(player).points, i = points.findIndex(p => p.match === match), one = (v: number) => Math.round(v * 10) / 10
    return {
      match: summary(f), difficulty: by(`SELECT tier k, ${measures} FROM attempts WHERE player=? AND match=? GROUP BY tier`),
      genres: by(`SELECT g.value k, ${measures} FROM attempts a, json_each(a.genres) g WHERE player=? AND match=? GROUP BY g.value`),
      iq: i < 0 ? null : { before: i ? one(points[i - 1]!.value) : null, after: one(points[i]!.value), counted: points[i]!.counted - (points[i - 1]?.counted ?? 0) }, rewards, review
    }
  }

  // ---- Anime IQ ----
  iq(player: string): IqState {
    const at = this.store.one('SELECT COUNT(*) n, COALESCE(MAX(seq), 0) last FROM attempts WHERE player=?', player)!, kept = this.iqs.get(player)
    if (kept && kept.n === at.n && kept.last === at.last) return kept.state
    const state = measureIq(this.store.all('SELECT * FROM attempts WHERE player=? ORDER BY at, seq', player).map((r): Evidence => ({
      question: r.question, anime: r.anime, frames: JSON.parse(r.frames), genres: r.genres ? JSON.parse(r.genres) : [], tier: r.tier, match: r.match, mode: r.mode, at: r.at, correct: r.result === 'correct', result: r.result,
      wrongs: r.wrongs, elapsed: r.elapsed, duration: r.duration, stage: r.stage, stages: r.stages, choices: r.choices, score: r.score ?? midpoint[r.tier as Tier], known: !!r.known, reliable: !!r.reliable
    })))
    if (this.iqs.size > 500) this.iqs.clear()
    this.iqs.set(player, { n: at.n, last: at.last, state })
    return state
  }
  iqView(player: string): AnimeIq { return viewIq(this.iq(player)) }
  forget(player: string) { this.iqs.delete(player) }

  // ---- rivalries ----
  /** Every pair is read from this player's own rows, so a rival who leaves cannot take the record away. */
  rivals(player: string, o: { limit: number; cursor?: string | null }): { rows: { rival: string; name: string; last: number }[]; next: string | null } | null {
    const cut = o.cursor ? /^(\d{1,16})\.(.{1,80})$/.exec(o.cursor) : null
    if (o.cursor && !cut) return null
    const rows = this.store.all(`SELECT rival, MAX(finished) last, (SELECT rival_name FROM facts x WHERE x.player=f.player AND x.rival=f.rival ORDER BY finished DESC LIMIT 1) name FROM facts f
      WHERE player=? AND rival IS NOT NULL AND result<>'void' GROUP BY rival ${cut ? 'HAVING last<? OR (last=? AND rival<?)' : ''} ORDER BY last DESC, rival DESC LIMIT ?`, player, ...(cut ? [Number(cut[1]), Number(cut[1]), cut[2]!] : []), o.limit + 1)
    const page = rows.slice(0, o.limit), end = page.at(-1)
    return { rows: page as { rival: string; name: string; last: number }[], next: rows.length > o.limit && end ? `${end.last}.${end.rival}` : null }
  }
  rivalry(player: string, rival: string): (Omit<RivalrySummary, 'rival'> & Pick<Rivalry, 'biggestWin' | 'closest' | 'longestStreak' | 'genres' | 'recent'> & { name: string }) | null {
    const rows = this.store.all(`SELECT ${withDetail} FROM facts f WHERE f.player=? AND f.rival=? AND f.result<>'void' ORDER BY f.finished, f.match`, player, rival)
    if (!rows.length) return null
    const { wins, losses, draws } = totalsOf(rows as unknown as { result: Result }[]), last = rows.at(-1)!
    let holder: 'me' | 'rival' | null = null, count = 0
    const longest = { mine: 0, theirs: 0 }
    for (const r of rows) {
      const now = r.result === 'win' ? 'me' : r.result === 'loss' ? 'rival' : null
      count = now && now === holder ? count + 1 : now ? 1 : 0; holder = now
      if (now) { const k = now === 'me' ? 'mine' : 'theirs'; longest[k] = Math.max(longest[k], count) }
    }
    // Someone who leaves early makes a lopsided score that says nothing, so margins only compare matches won on points.
    const decided = rows.filter(r => r.result !== 'draw' && Math.sign(r.score - r.rival_score) === (r.result === 'win' ? 1 : -1)).map(r => ({ r, margin: Math.abs(r.score - r.rival_score) }))
    const top = decided.reduce<typeof decided[number] | null>((a, b) => !a || b.margin > a.margin ? b : a, null), low = decided.reduce<typeof decided[number] | null>((a, b) => !a || b.margin <= a.margin ? b : a, null)
    const strong = (who: string) => this.store.all(`SELECT g.value genre, COUNT(*) n, AVG(result='correct') a FROM attempts t, json_each(t.genres) g WHERE t.player=? AND t.match IN (SELECT match FROM facts WHERE player=? AND rival=?) GROUP BY g.value HAVING n>=5 ORDER BY a DESC, n DESC LIMIT 3`, who, player, rival)
      .map(r => ({ genre: r.genre as string, answered: r.n as number, accuracy: Math.round(r.a * 1000) / 1000 }))
    const mine = rows.reduce((n, r) => n + r.score, 0), theirs = rows.reduce((n, r) => n + (r.rival_score ?? 0), 0)
    return {
      name: last.rival_name ?? 'Player', encounters: rows.length, wins, losses, draws, score: { mine, theirs, combined: mine + theirs }, streak: holder ? { holder, count } : null, lastAt: last.finished, lastMatchId: last.match,
      biggestWin: top && { holder: top.r.result === 'win' ? 'me' : 'rival', margin: top.margin, matchId: top.r.match, at: top.r.finished }, closest: low && { margin: low.margin, matchId: low.r.match, at: low.r.finished },
      longestStreak: longest, genres: { mine: strong(player), theirs: strong(rival) }, recent: rows.slice(-10).reverse().map(summary)
    }
  }
  met(a: string, b: string) { return !!this.store.one("SELECT 1 FROM facts WHERE player=? AND rival=? AND result<>'void' LIMIT 1", a, b) }
}

const monday = (at: number) => { const d = Math.floor(at / day); return (d - (d + 3) % 7) * day }
/** The last 14 days or 12 weeks. Empty steps are included, so a chart needs no gap filling. Days and weeks are UTC. */
const trend = (facts: Row[], step: 'day' | 'week', now: number): TrendPoint[] => {
  const size = step === 'day' ? day : 7 * day, count = step === 'day' ? 14 : 12, start = (at: number) => step === 'day' ? Math.floor(at / day) * day : monday(at), newest = start(now)
  return Array.from({ length: count }, (_, i) => {
    const from = newest - (count - 1 - i) * size, own = facts.filter(f => start(f.finished) === from), sum = (k: string) => own.reduce((n, f) => n + f[k], 0), answered = sum('answered'), correct = sum('correct')
    return { from, matches: own.length, wins: own.filter(f => f.result === 'win').length, answered, accuracy: answered ? share(correct, answered) : null, averageMs: mean(sum('ms'), correct) }
  })
}
const records = (facts: Row[]): PersonalRecord[] => {
  const best = (kind: PersonalRecord['kind'], label: string, unit: PersonalRecord['unit'], value: (f: Row) => number | null, low = false): PersonalRecord[] => {
    let top: { f: Row; v: number } | null = null
    for (const f of facts) { const v = value(f); if (v !== null && v > 0 && (!top || (low ? v < top.v : v > top.v))) top = { f, v } }
    return top ? [{ kind, label, value: top.v, unit, matchId: top.f.match, at: top.f.finished, mode: top.f.mode }] : []
  }
  return [
    ...best('score', 'Highest score', 'points', f => f.score), ...best('fastest', 'Fastest correct answer', 'ms', f => f.fastest, true), ...best('answer_streak', 'Most right in a row in one match', 'answers', f => f.run),
    ...best('win_margin', 'Biggest win', 'points', f => f.result === 'win' && f.rival_score !== null ? f.score - f.rival_score : null), ...best('speed_points', 'Most speed points', 'points', f => f.speed),
    ...best('accuracy', 'Best accuracy over 8 or more questions', 'share', f => f.answered >= 8 ? share(f.correct, f.answered) : null)
  ]
}
