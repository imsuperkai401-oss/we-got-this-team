// The match types a player can choose, and the exact server rules behind each one.
import { duel } from '../../../packages/contracts/index.ts'
import type { Mode, Rules } from '../../../packages/contracts/index.ts'

type Choice = { name: string; about: string; rules: Partial<Rules>; fixed?: true; still?: true; pictures?: true }
/** `fixed`: the mode sets its own difficulty. `still`: can also be played with full pictures only. `pictures`: shows, characters or both. */
export const modes = {
  rush: { name: 'Visual Rush', about: '8 pictures in mixed styles', rules: {}, still: true, pictures: true },
  mixed: { name: 'Mixed Arcade', about: 'Gets harder, then a Final Boss where you can risk points', rules: { boss: true } },
  show: { name: 'Guess the Show', about: 'A new scene every 7 seconds', rules: {} },
  dna: { name: 'Anime DNA', about: 'Clues build up, ending with the key art', rules: {} },
  connect: { name: 'Connecting Images', about: 'Pick one scene in each row from the same anime, then type its title.', rules: {} },
  memory: { name: 'Memory Flash', about: 'Flash of detail, then 2 seconds of the full picture, then it stays', rules: {}, pictures: true },
  survival: { name: 'Survival', about: '3 lives each. Last one standing wins', rules: { count: 20 }, still: true, pictures: true },
  speedrun: { name: 'Speedrun', about: 'One 60-second clock for the whole match', rules: { count: 20 }, still: true, pictures: true },
  tower: { name: 'Tower', about: '10 floors, 3 lives, and a boss at the top', rules: { count: 10 }, fixed: true },
  mastery: { name: 'Mastery Clash', about: 'First to 3 correct answers before a hint', rules: { categories: ['scenes'] }, pictures: true },
  daily: { name: 'Daily Duel', about: 'One set of 8 pictures for the whole day', rules: {}, fixed: true },
  focus: { name: 'Series Focus', about: 'Pick one show and name its characters', rules: {} },
  revenge: { name: 'Revenge', about: 'Shows you missed before, with new pictures', rules: {} },
  adaptive: { name: 'Adaptive', about: 'Gets harder or easier to match how you play', rules: {}, fixed: true }
} satisfies Partial<Record<Mode, Choice>>
export type PlayMode = keyof typeof modes
export const isPlayMode = (v: unknown): v is PlayMode => typeof v === 'string' && Object.hasOwn(modes, v)
export const modeInfo = (m: PlayMode): Choice => modes[m]
export const difficulties: Rules['difficulty'][] = ['mixed', 'easy', 'medium', 'hard']
export type Pictures = 'all' | 'shows' | 'characters'
export const pictures: Pictures[] = ['all', 'shows', 'characters']
export type Setup = { mode: PlayMode; difficulty: Rules['difficulty']; pictures: Pictures; series: string }
/** Series Focus needs enough characters for a full match. */
export const focusReady = 8
export const rulesFor = ({ mode, difficulty, pictures, series }: Setup, hints = true): Rules => {
  const m = modeInfo(mode)
  const categories = !m.pictures || pictures === 'all' ? m.rules.categories ?? [] : pictures === 'characters' ? ['cast'] : mode === 'mastery' ? ['scenes'] : ['scenes', 'show', 'dna', 'connect']
  return { ...duel, ...m.rules, mode, categories, difficulty: m.fixed ? 'mixed' : difficulty, hints, ...(mode === 'focus' ? { seriesId: series } : {}) }
}
export const modeName = (mode: Mode) => isPlayMode(mode) ? modes[mode].name : 'Duel'
