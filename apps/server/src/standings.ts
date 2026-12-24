// Pure winner rules.
import type { Mode } from '../../../packages/contracts/index.ts'

export type Standing = {
  id: string; score: number; correct: number; unaided: number; lives: number
  /** Question ordinal at which the player ran out of lives; Infinity while still in. */
  outAt: number
  forfeited: boolean
}
export const livesModes: readonly Mode[] = ['survival', 'tower']

const keys = (mode: Mode): ((s: Standing) => number)[] => [
  ...(livesModes.includes(mode) ? [(s: Standing) => s.outAt, (s: Standing) => s.lives] : []),
  ...(mode === 'mastery' ? [(s: Standing) => s.unaided] : []),
  s => s.score, s => s.correct, s => s.unaided
]
/** Players level at the top after every ordinary tiebreak. Forfeited players cannot win. */
export const leaders = (mode: Mode, all: Standing[]): string[] => {
  let top = all.filter(s => !s.forfeited)
  for (const key of keys(mode)) {
    const best = Math.max(...top.map(key))
    top = top.filter(s => key(s) === best)
  }
  return top.map(s => s.id)
}
/** Does a rule other than deck length end the match now? */
export const decided = (mode: Mode, all: Standing[]): boolean => {
  const active = all.filter(s => !s.forfeited)
  if (livesModes.includes(mode)) return active.filter(s => s.outAt === Infinity).length <= 1
  if (mode === 'mastery') return active.some(s => s.unaided >= 3)
  return false
}
