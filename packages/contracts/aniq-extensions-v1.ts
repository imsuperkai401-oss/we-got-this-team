// AniQ extensions v1. ADDITIVE ONLY: plain JSON over same-origin HTTP, same session cookie.
// Nothing here changes a WebSocket field in aniq-contract-v1.ts. See docs/CONTRACT-NOTES.md.
import type { Asset, Outcome, Question, Tier } from './aniq-contract-v1.ts'
import type { MindAward, MindReveal } from './aniq-mind-v1.ts'
import type { Room, Rules } from './types.ts'

export const extensions = 'aniq.ext.v1' as const

/** GET /api/v1/catalogues/manifest */
export type CatalogueManifest = Partial<Record<'anime' | 'character' | 'place' | 'object', string>>

/** POST /api/v1/guest response */
export type GuestReply = { playerId: string; name: string; avatarId: string; /** Set when signed in to an account. `name` and `avatarId` are then the account's own; send `edit: true` to change them. */ username?: string }

/** GET /api/v1/upcoming. Opaque images for the next questions of the caller's live match. */
export type Upcoming = { matchId: string | null; assets: Asset[] }

/** POST /api/v1/queue {rules}, GET /api/v1/queue, DELETE /api/v1/queue. On "matched", send join over the socket. */
export type QueueStatus =
  | { status: 'idle' }
  | { status: 'waiting'; since: number; waitingPlayers: number; needed: number; /** Players searching with other rules. */ elsewhere?: { mode: Rules['mode']; players: number }[] }
  | { status: 'matched'; code: string }

/** GET /api/v1/matches/{matchId}/review. Participants only, after the match finishes. */
export type MatchReview = {
  matchId: string
  rules: Rules
  finishedAt: number
  contest: boolean
  reason?: string
  players: { id: string; name: string; score: number; correct: number; unaided: number; forfeited: boolean }[]
  winnerIds: string[]
  /** null whenever nobody genuinely qualifies */
  awards: {
    biggestComeback: { playerId: string; deficit: number } | null
    earliestUnaided: { playerId: string; number: number; elapsedMs: number } | null
  }
  daily?: { date: string; version: string; firstAttempt: boolean }
  questions: {
    question: Question
    /** Mind Games: every picture, purchase and reward of this question. */
    mind?: MindReveal
    answer: string
    links?: string[]
    explanation: string
    credits: { assetId: string; source: string; credit: string }[]
    outcomes: Outcome[]
  }[]
}

/** Extra fields on the private `ack` of a correct guess. These points are final; the public score changes at the reveal. */
export type Receipt = { elapsedMs: number; points: { base: number; speed: number; stake: number; total: number }; mind?: MindAward }

export type Rank = 'none' | 'bronze' | 'silver' | 'gold' | 'star'
/** GET /api/v1/me/collection. Shows without a solve are only counted, never named. */
export type Collection = {
  cards: {
    animeId: string
    label: string
    rank: Rank
    /** Highest rank current published coverage can reach. */
    reachable: Rank
    categories: string[]
    formats: string[]
    bestUnaidedMs: number | null
    firstClearAt: number
    /** Human-readable next step, or null when complete. */
    next: string | null
  }[]
  characters: { id: string; label: string; firstClearAt: number }[]
  lockedCount: number
  towerCheckpoint: number
}

/** GET/PUT /api/v1/me/spoilers. Never shared with other players. */
export type Spoilers = { excluded: string[] }

/** GET /api/v1/me/presets, PUT /api/v1/me/presets/{name} (Rules), DELETE same. */
export type Presets = { presets: { name: string; rules: Rules }[] }

/** GET /api/v1/content. Honest counts. "playable" always excludes test fixtures. */
export type ContentStats = {
  version: string
  fixturesEnabled: boolean
  playable: { questions: number; shows: number; byCategory: Record<string, number>; byTier: Record<Tier, number> }
  fixtures: number
  /** Unapproved pictures loaded for a local preview. Never playable content. */
  drafts: number
  /** Distinct pictures behind those drafts. Sets reuse pictures, so this is lower than the question count. */
  draftPictures: number
  genres: string[]
  categories: string[]
  /** `byDifficulty` counts the show's characters as Series Focus would use them. A match has at most that many questions. */
  series: { id: string; label: string; focusQuestions: number; byDifficulty: Record<Tier, number> }[]
  /** Questions each mode can draw on, per difficulty, with no filters. Zero means the choice cannot be played. Focus: see `series`. */
  modes: Partial<Record<Rules['mode'], Record<Tier | 'mixed', number>>>
}

/** POST /api/v1/availability {rules}. Ask before Quick Match, a bot match or creating a room. Counts the caller's own spoiler exclusions. */
export type AvailabilityReply = {
  /** Questions that fit these rules, and the length a match would really have. */
  eligible: number; requested: number; deck: number; enough: boolean
  byDifficulty: Record<Tier | 'mixed', number>
  /** Offer this to the player. The server never switches difficulty by itself. */
  alternative: { difficulty: Tier | 'mixed'; eligible: number } | null
  /** Ready to show. Absent when the match would be full. */
  message?: string
}

/** POST /api/v1/reports */
export type Report = { matchId: string; instanceId: string; reason: 'crop' | 'answer' | 'spoiler' | 'title-leak' | 'other'; note?: string }

/** POST /api/v1/telemetry/presentation. Diagnostics only; never affects scores. */
export type Presentation = {
  matchId: string; instanceId: string; stage: number
  skewMs: number; decodeMs?: number; prepareMs?: number; cacheHit?: boolean; dropped?: boolean
}

/** Values the server places in the contract's free-form Room.reason. */
export type RoomReason =
  | 'boss_unavailable' | 'daily_blocked' | 'pool_empty' | 'pool_short' | 'revenge_unavailable'
  | 'adaptive_up' | 'adaptive_down' | 'adaptive_hold' | `tower_from_${number}`
  | 'prepare_timeout' | 'asset_replaced' | 'question_voided' | 'waiting_for_player' | 'sudden_death'
  | 'technical_fault' | 'everyone_left' | 'opponents_left'

export type RoomView = Room
