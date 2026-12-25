// Ranked play is prepared, not running. The tables (seasons, ratings, rating_history), types and this seam exist; no match touches them.
import type { RankedStatus } from '../../../packages/contracts/index.ts'

/** Agreed values for later. They can still change, because nothing has been rated with them. */
export const rankedPlan = {
  /** Glicko-2: a rating, how sure it is, and how much it swings. Suits few players who meet irregularly. */
  start: { rating: 1500, deviation: 350, volatility: 0.06 }, placementMatches: 10,
  /** Ranked should not open before this many people play regularly. */
  leastPlayers: 30
} as const
export const rankedStatus = (): RankedStatus => ({ active: false, reason: 'Ranked opens once enough people play regularly for fair matches.', placementMatches: rankedPlan.placementMatches, season: null })
