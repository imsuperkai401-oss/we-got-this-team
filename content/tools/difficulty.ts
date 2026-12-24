// npm run content:difficulty [-- <database>] : compares each picture's difficulty with how people really did. Suggests; never edits.
import { existsSync } from 'node:fs'
import { Store } from '../../apps/server/src/store.ts'

/** Fewer answers than this say more about the player than the picture. */
export const least = 20
/** Generous overlaps, so a picture near a border keeps the tier it has. */
export const suggest = (tier: 'easy' | 'medium' | 'hard', rate: number) =>
  rate >= 0.8 ? 'easy' : rate <= 0.3 ? 'hard' : tier === 'easy' && rate < 0.6 ? 'medium' : tier === 'hard' && rate > 0.5 ? 'medium' : tier

if (import.meta.main) {
  const file = process.argv[2] ?? process.env.ANIQ_DB ?? 'data/aniq.sqlite'
  if (!existsSync(file)) { console.error(`No database at ${file}`); process.exit(2) }
  const store = new Store(file), all = store.solveRates(), ready = all.filter(r => r.answers >= least && r.players >= 5), moves = ready.map(r => ({ ...r, suggested: suggest(r.tier, r.rate) })).filter(r => r.suggested !== r.tier)
  store.close()
  console.log(`${all.length} pictures answered; ${ready.length} have ${least}+ answers from 5+ people; ${moves.length} look misplaced`)
  for (const m of moves) console.log(`${m.question}\t${m.tier} -> ${m.suggested}\t${Math.round(m.rate * 100)}% of ${m.answers}`)
}
