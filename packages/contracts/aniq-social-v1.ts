// AniQ accounts, statistics, friends, rivalries, Anime IQ and ranked groundwork, v1.
// ADDITIVE: plain JSON over same-origin HTTP with the session cookie, plus one event stream. See docs/SOCIAL-FRONTEND-HANDOFF.md.
import type { Tier } from './aniq-contract-v1.ts'
import type { Mode, Rules } from './types.ts'
import type { MatchReview } from './aniq-extensions-v1.ts'
import type { Equipped, Level, Result, Rewards, Tally } from './aniq-progress-v1.ts'

// ---- accounts ----
export type Audience = 'everyone' | 'friends' | 'nobody'
/** `played` means friends and anyone you have finished a match against. */
export type Reach = 'played' | 'friends' | 'nobody'
export type Privacy = {
  /** Who sees statistics, Anime IQ and achievements. Name, look and level are always visible to people you meet. */
  profile: Audience
  /** Who sees online and in-match status. */
  presence: 'friends' | 'nobody'
  invites: Reach
  requests: 'everyone' | 'played' | 'nobody'
  /** Whether a username search can find this player. */
  search: boolean
}
export type Account = { playerId: string; username: string; name: string; avatarId: string; createdAt: number; privacy: Privacy }
/** GET /api/v1/account. Works without any identity. */
export type AccountState = {
  /** False when this server has no permanent database, or cannot reach it right now. Guest play is unaffected. */
  available: boolean
  reason: 'no_permanent_storage' | 'storage_unreachable' | null
  account: Account | null
  /** What this device's guest would bring into an account. Null when signed in or new. */
  guest: { matches: number; xp: number; level: number } | null
}
/** POST /api/v1/account/register {username, password, name?} and /recover {username, code, password}. The code is shown once and never again. */
export type AccountCreated = { account: Account; recoveryCode: string }
/** POST /api/v1/account/login {username, password, mergeGuest?} */
export type AccountSignedIn = { account: Account; merged: { matches: number; xp: number } | null }
/** GET /api/v1/account/sessions */
export type Sessions = { sessions: { id: string; device: string; createdAt: number; seenAt: number; current: boolean }[] }

// ---- statistics ----
export type Versus = 'human' | 'bot'
export type MatchTotals = {
  matches: number; wins: number; losses: number; draws: number
  /** Wins as a share of wins, losses and draws, 0 to 1. Null before the first match. */
  winRate: number | null
  longestWinStreak: number; currentWinStreak: number
}
export type AnswerTotals = Tally & { fastestMs: number | null; bestStreak: number; speedPoints: number }
export type Slice = Tally & { /** Correct before the first further clue. */ unaided: number }
export type ModeSlice = MatchTotals & { answers: Tally; bestScore: number | null }
export type TrendPoint = { from: number; matches: number; wins: number; answered: number; accuracy: number | null; averageMs: number | null }
export type PersonalRecord = { kind: 'score' | 'fastest' | 'answer_streak' | 'win_margin' | 'speed_points' | 'accuracy'; label: string; value: number; unit: 'points' | 'ms' | 'answers' | 'share'; matchId: string; at: number; mode: Mode }
/** GET /api/v1/me/stats?vs=human|bot|all&trend=day|week. Everything is counted by the server from finished matches. */
export type PlayerStats = {
  playerId: string; vs: Versus | 'all'
  matches: MatchTotals; answers: AnswerTotals
  difficulty: Record<Tier, Slice>; genres: Record<string, Slice>; modes: Partial<Record<Mode, ModeSlice>>
  trend: { step: 'day' | 'week'; points: TrendPoint[] }
  records: PersonalRecord[]
  /** Lifetime counters from before matches were split into human and bot. They never go down. */
  lifetime: { matches: number; wins: number; botWins: number; losses: number; draws: number; answered: number; correct: number }
  /** First match with full detail, or null. */
  since: number | null
}
export type MatchSummary = {
  matchId: string; finishedAt: number; mode: Mode; difficulty: Tier | 'mixed' | null; result: Result; vs: Versus
  score: number; rival: { id: string | null; name: string; score: number; bot: boolean } | null
  answered: number; correct: number; averageMs: number | null; fastestMs: number | null; speedPoints: number | null; bestStreak: number | null
  /** False once the full breakdown has been cleared: only the last 200 matches keep one. */
  detail: boolean
}
/** GET /api/v1/me/matches?limit&cursor&vs&mode&rival */
export type MatchPage = { matches: MatchSummary[]; /** Pass back as `cursor`. Null on the last page. */ next: string | null }
/** GET /api/v1/matches/{id}/breakdown. Participants only. */
export type MatchBreakdown = {
  match: MatchSummary
  difficulty: Partial<Record<Tier, Slice>>; genres: Record<string, Slice>
  iq: { before: number | null; after: number; counted: number } | null
  rewards: Rewards | null; review: MatchReview | null
}

// ---- Anime IQ ----
/** GET /api/v1/me/iq. docs/ANIME-IQ.md explains the formula. Never used for matchmaking. */
export type AnimeIq = {
  /** Null until one answer counts. */
  value: number | null
  /** The range the real value is probably in (95%). */
  low: number | null; high: number | null
  provisional: boolean
  /** What is still missing, ready to show. Empty when no longer provisional. */
  needs: { text: string; have: number; goal: number }[]
  counted: number
  /** Answers that did not count, by reason. */
  ignored: Partial<Record<'repeat' | 'title_known' | 'connection' | 'revenge' | 'too_easy' | 'too_fast' | 'idle', number>>
  history: { matchId: string; at: number; value: number; low: number; high: number }[]
  version: number
}

// ---- people ----
export type PresenceStatus = 'online' | 'in_match' | 'offline'
export type Relation = 'self' | 'friend' | 'incoming' | 'outgoing' | 'blocked' | 'none'
export type PlayerCard = { id: string; username: string | null; name: string; avatarId: string; level: number; equipped: Equipped; relation: Relation }
export type Friend = PlayerCard & { status: PresenceStatus; since: number; /** Last seen, when offline and shared. */ seenAt: number | null }
/** GET /api/v1/friends, and the answer to every friend change. */
export type FriendList = {
  friends: Friend[]; incoming: (PlayerCard & { at: number })[]; outgoing: (PlayerCard & { at: number })[]; blocked: PlayerCard[]
}
/** GET /api/v1/players/search?q= */
export type PlayerSearch = { players: PlayerCard[] }
/** GET /api/v1/me/opponents */
export type RecentOpponents = { opponents: (PlayerCard & { matches: number; lastAt: number; lastMatchId: string; status: PresenceStatus | null })[] }
/** GET /api/v1/players/{id} */
export type PublicProfile = PlayerCard & {
  createdAt: number; status: PresenceStatus | null
  /** Null when this player keeps it from you. */
  details: null | {
    human: MatchTotals; accuracy: number | null; averageMs: number | null; bestStreak: number
    genres: { genre: string; accuracy: number; answered: number }[]
    iq: Pick<AnimeIq, 'value' | 'low' | 'high' | 'provisional'>
    achievements: { id: string; name: string; earnedAt: number }[]
  }
  /** Your own record against them. */
  rivalry: RivalrySummary | null
}

// ---- rivalries ----
export type RivalrySummary = {
  rival: PlayerCard | { id: string; username: null; name: string; gone: true }
  encounters: number; wins: number; losses: number; draws: number
  score: { mine: number; theirs: number; combined: number }
  /** Who won the latest matches in a row. Null after a draw. */
  streak: { holder: 'me' | 'rival'; count: number } | null
  lastAt: number; lastMatchId: string
}
/** GET /api/v1/me/rivalries?limit&cursor */
export type RivalryPage = { rivalries: RivalrySummary[]; next: string | null }
/** GET /api/v1/me/rivalries/{playerId}. Earlier meetings: GET /api/v1/me/matches?rival={playerId} */
export type Rivalry = RivalrySummary & {
  biggestWin: { holder: 'me' | 'rival'; margin: number; matchId: string; at: number } | null
  closest: { margin: number; matchId: string; at: number } | null
  longestStreak: { mine: number; theirs: number }
  /** Best genres in matches between these two, at least five answers each. */
  genres: { mine: { genre: string; accuracy: number; answered: number }[]; theirs: { genre: string; accuracy: number; answered: number }[] }
  recent: MatchSummary[]
  canChallenge: boolean
}

// ---- invitations ----
/** POST /api/v1/invites {playerId, rules, source?}; POST /api/v1/invites/{id}/accept|decline|cancel; GET /api/v1/invites */
export type Invite = { id: string; from: PlayerCard; to: PlayerCard; rules: Rules; source: 'friend' | 'rivalry' | 'rematch'; createdAt: number; expiresAt: number }
export type Invites = { incoming: Invite[]; outgoing: Invite[] }

// ---- live events ----
/** GET /api/v1/social/events (text/event-stream). Each message is one of these as JSON. Reconnects by itself; reload lists after `hello`. */
export type SocialEvent =
  | { type: 'hello'; playerId: string; serverAt: number }
  | { type: 'presence'; playerId: string; status: PresenceStatus }
  | { type: 'friends_changed'; reason: 'request' | 'accepted' | 'removed' }
  | { type: 'invite'; invite: Invite }
  | { type: 'invite_closed'; inviteId: string; reason: 'declined' | 'cancelled' | 'expired' | 'unavailable' }
  /** Both sides get this. Connect the match socket, send `join` with the code, then `ready`. The seat is held for 30 seconds. */
  | { type: 'matched'; inviteId: string; code: string }
  /** This device was signed out elsewhere. */
  | { type: 'signed_out' }

// ---- ranked, prepared but not active ----
/** GET /api/v1/ranked */
export type RankedStatus = { active: false; reason: string; placementMatches: number; season: null }
export type RankTier = 'unranked' | 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond' | 'master'
export type Season = { id: string; name: string; startsAt: number; endsAt: number; state: 'planned' | 'live' | 'finished' }
export type Rating = { playerId: string; seasonId: string; rating: number; deviation: number; volatility: number; placed: number; tier: RankTier; peak: number; wins: number; losses: number; draws: number }
export type RankChange = { matchId: string; at: number; before: number; after: number; deviation: number }
export type Leaderboard = { seasonId: string; entries: (PlayerCard & { place: number; rating: number; tier: RankTier })[]; next: string | null }
/** The seam ranked play will plug into. Nothing calls it yet. */
export interface RankedService {
  status(): RankedStatus
  rating(playerId: string, seasonId: string): Rating | null
  settle(review: MatchReview, seasonId: string): RankChange[]
  leaderboard(seasonId: string, cursor?: string): Leaderboard
}
export type { Level }
