// Mind Games scoring. Pure, so the server settles with it and a screen may use it for live figures.
import type { Tier } from '../contracts/aniq-contract-v1.ts'
import type { MindAward } from '../contracts/aniq-mind-v1.ts'

export const mindRules = {
  counts: [8, 12, 16, 20] as readonly number[],
  base: { easy: 100, medium: 150, hard: 200 } as Record<Tier, number>,
  durationMs: 30_000,
  /** Shares of the base left from each moment on. A locked clue opens for everyone at every step after the first. */
  decay: [{ atMs: 0, share: 1 }, { atMs: 8_000, share: 0.9 }, { atMs: 16_000, share: 0.75 }, { atMs: 23_000, share: 0.6 }, { atMs: 27_000, share: 0.4 }],
  costs: [0.05, 0.1, 0.15, 0.2, 0.25],
  /** A right answer always earns at least this share of the base, before the speed bonus. */
  floor: 0.2, speed: 0.1,
  /** Being right before your rival gives back this share of what you paid for open clues, and `finder` of the base on top if you opened any. */
  lead: 1, finder: 0.05,
  /** Time between two purchases by one player. */
  gapMs: 2_000,
  /** Two people who ask for the same clue this close together bought it together. */
  windowMs: 250,
  boss: { durationMs: 35_000, factor: 1.25, costs: [0.05, 0.08, 0.12, 0.15, 0.18, 0.22] },
  /** Right answers this close together in Sudden Death are a tie. */
  suddenTieMs: 250,
  privates: { 8: 1, 12: 2, 16: 2, 20: 3 } as Record<number, number>
}
export type MindRules = typeof mindRules
/** Waiting time after a wrong guess. Two slips cost almost nothing; working through a list of titles does. */
export const guessPause = (wrongs: number) => wrongs <= 0 ? 0 : wrongs <= 2 ? 600 : wrongs <= 5 ? 1_500 : 3_000
export const mindBase = (tier: Tier, boss: boolean) => Math.round(mindRules.base[tier] * (boss ? mindRules.boss.factor : 1))
export const mindDuration = (boss: boolean) => boss ? mindRules.boss.durationMs : mindRules.durationMs
export const mindDecay = (durationMs: number) => mindRules.decay.map(d => ({ share: d.share, atMs: Math.round(d.atMs * durationMs / mindRules.durationMs) }))
export const mindCosts = (base: number, clues: number) => (clues === 6 ? mindRules.boss.costs : mindRules.costs).slice(0, clues).map(c => Math.round(base * c))
export const shareAt = (decay: readonly { atMs: number; share: number }[], elapsedMs: number) => { let s = 1; for (const d of decay) if (elapsedMs >= d.atMs) s = d.share; return s }

export type Tally = { base: number; durationMs: number; /** Paid for open clues. */ open: number; /** Paid for private ones. */ hidden: number; /** Right before the other player. */ first: boolean }
export const mindAward = (t: Tally, elapsedMs: number, r: MindRules = mindRules): MindAward => {
  const share = shareAt(r.decay.map(d => ({ share: d.share, atMs: Math.round(d.atMs * t.durationMs / r.durationMs) })), elapsedMs)
  const refund = t.first ? Math.floor(t.open * r.lead) : 0, finder = t.first && t.open ? Math.round(t.base * r.finder) : 0, spent = t.open + t.hidden - refund
  const base = Math.max(Math.round(t.base * r.floor), Math.round(t.base * share) - spent)
  const speed = Math.round(t.base * r.speed * Math.min(1, Math.max(0, 1 - elapsedMs / t.durationMs)))
  return { elapsedMs: Math.round(elapsedMs), share, base, spent, refund, finder, speed, total: base + finder + speed }
}
/** A clue may only be bought while its whole price still counts, or everything would be free near the end. */
export const affordable = (base: number, share: number, spent: number, cost: number, r: MindRules = mindRules) => Math.round(base * share) - spent - cost >= Math.round(base * r.floor)
