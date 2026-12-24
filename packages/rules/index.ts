// Pure scoring and timeline functions. The server settles with these; the UI may use them for live estimates.
import type { Question, Stage, Tier } from '../contracts/aniq-contract-v1.ts'

export const tierPoints: Record<Tier, { base: number; speedCap: number }> = {
  easy: { base: 100, speedCap: 15 }, medium: { base: 200, speedCap: 30 }, hard: { base: 350, speedCap: 50 }
}
export const questionMs = 20_000
export const stageTimes = [0, 7_000, 14_000] as const
export const stageFactors = [1, 0.9, 0.75] as const
export const speedrunMs = 60_000

/** Index of the stage visible at an elapsed time. Intervals are left-inclusive. */
export const stageAt = (stages: readonly Stage[], elapsedMs: number): number => {
  let i = 0
  while (i + 1 < stages.length && stages[i + 1]!.atMs <= elapsedMs) i++
  return i
}

type Scored = Pick<Question, 'base' | 'speedCap' | 'durationMs' | 'stages'>
/** Base and speed points for a correct answer at `elapsedMs`. Each term is rounded separately. */
export const award = (q: Scored, elapsedMs: number) => {
  const stage = stageAt(q.stages, elapsedMs)
  const left = Math.min(1, Math.max(0, 1 - elapsedMs / q.durationMs))
  const base = Math.round(q.base * (q.stages[stage]?.baseFactor ?? 1))
  const speed = Math.round(q.speedCap * left)
  return { stage, base, speed, total: base + speed }
}

/** Is the picture on screen right now? False only between Memory Flash glimpses. */
export const pictureVisible = (stages: readonly Stage[], elapsedMs: number): boolean => {
  const s = stages[stageAt(stages, elapsedMs)]
  return !!s && (s.visibleMs === undefined || elapsedMs - s.atMs < s.visibleMs)
}

/** Largest Final Boss stake: 10% of settled points, capped at 100. */
export const maxStake = (score: number) => Math.min(100, Math.max(0, Math.floor(score / 10)))
