// The match types a player can choose, and the exact server rules behind each one.
import { duel } from '../../../packages/contracts/index.ts'
import type { Mode, Rules } from '../../../packages/contracts/index.ts'

type Choice = { name: string; about: string; rules: Partial<Rules>; fixed?: true; length?: true; still?: true; pictures?: true }
/** `fixed`: the mode sets its own difficulty. `length`: the player chooses how many questions. `still`: can also be played with full pictures only. `pictures`: shows, characters or both. */
export const modes = {
  rush: { name: 'Visual Rush', about: 'Race through rounds of changing picture styles', rules: {}, length: true, still: true, pictures: true },
  mixed: { name: 'Mixed Arcade', about: 'Take on a mixed deck, then wager on the Final Boss', length: true, rules: { boss: true } },
  show: { name: 'Guess the Show', about: 'Follow a detail through three scenes and name the anime', length: true, rules: {} },
  dna: { name: 'Anime DNA', about: 'Compare the clues as they build toward the key art', length: true, rules: {} },
  connect: { name: 'Connecting Images', about: 'Link one scene per row, then type the anime. Hold to inspect.', length: true, rules: {} },
  memory: { name: 'Memory Flash', about: 'Catch a detail in 1 second. The next look lasts 2 seconds.', length: true, rules: {}, pictures: true },
  survival: { name: 'Survival', about: 'Three lives. Outlast your rival or finish with more lives.', rules: { count: 20 }, still: true, pictures: true },
  speedrun: { name: 'Speedrun', about: 'Share one 60-second clock. A quick solve saves time.', rules: { count: 20 }, still: true, pictures: true },
  tower: { name: 'Tower', about: 'Climb 10 floors on 3 lives. A boss guards the last floor.', rules: { count: 10 }, fixed: true },
  mastery: { name: 'Mastery Clash', about: 'Win by solving 3 rounds on the first clue', rules: { categories: ['scenes'] }, pictures: true },
  daily: { name: 'Daily Duel', about: 'Play the same 8-picture challenge all day', rules: {}, fixed: true },
  focus: { name: 'Series Focus', about: 'Choose a show and identify its characters', rules: {} },
  revenge: { name: 'Revenge', about: 'Revisit past misses with fresh pictures. Needs earlier misses.', length: true, rules: {} },
  mindgames: { name: 'Mind Games', about: 'Investigate with six pictures. Spend points on clues, but your rival sees them too.', length: true, rules: { boss: true } },
  adaptive: { name: 'Adaptive', about: 'Recent performance sets the difficulty mix for this duel', length: true, rules: {}, fixed: true }
} satisfies Partial<Record<Mode, Choice>>
export type PlayMode = keyof typeof modes
export const isPlayMode = (v: unknown): v is PlayMode => typeof v === 'string' && Object.hasOwn(modes, v)
export const modeInfo = (m: PlayMode): Choice => modes[m]
export const difficulties: Rules['difficulty'][] = ['mixed', 'easy', 'medium', 'hard']
export type Pictures = 'all' | 'shows' | 'characters'
export const pictures: Pictures[] = ['all', 'shows', 'characters']
export type Setup = { mode: PlayMode; difficulty: Rules['difficulty']; pictures: Pictures; series: string; length: number }
export const lengths = [8, 12, 16, 20]
/** Series Focus needs enough characters for a full match. */
export const focusReady = 8
export const rulesFor = ({ mode, difficulty, pictures, series, length }: Setup, hints = true): Rules => {
  const m = modeInfo(mode)
  const categories = !m.pictures || pictures === 'all' ? m.rules.categories ?? [] : pictures === 'characters' ? ['cast'] : mode === 'mastery' ? ['scenes'] : ['scenes', 'show', 'dna', 'connect']
  return { ...duel, ...(m.length && lengths.includes(length) ? { count: length } : {}), ...m.rules, mode, categories, difficulty: m.fixed ? 'mixed' : difficulty, hints, ...(mode === 'focus' ? { seriesId: series } : {}) }
}
export const modeName = (mode: Mode) => isPlayMode(mode) ? modes[mode].name : 'Duel'
