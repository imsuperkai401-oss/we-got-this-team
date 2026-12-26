// Applies one finished match to one player's profile. No storage and no clock here, so every rule can be tested directly.
import type { Challenge, Equipped, HistoryEntry, Inventory, MatchReview, Mode, Progress, RewardLine, Rewards, Tally, Tier } from '../../../packages/contracts/index.ts'
import { cosmetics, defaultLook, fatigue, feats, levelOf, owns, requirementOf, tasks, weeklyTasks, xpFor } from '../../../packages/rules/progression.ts'
import { countMind } from './mind-stats.ts'
import type { Count, Deed, Profile } from '../../../packages/rules/progression.ts'
import { isBot } from './bot.ts'
import { seeded, shuffle } from './deck.ts'

/** One settled answer. `known`: a filter gave the title away. `again`: this player has named this picture before. */
export type Answer = { result: string; tier: Tier; category: string; target: string; stage: number | null; elapsed: number | null; genres: string[]; known: boolean; again: boolean }
export const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10)
export const tasksFor = (date: string) => { const t = [...tasks]; shuffle(t, seeded(`challenges:${date}`)); return t.slice(0, 3) }
const challenges = (p: Profile, date: string): Challenge[] => tasksFor(date).map(t => {
  const progress = p.today.date === date ? Math.min(t.goal, p.today.challenges[t.id] ?? 0) : 0
  return { id: t.id, name: t.name, goal: t.goal, progress, done: progress >= t.goal, xp: xpFor.challenge }
})
/** The Monday of that week, UTC. */
export const weekOf = (at: number) => { const d = Math.floor(at / 86_400_000); return dayOf((d - (d + 3) % 7) * 86_400_000) }
export const weeklyFor = (week: string) => { const t = [...weeklyTasks]; shuffle(t, seeded(`weekly:${week}`)); return t.slice(0, 3) }
const weekly = (p: Profile, week: string): Challenge[] => weeklyFor(week).map(t => {
  const progress = p.week.id === week ? Math.min(t.goal, p.week.challenges[t.id] ?? 0) : 0
  return { id: t.id, name: t.name, goal: t.goal, progress, done: progress >= t.goal, xp: xpFor.weekly }
})
const count = (into: Record<string, Count>, key: string, a: Answer) => {
  const c = into[key] ??= { answered: 0, correct: 0, ms: 0 }
  c.answered++; if (a.result === 'correct') { c.correct++; c.ms += a.elapsed ?? 0 }
}

export const applyMatch = (old: Profile, review: MatchReview, id: string, answers: Answer[], shows: number, tower: number, calibrated = false): { profile: Profile; rewards: Rewards; entry: HistoryEntry } => {
  const p = structuredClone(old), before = levelOf(p.xp), date = dayOf(review.finishedAt), lines: RewardLine[] = []
  const me = review.players.find(x => x.id === id)!, rival = review.players.filter(x => x.id !== id).sort((a, b) => b.score - a.score)[0]
  const won = review.winnerIds.includes(id), result = !review.contest ? 'void' : won ? review.winnerIds.length > 1 ? 'draw' : 'win' : 'loss'
  const bot = rival && isBot(rival.id) ? rival.name.split(' ')[0]!.toLowerCase() : null
  const right = answers.filter(a => a.result === 'correct'), fair = right.filter(a => !a.known), times = right.flatMap(a => a.elapsed ?? [])
  let run = 0, longest = 0
  for (const a of answers) {
    p.run = a.result === 'correct' ? p.run + 1 : 0; run = a.result === 'correct' ? run + 1 : 0
    p.bestRun = Math.max(p.bestRun, p.run); longest = Math.max(longest, run)
    count(p.formats, a.category, a); for (const g of a.genres) count(p.genres, g, a)
  }
  p.answered += answers.length; p.correct += right.length; p.unaided += fair.filter(a => a.stage === 0).length
  p.hard += fair.filter(a => a.tier === 'hard').length; p.characters += fair.filter(a => a.target === 'character').length
  p.msTotal += times.reduce((n, t) => n + t, 0)
  const quick = fair.flatMap(a => a.elapsed ?? [])
  if (quick.length) p.fastest = Math.min(p.fastest ?? Infinity, ...quick)
  p.shows = shows; p.tower = Math.max(p.tower, tower)

  if (calibrated) p.calibrated = 1
  const mind = countMind(p, review, id, !!bot, result === 'void' ? 'void' : result === 'win' ? 'win' : 'other')

  const week = weekOf(review.finishedAt)
  if (p.week.id !== week) p.week = { id: week, challenges: {} }
  if (p.today.date !== date) p.today = { date, matches: 0, rivals: {}, challenges: {} }
  /** Taking part means answering something: idling, or leaving, earns nothing and does not count towards a streak. */
  const took = !me.forfeited && right.length > 0
  if (result !== 'void') {
    p.played++
    if (result === 'win') { if (bot) { p.botWins++; if (bot === 'hard' && review.questions.length >= xpFor.minQuestions) p.hardBotWins++ } else p.wins++ } else if (result === 'draw') p.draws++; else p.losses++
    if (took) {
      const m = p.modes[review.rules.mode] ??= { played: 0, wins: 0 }; m.played++; if (result === 'win') m.wins++
      if (review.questions.length >= 8 && answers.length >= 8 && right.length === answers.length) p.flawless++
      if (result === 'win' && !bot && (review.awards.biggestComeback?.deficit ?? 0) >= 200 && review.awards.biggestComeback!.playerId === id) p.comebacks++
      if (rival && !bot && !p.met.includes(rival.id) && p.met.length < 100) p.met.push(rival.id)
      if (review.rules.mode === 'daily' && review.daily?.firstAttempt) p.dailies++
    }
  }
  const pay = (kind: RewardLine['kind'], label: string, xp: number) => { if (xp >= 1) lines.push({ kind, label, xp: Math.round(xp) }) }
  if (!me.forfeited) {
    const rate = fatigue(p.today.matches), worth = (a: Answer, xp: number) => a.again ? xp * xpFor.repeat : xp
    pay('answers', `${fair.length} right`, rate * fair.reduce((n, a) => n + worth(a, xpFor.correct[a.tier]), 0))
    pay('unaided', 'Before a hint', rate * fair.filter(a => a.stage === 0).reduce((n, a) => n + worth(a, xpFor.unaided), 0))
    if (took && result !== 'void' && review.questions.length >= xpFor.minQuestions) {
      pay('finished', 'Match finished', rate * xpFor.finished)
      const met = rival && !bot ? p.today.rivals[rival.id] ?? 0 : 0
      if (result === 'win' && met < xpFor.sameRival) pay('win', bot ? `Beat the ${bot} bot` : 'Victory', rate * (bot ? xpFor.botWin[bot] ?? 5 : xpFor.win))
      if (result === 'draw' && !bot && met < xpFor.sameRival) pay('draw', 'Draw', rate * xpFor.draw)
      if (rival && !bot) p.today.rivals[rival.id] = met + 1
      if (!p.today.matches) {
        pay('first_today', 'First match today', xpFor.firstToday)
        const yesterday = dayOf(review.finishedAt - 86_400_000)
        if (p.days.last !== date) p.days = { last: date, streak: p.days.last === yesterday ? p.days.streak + 1 : 1, best: p.days.best }
        p.days.best = Math.max(p.days.best, p.days.streak)
      }
      p.today.matches++
      const deed: Deed = {
        mode: review.rules.mode, won: result === 'win', bot, score: me.score, questions: review.questions.length, answered: answers.length, correct: fair.length,
        unaided: fair.filter(a => a.stage === 0).length, hard: fair.filter(a => a.tier === 'hard').length, characters: fair.filter(a => a.target === 'character').length,
        genres: new Set(fair.flatMap(a => a.genres)).size, run: longest, ...(mind ? { clean: mind.clean, cases: mind.cases } : {})
      }
      const list = tasksFor(date), was = list.filter(t => (p.today.challenges[t.id] ?? 0) >= t.goal).length
      for (const t of list) {
        const had = p.today.challenges[t.id] ?? 0, now = Math.min(t.goal, t.best ? Math.max(had, t.gain(deed)) : had + t.gain(deed))
        p.today.challenges[t.id] = now
        if (had < t.goal && now >= t.goal) pay('challenge', t.name, xpFor.challenge)
      }
      if (was < list.length && list.every(t => p.today.challenges[t.id]! >= t.goal)) pay('all_challenges', 'All of today’s challenges', xpFor.allChallenges)
      for (const t of weeklyFor(week)) {
        const had = p.week.challenges[t.id] ?? 0, now = Math.min(t.goal, t.best ? Math.max(had, t.gain(deed)) : had + t.gain(deed))
        p.week.challenges[t.id] = now
        if (had < t.goal && now >= t.goal) { p.weeklies++; pay('weekly', t.name, xpFor.weekly) }
      }
    }
  }
  const xp = lines.reduce((n, l) => n + l.xp, 0), had = new Set(cosmetics.filter(c => owns(old, c)).map(c => c.id))
  p.xp += xp
  const earned = feats.filter(f => !(f.id in p.achievements) && f.value(p) >= f.goal)
  for (const f of earned) p.achievements[f.id] = Math.round(review.finishedAt)
  return {
    profile: p,
    rewards: {
      matchId: review.matchId, result, xp, lines, before, after: levelOf(p.xp), challenges: challenges(p, date), weekly: weekly(p, week),
      achievements: earned.map(({ id, name, about }) => ({ id, name, about })), unlocked: cosmetics.filter(c => !had.has(c.id) && owns(p, c))
    },
    entry: {
      matchId: review.matchId, finishedAt: Math.round(review.finishedAt), mode: review.rules.mode as Mode, result, score: me.score,
      rival: rival ? { id: rival.id, name: rival.name, score: rival.score, bot: !!bot } : null,
      answered: answers.length, correct: right.length, averageMs: times.length ? Math.round(times.reduce((n, t) => n + t, 0) / times.length) : null, fastestMs: times.length ? Math.min(...times) : null, xp
    }
  }
}

const tally = (c: Count): Tally => ({ answered: c.answered, correct: c.correct, accuracy: c.answered ? Math.round(c.correct / c.answered * 1000) / 1000 : 0, averageMs: c.correct ? Math.round(c.ms / c.correct) : null })
const tallies = (all: Record<string, Count>) => Object.fromEntries(Object.entries(all).map(([k, c]) => [k, tally(c)]))
export const lookOf = (p: Profile): Equipped => ({ ...defaultLook, ...p.equipped })
export const progressView = (playerId: string, p: Profile, now: number): Progress => {
  const date = dayOf(now), fresh = p.today.date === date, yesterday = dayOf(now - 86_400_000)
  return {
    playerId, level: levelOf(p.xp),
    record: { played: p.played, wins: p.wins, losses: p.losses, draws: p.draws, botWins: p.botWins },
    answers: { ...tally({ answered: p.answered, correct: p.correct, ms: p.msTotal }), unaided: p.unaided, fastestMs: p.fastest, streak: p.run, bestStreak: p.bestRun },
    genres: tallies(p.genres), formats: tallies(p.formats), modes: p.modes as Progress['modes'],
    days: { streak: [date, yesterday].includes(p.days.last) ? p.days.streak : 0, best: p.days.best },
    daily: { date, resetsAt: Date.parse(`${date}T00:00:00Z`) + 86_400_000, challenges: challenges(p, date), matchXp: fatigue(fresh ? p.today.matches : 0) },
    weekly: { week: weekOf(now), resetsAt: Date.parse(`${weekOf(now)}T00:00:00Z`) + 7 * 86_400_000, challenges: weekly(p, weekOf(now)) },
    achievements: feats.map(f => ({ id: f.id, name: f.name, about: f.about, goal: f.goal, progress: Math.min(f.goal, f.value(p)), earnedAt: p.achievements[f.id] ?? null })),
    equipped: lookOf(p)
  }
}
export const inventoryView = (p: Profile): Inventory => ({ items: cosmetics.map(c => ({ ...c, owned: owns(p, c), ...requirementOf(p, c) })), equipped: lookOf(p) })
/** Returns what is wrong with the request, or null after applying it. */
export const equip = (p: Profile, change: Record<string, unknown>): string | null => {
  const next = { ...p.equipped }
  for (const [slot, id] of Object.entries(change)) {
    if (!Object.hasOwn(defaultLook, slot)) return 'Unknown slot'
    if (id === null && (slot === 'badge' || slot === 'title')) { next[slot] = null; continue }
    const c = cosmetics.find(c => c.id === id && c.slot === slot)
    if (!c) return 'Unknown item'
    if (!owns(p, c)) return 'That item is still locked'
    next[c.slot] = c.id
  }
  p.equipped = next
  return null
}
