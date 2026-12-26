// Lifetime Mind Games figures, counted once per finished match from the server's own record of every round.
import type { MatchReview, MindStats, MindTotals } from '../../../packages/contracts/index.ts'
import { mindRules } from '../../../packages/rules/mind.ts'
import { emptyMind } from '../../../packages/rules/progression.ts'
import type { MindCount, Profile } from '../../../packages/rules/progression.ts'

/** Adds one match to the profile. Returns what the challenges need, or null for another mode. */
export const countMind = (p: Profile, review: MatchReview, id: string, bot: boolean, result: 'win' | 'other' | 'void'): { clean: number; cases: number } | null => {
  if (review.rules.mode !== 'mindgames') return null
  p.mind ??= { people: emptyMind(), bots: emptyMind() }
  const n = p.mind[bot ? 'bots' : 'people'], deed = { clean: 0, cases: 0 }
  if (result !== 'void') { n.matches++; if (result === 'win') n.wins++ }
  for (const q of review.questions) {
    const me = q.mind?.players.find(x => x.playerId === id), out = q.outcomes.find(o => o.playerId === id)
    // Sudden Death sells nothing and pays nothing, so it would only dilute these figures.
    if (!me || !out || out.result === 'forfeit' || q.mind!.kind === 'sudden_death') continue
    const privates = me.purchases.filter(x => x.private).length, boss = q.mind!.kind === 'black_case'
    n.rounds++; n.clues += me.purchases.length; n.privates += privates; if (boss) n.bosses++
    if (!me.award) continue
    n.correct++; n.spent += me.spent; n.retained += me.retained ?? 0
    if (privates) n.privateSolved++
    if (me.assisted) n.assisted++
    if (!me.purchases.length) { n.clean++; deed.clean++ }
    if (boss) { n.bossesSolved++; deed.cases++ }
    if (!n.fastest || me.award.elapsedMs < n.fastest.ms) n.fastest = { ms: me.award.elapsedMs, matchId: review.matchId }
    const share = Math.round(Math.min(1, me.award.total / (q.question.base * (1 + mindRules.speed))) * 1000) / 1000
    if (!n.efficient || share > n.efficient.share) n.efficient = { share, matchId: review.matchId, number: q.question.number }
  }
  return deed
}
export const mergeMind = (a: MindCount, b: MindCount): MindCount => {
  const out = structuredClone(a)
  for (const k of ['matches', 'wins', 'rounds', 'correct', 'clues', 'spent', 'retained', 'clean', 'privates', 'privateSolved', 'assisted', 'bosses', 'bossesSolved'] as const) out[k] += b[k]
  if (b.fastest && (!out.fastest || b.fastest.ms < out.fastest.ms)) out.fastest = b.fastest
  if (b.efficient && (!out.efficient || b.efficient.share > out.efficient.share)) out.efficient = b.efficient
  return out
}
const totals = (n: MindCount): MindTotals => ({
  matches: n.matches, wins: n.wins, rounds: n.rounds, correct: n.correct, cluesPurchased: n.clues, pointsSpent: n.spent, pointsRetained: n.correct ? Math.round(n.retained / n.correct * 1000) / 1000 : null,
  correctWithoutPurchases: n.clean, privateUsed: n.privates, privateSolved: n.privateSolved, opponentAssisted: n.assisted, blackCases: n.bosses, blackCasesSolved: n.bossesSolved, fastest: n.fastest, mostEfficient: n.efficient
})
export const mindStats = (playerId: string, p: Profile): MindStats => ({ playerId, people: totals(p.mind?.people ?? emptyMind()), bots: totals(p.mind?.bots ?? emptyMind()) })
