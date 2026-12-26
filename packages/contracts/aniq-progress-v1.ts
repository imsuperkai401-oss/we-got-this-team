// AniQ progression v1. ADDITIVE: plain JSON over same-origin HTTP with the session cookie. See docs/FRONTEND-HANDOFF.md.
import type { Outcome } from './aniq-contract-v1.ts'
import type { Mode } from './types.ts'

export type Slot = 'avatar' | 'frame' | 'banner' | 'badge' | 'title'
export type Equipped = Record<Slot, string | null>
/** How an item is earned. Nothing is ever sold. */
export type Unlock = { by: 'starter' } | { by: 'level'; level: number } | { by: 'achievement'; achievement: string }
export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary'
export type Cosmetic = { id: string; slot: Slot; name: string; unlock: Unlock; /** How hard it is to earn. */ rarity: Rarity }
/** `into` and `needed` describe the bar towards the next level. */
export type Level = { level: number; xp: number; into: number; needed: number }
export type Tally = { answered: number; correct: number; accuracy: number; averageMs: number | null }
export type Challenge = { id: string; name: string; goal: number; progress: number; done: boolean; xp: number }
export type Achievement = { id: string; name: string; about: string; goal: number; progress: number; earnedAt: number | null }
export type Result = 'win' | 'loss' | 'draw' | 'void'

/** GET /api/v1/me/progress */
export type Progress = {
  playerId: string
  level: Level
  record: { played: number; wins: number; losses: number; draws: number; botWins: number }
  answers: Tally & { unaided: number; fastestMs: number | null; streak: number; bestStreak: number }
  genres: Record<string, Tally>
  /** Keyed by question category, for example "scenes" or "cast". */
  formats: Record<string, Tally>
  modes: Partial<Record<Mode, { played: number; wins: number }>>
  days: { streak: number; best: number }
  daily: { date: string; resetsAt: number; challenges: Challenge[]; /** Share of match XP the next match pays, 1 down to 0.1. */ matchXp: number }
  weekly: { /** The Monday it began, UTC. */ week: string; resetsAt: number; challenges: Challenge[] }
  achievements: Achievement[]
  equipped: Equipped
}
/** GET /api/v1/me/inventory */
export type Inventory = { items: (Cosmetic & { owned: boolean; /** Ready to show, for example "Reach level 5". */ requirement: string; progress: { have: number; goal: number } })[]; equipped: Equipped }
/** PUT /api/v1/me/equipped takes any slots to change and answers with Inventory. */
export type EquipRequest = Partial<Equipped>

/** GET /api/v1/me/history?limit=20&before={finishedAt} */
export type HistoryEntry = {
  matchId: string; finishedAt: number; mode: Mode; result: Result
  score: number; rival: { id: string; name: string; score: number; bot: boolean } | null
  answered: number; correct: number; averageMs: number | null; fastestMs: number | null; xp: number
}
export type History = { matches: HistoryEntry[] }

export type RewardLine = { kind: 'answers' | 'unaided' | 'finished' | 'win' | 'draw' | 'first_today' | 'challenge' | 'all_challenges' | 'weekly'; label: string; xp: number }
/** GET /api/v1/matches/{matchId}/rewards. Ready as soon as the room reaches results or cancelled. */
export type Rewards = {
  matchId: string; result: Result; xp: number; lines: RewardLine[]
  before: Level; after: Level
  challenges: Challenge[]
  weekly?: Challenge[]
  achievements: { id: string; name: string; about: string }[]
  unlocked: Cosmetic[]
}

/** GET /api/v1/match/live. Everyone in the caller's room, plus standings that snapshots leave out. */
export type LiveMatch = {
  code: string | null; matchId: string | null
  /** null while level or before any points. */
  leaderId: string | null; margin: number
  players: { id: string; name: string; avatarId: string; bot: boolean; level: number; equipped: Equipped; streak: number; bestStreak: number; correct: number }[]
}

/** GET /api/v1/me/save. Opaque and signed. Send it with POST /api/v1/guest to bring the player back on a wiped server. */
export type SaveReply = { /** null when this server has no key to sign with. */ save: string | null; savedAt: number }

/** Derived on the device from ordinary snapshots by createMatchEvents(). Never sent over the wire. */
export type MatchEvent =
  | { type: 'match_start'; matchId: string; playerIds: string[] }
  | { type: 'question'; instanceId: string; number: number; boss: boolean; suddenDeath: boolean; replaced: boolean }
  | { type: 'question_ready'; instanceId: string; startAt: number; endAt: number }
  | { type: 'locked'; playerId: string }
  | { type: 'score'; playerId: string; result: Outcome['result']; delta: number; total: number }
  | { type: 'leader'; playerId: string | null; margin: number }
  | { type: 'streak'; playerId: string; count: number }
  | { type: 'streak_lost'; playerId: string; was: number }
  | { type: 'life_lost'; playerId: string; left: number }
  | { type: 'boss_wager'; deadline: number }
  | { type: 'connection'; playerId: string; connected: boolean }
  | { type: 'match_end'; matchId: string; winnerIds: string[]; contest: boolean; reason: string | null }
