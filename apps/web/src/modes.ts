// The match types a player can choose, and the exact server rules behind each one.
import { duel } from '../../../packages/contracts/index.ts'
import type { Mode, Rules } from '../../../packages/contracts/index.ts'

type Choice = { name: string; about: string; rules: Partial<Rules>; fixed?: true; still?: true }
/** `fixed`: the mode sets its own difficulty. `still`: can also be played with full pictures only. */
export const modes = {
  rush: { name: 'Visual Rush', about: '8 pictures in mixed styles', rules: {}, still: true },
  mixed: { name: 'Mixed Arcade', about: 'Gets harder, then a Final Boss where you can risk points', rules: { boss: true } },
  show: { name: 'Guess the Show', about: 'A new scene every 7 seconds', rules: {} },
  dna: { name: 'Anime DNA', about: 'Clues build up, ending with the key art', rules: {} },
  connect: { name: 'Connecting Images', about: 'Three pictures at once. What links them?', rules: {} },
  memory: { name: 'Memory Flash', about: 'See it for 1 second, then 2, then for good', rules: {} },
  survival: { name: 'Survival', about: '3 lives each. Last one standing wins', rules: { count: 20 }, still: true },
  speedrun: { name: 'Speedrun', about: 'One 60-second clock for the whole match', rules: { count: 20 }, still: true },
  tower: { name: 'Tower', about: '10 floors, 3 lives, and a boss at the top', rules: { count: 10 }, fixed: true },
  mastery: { name: 'Mastery Clash', about: 'First to 3 correct answers before a hint', rules: { categories: ['scenes'] } },
  daily: { name: 'Daily Duel', about: 'One set of 8 pictures for the whole day', rules: {}, fixed: true },
  revenge: { name: 'Revenge', about: 'Shows you missed before, with new pictures', rules: {} },
  adaptive: { name: 'Adaptive', about: 'Gets harder or easier to match how you play', rules: {}, fixed: true }
} satisfies Partial<Record<Mode, Choice>>
export type PlayMode = keyof typeof modes
export const isPlayMode = (v: unknown): v is PlayMode => typeof v === 'string' && Object.hasOwn(modes, v)
export const modeInfo = (m: PlayMode): Choice => modes[m]
export const difficulties: Rules['difficulty'][] = ['mixed', 'easy', 'medium', 'hard']
export const rulesFor = (mode: PlayMode, difficulty: Rules['difficulty'], hints = true): Rules => {
  const m = modeInfo(mode)
  return { ...duel, ...m.rules, mode, difficulty: m.fixed ? 'mixed' : difficulty, hints }
}
export const modeName = (mode: Mode) => isPlayMode(mode) ? modes[mode].name : 'Duel'
