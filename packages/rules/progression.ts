// Progression rules: levels, XP, achievements, challenges and unlocks. Pure data and functions, shared by server and app.
import type { Cosmetic, Level, Rarity, Slot, Tier, Unlock } from '../contracts/index.ts'

/** What a player has done. Stored as one JSON document per player, so new counters need no migration. */
export type Profile = {
  xp: number
  played: number; wins: number; losses: number; draws: number; botWins: number; hardBotWins: number
  answered: number; correct: number; unaided: number; hard: number; characters: number; shows: number
  msTotal: number; fastest: number | null; run: number; bestRun: number
  flawless: number; comebacks: number; dailies: number; tower: number; weeklies: number
  /** Real people met in finished matches, at most 100. */
  met: string[]
  /** 1 once Anime IQ has stopped being provisional. */
  calibrated: number
  genres: Record<string, Count>; formats: Record<string, Count>; modes: Record<string, { played: number; wins: number }>
  mind?: { people: MindCount; bots: MindCount }
  days: { last: string; streak: number; best: number }
  today: { date: string; matches: number; rivals: Record<string, number>; challenges: Record<string, number> }
  week: { id: string; challenges: Record<string, number> }
  achievements: Record<string, number>
  equipped: Partial<Record<Slot, string | null>>
}
/** Mind Games totals, kept apart for matches against people and against bots. */
export type MindCount = {
  matches: number; wins: number; rounds: number; correct: number; clues: number; /** Points paid in solved rounds, and the sum of the shares of the base kept there. */ spent: number; retained: number
  clean: number; privates: number; privateSolved: number; assisted: number; bosses: number; bossesSolved: number
  fastest: { ms: number; matchId: string } | null; efficient: { share: number; matchId: string; number: number } | null
}
export const emptyMind = (): MindCount => ({ matches: 0, wins: 0, rounds: 0, correct: 0, clues: 0, spent: 0, retained: 0, clean: 0, privates: 0, privateSolved: 0, assisted: 0, bosses: 0, bossesSolved: 0, fastest: null, efficient: null })
export type Count = { answered: number; correct: number; ms: number }
export const emptyProfile = (): Profile => ({
  xp: 0, played: 0, wins: 0, losses: 0, draws: 0, botWins: 0, hardBotWins: 0, answered: 0, correct: 0, unaided: 0, hard: 0, characters: 0, shows: 0,
  msTotal: 0, fastest: null, run: 0, bestRun: 0, flawless: 0, comebacks: 0, dailies: 0, tower: 1, weeklies: 0, met: [], calibrated: 0, genres: {}, formats: {}, modes: {},
  days: { last: '', streak: 0, best: 0 }, today: { date: '', matches: 0, rivals: {}, challenges: {} }, week: { id: '', challenges: {} }, achievements: {}, equipped: {}
})

/** Level 2 takes 100 XP; each later level takes 25 more, up to 500. A typical match pays 60 to 110. */
export const levelOf = (xp: number): Level => {
  let level = 1, into = xp, needed = 100
  while (into >= needed) { into -= needed; level++; needed = Math.min(500, 100 + (level - 1) * 25) }
  return { level, xp, into, needed }
}
export const xpFor = {
  correct: { easy: 4, medium: 6, hard: 10 } satisfies Record<Tier, number>,
  unaided: 2, finished: 15, win: 25, draw: 12, firstToday: 30, challenge: 40, allChallenges: 30, weekly: 100,
  botWin: { easy: 5, normal: 10, hard: 15 } as Record<string, number>,
  /** A picture this player has already named pays a quarter. */
  repeat: 0.25,
  /** A win needs this many questions, so an early exit pays nothing to either side. */
  minQuestions: 3,
  /** Wins that pay per day against the same person. */
  sameRival: 5
}
/** Match XP falls after ten matches in a day and again after twenty. Challenges always pay in full. */
export const fatigue = (matchesToday: number) => matchesToday < 10 ? 1 : matchesToday < 20 ? 0.5 : 0.1

/** One finished match from one player's side. */
export type Deed = {
  mode: string; won: boolean; bot: string | null; score: number; questions: number
  answered: number; correct: number; unaided: number; hard: number; characters: number; genres: number; run: number
  /** Mind Games: rounds solved without buying a clue, and Black Cases solved. */
  clean?: number; cases?: number
}
type Task = { id: string; name: string; goal: number; gain: (d: Deed) => number; /** Best single match rather than a running total. */ best?: true }
/** Three are drawn for everyone each UTC day. All can be done against a bot. */
export const tasks: Task[] = [
  { id: 'name-12', name: 'Get 12 answers right', goal: 12, gain: d => d.correct },
  { id: 'hard-3', name: 'Solve 3 hard pictures', goal: 3, gain: d => d.hard },
  { id: 'unaided-6', name: 'Solve 6 pictures before a hint', goal: 6, gain: d => d.unaided },
  { id: 'characters-4', name: 'Name 4 characters', goal: 4, gain: d => d.characters },
  { id: 'win-1', name: 'Win a match', goal: 1, gain: d => d.won ? 1 : 0 },
  { id: 'matches-3', name: 'Finish 3 matches', goal: 3, gain: d => d.correct ? 1 : 0 },
  { id: 'daily-duel', name: 'Play the Daily Duel', goal: 1, gain: d => d.mode === 'daily' && d.correct ? 1 : 0 },
  { id: 'score-700', name: 'Score 700 in one match', goal: 700, gain: d => d.score, best: true },
  { id: 'run-4', name: 'Get 4 right in a row in one match', goal: 4, gain: d => d.run, best: true },
  { id: 'mind-clean-3', name: 'Solve 3 Mind Games rounds without buying a clue', goal: 3, gain: d => d.clean ?? 0 },
  { id: 'genres-4', name: 'Solve 4 genres in one match', goal: 4, gain: d => d.genres, best: true }
]

/** Three are drawn for everyone each week, Monday to Sunday UTC. About ten matches finish all of them, on any days, against anyone or a bot. */
export const weeklyTasks: Task[] = [
  { id: 'week-correct-50', name: 'Get 50 answers right', goal: 50, gain: d => d.correct },
  { id: 'week-hard-12', name: 'Solve 12 hard pictures', goal: 12, gain: d => d.hard },
  { id: 'week-unaided-25', name: 'Solve 25 pictures before a hint', goal: 25, gain: d => d.unaided },
  { id: 'week-characters-15', name: 'Name 15 characters', goal: 15, gain: d => d.characters },
  { id: 'week-wins-5', name: 'Win 5 matches', goal: 5, gain: d => d.won ? 1 : 0 },
  { id: 'week-matches-10', name: 'Finish 10 matches', goal: 10, gain: d => d.correct ? 1 : 0 },
  { id: 'week-mind-cases-2', name: 'Solve 2 Black Cases in Mind Games', goal: 2, gain: d => d.cases ?? 0 },
  { id: 'week-run-6', name: 'Get 6 right in a row in one match', goal: 6, gain: d => d.run, best: true },
  { id: 'week-score-1000', name: 'Score 1,000 in one match', goal: 1000, gain: d => d.score, best: true }
]

const mindSum = (p: Profile, k: 'matches' | 'clean' | 'bossesSolved') => (p.mind?.people[k] ?? 0) + (p.mind?.bots[k] ?? 0)
type Feat = { id: string; name: string; about: string; goal: number; value: (p: Profile) => number }
export const feats: Feat[] = [
  { id: 'first-win', name: 'First Light', about: 'Win a match', goal: 1, value: p => p.wins + p.botWins },
  { id: 'wins-10', name: 'Contender', about: 'Win 10 matches', goal: 10, value: p => p.wins + p.botWins },
  { id: 'wins-50', name: 'Undisputed', about: 'Win 50 matches', goal: 50, value: p => p.wins + p.botWins },
  { id: 'rival-5', name: 'Face to Face', about: 'Beat a real person 5 times', goal: 5, value: p => p.wins },
  { id: 'hard-bot', name: 'Machine Breaker', about: 'Beat the Hard bot', goal: 1, value: p => p.hardBotWins },
  { id: 'correct-50', name: 'Sharp Eye', about: 'Get 50 answers right', goal: 50, value: p => p.correct },
  { id: 'correct-250', name: 'Frame Reader', about: 'Get 250 answers right', goal: 250, value: p => p.correct },
  { id: 'correct-1000', name: 'Every Frame Counts', about: 'Get 1,000 answers right', goal: 1000, value: p => p.correct },
  { id: 'unaided-100', name: 'No Hints Needed', about: 'Solve 100 pictures before the first hint', goal: 100, value: p => p.unaided },
  { id: 'hard-25', name: 'Deep Cuts', about: 'Solve 25 hard pictures', goal: 25, value: p => p.hard },
  { id: 'fast-2s', name: 'Lightning', about: 'Answer correctly within 2 seconds', goal: 1, value: p => p.fastest !== null && p.fastest <= 2000 ? 1 : 0 },
  { id: 'run-10', name: 'On Fire', about: 'Get 10 right in a row', goal: 10, value: p => p.bestRun },
  { id: 'flawless', name: 'Flawless', about: 'Answer every picture in a match of 8 or more', goal: 1, value: p => p.flawless },
  { id: 'comeback', name: 'Turnabout', about: 'Win against a person after trailing by 200 points', goal: 1, value: p => p.comebacks },
  { id: 'characters-50', name: 'Familiar Faces', about: 'Name 50 characters', goal: 50, value: p => p.characters },
  { id: 'shows-25', name: 'Collector', about: 'Solve pictures from 25 shows', goal: 25, value: p => p.shows },
  { id: 'shows-100', name: 'Archivist', about: 'Solve pictures from 100 shows', goal: 100, value: p => p.shows },
  { id: 'genres-6', name: 'Wide Taste', about: 'Get 10 right in each of 6 genres', goal: 6, value: p => Object.values(p.genres).filter(g => g.correct >= 10).length },
  { id: 'modes-8', name: 'Explorer', about: 'Finish a match in 8 modes', goal: 8, value: p => Object.keys(p.modes).length },
  { id: 'daily-7', name: 'Regular', about: 'Play 7 Daily Duels', goal: 7, value: p => p.dailies },
  { id: 'days-3', name: 'Three Nights', about: 'Play 3 days in a row', goal: 3, value: p => p.days.best },
  { id: 'days-7', name: 'Full Moon', about: 'Play 7 days in a row', goal: 7, value: p => p.days.best },
  { id: 'tower-1', name: 'Summit', about: 'Clear a tower section', goal: 11, value: p => p.tower },
  { id: 'rival-25', name: 'Old Rivals', about: 'Beat real people 25 times', goal: 25, value: p => p.wins },
  { id: 'met-5', name: 'Good Company', about: 'Finish matches against 5 different people', goal: 5, value: p => p.met.length },
  { id: 'weekly-10', name: 'Steady Hand', about: 'Complete 10 weekly challenges', goal: 10, value: p => p.weeklies },
  { id: 'mind-first', name: 'Opening Move', about: 'Finish a Mind Games match', goal: 1, value: p => mindSum(p, 'matches') },
  { id: 'mind-clean-25', name: 'Cold Read', about: 'Solve 25 Mind Games rounds without buying a clue', goal: 25, value: p => mindSum(p, 'clean') },
  { id: 'mind-cases-10', name: 'Case Closed', about: 'Solve 10 Black Cases', goal: 10, value: p => mindSum(p, 'bossesSolved') },
  { id: 'calibrated', name: 'Connoisseur', about: 'Answer enough for a settled Anime IQ', goal: 1, value: p => p.calibrated }
]

const starter: Unlock = { by: 'starter' }, level = (n: number): Unlock => ({ by: 'level', level: n }), feat = (id: string): Unlock => ({ by: 'achievement', achievement: id })
/** Rarity follows effort: the level needed, or how long the achievement takes. It never changes what an item does. */
const rarities: Record<string, Rarity> = {
  'first-win': 'common', 'correct-50': 'common', 'days-3': 'common', 'rival-5': 'uncommon', 'hard-bot': 'uncommon', 'wins-10': 'uncommon', 'fast-2s': 'uncommon', 'met-5': 'uncommon', 'shows-25': 'uncommon', 'daily-7': 'uncommon',
  'mind-first': 'common', 'mind-clean-25': 'rare', 'mind-cases-10': 'epic', 'correct-1000': 'legendary', 'wins-50': 'legendary', 'shows-100': 'epic', 'rival-25': 'epic', 'weekly-10': 'epic', 'flawless': 'epic', 'days-7': 'epic', 'correct-250': 'rare'
}
const rarityOf = (u: Unlock): Rarity => u.by === 'starter' ? 'common' : u.by === 'achievement' ? rarities[u.achievement] ?? 'rare' : u.level < 5 ? 'uncommon' : u.level < 12 ? 'rare' : u.level < 25 ? 'epic' : 'legendary'
const item = (slot: Slot, key: string, name: string, unlock: Unlock): Cosmetic => ({ id: `${slot}-${key}`, slot, name, unlock, rarity: rarityOf(unlock) })
/** The numbered starters are the choices already in the profile editor, in the same order. They stay free. */
export const cosmetics: Cosmetic[] = [
  ...['Frost', 'Ren', 'Iris', 'Ember', 'Kitsune', 'Rose', 'Nova', 'Wave', 'Ink', 'Sol'].map((n, i) => item('avatar', String(i), n, starter)),
  ...['Halo', 'Orbit', 'Pulse'].map((n, i) => item('frame', String(i), n, starter)),
  item('frame', 'comet', 'Comet', level(5)), item('frame', 'aurora', 'Aurora', level(12)), item('frame', 'eclipse', 'Eclipse', level(20)), item('frame', 'crown', 'Moon Crown', feat('wins-50')),
  item('banner', 'moonrise', 'Moonrise', starter), item('banner', 'tide', 'Silver Tide', level(3)), item('banner', 'starfall', 'Starfall', level(8)), item('banner', 'nebula', 'Nebula', level(15)),
  item('banner', 'gallery', 'Gallery', feat('characters-50')), item('banner', 'summit', 'Summit', feat('tower-1')), item('banner', 'full-moon', 'Full Moon', feat('days-7')),
  ...['Moon Chaser', 'Frame Hunter', 'Night Owl', 'Scene Scout', 'Rival', 'Quiet Storm'].map((n, i) => item('title', String(i), n, starter)),
  item('title', 'rising', 'Rising Star', level(2)), item('title', 'veteran', 'Veteran', level(10)), item('title', 'legend', 'Living Legend', level(25)),
  item('title', 'lightning', 'Lightning', feat('fast-2s')), item('title', 'unstoppable', 'Unstoppable', feat('run-10')), item('title', 'flawless', 'Flawless', feat('flawless')),
  item('title', 'archivist', 'Archivist', feat('shows-100')), item('title', 'cold-read', 'Cold Read', feat('mind-clean-25')), item('title', 'case-closed', 'Case Closed', feat('mind-cases-10')), item('title', 'machine-breaker', 'Machine Breaker', feat('hard-bot')), item('title', 'every-frame', 'Every Frame Counts', feat('correct-1000')),
  item('title', 'old-rival', 'Old Rival', feat('rival-25')), item('title', 'steady-hand', 'Steady Hand', feat('weekly-10')), item('title', 'connoisseur', 'Connoisseur', feat('calibrated')),
  ...feats.map(f => item('badge', f.id, f.name, feat(f.id)))
]
export const owns = (p: Profile, c: Cosmetic) => c.unlock.by === 'starter' || (c.unlock.by === 'level' ? levelOf(p.xp).level >= c.unlock.level : c.unlock.achievement in p.achievements)
/** What a player still has to do for an item, in words and numbers. */
export const requirementOf = (p: Profile, c: Cosmetic): { requirement: string; progress: { have: number; goal: number } } => {
  const u = c.unlock
  if (u.by === 'starter') return { requirement: 'Yours from the start', progress: { have: 1, goal: 1 } }
  if (u.by === 'level') return { requirement: `Reach level ${u.level}`, progress: { have: Math.min(u.level, levelOf(p.xp).level), goal: u.level } }
  const f = feats.find(f => f.id === u.achievement)!
  return { requirement: f.about, progress: { have: u.achievement in p.achievements ? f.goal : Math.min(f.goal, f.value(p)), goal: f.goal } }
}
export const defaultLook = { avatar: 'avatar-0', frame: 'frame-0', banner: 'banner-moonrise', badge: null, title: 'title-0' } as const
