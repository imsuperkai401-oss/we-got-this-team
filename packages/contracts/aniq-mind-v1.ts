// Mind Games: the two-player investigation mode. Additive to aniq-contract-v1.ts, carried in `room.mind`.
// Every player receives their own copy, so a field here never describes something the other player must not know.

/** What a clue is about. Shown on locked clues, so choosing what to buy is a real decision. */
export const evidenceCategories = ['environment', 'location', 'object', 'equipment', 'symbol', 'supporting-character', 'main-character', 'clothing', 'creature', 'food', 'technology', 'decisive'] as const
export type EvidenceCategory = typeof evidenceCategories[number]

/** An encrypted picture that may be fetched before it may be seen. See docs/MIND-GAMES-HANDOFF.md, "Pictures". */
export type Sealed = { id: string; url: string; bytes: number }
/** Everything needed to show a picture. `key` opens the sealed copy; `url` is the plain picture, refused until it is open to you. */
export type Opened = { id: string; url: string; width: number; height: number; key: string }

export type EvidenceClue = {
  /** 1 to 5, or 1 to 6 for the Black Case. Higher slots are stronger and cost more. */
  slot: number
  category: EvidenceCategory
  /** The last slot. It can never be bought privately. */
  decisive: boolean
  /** Points off your own reward if you buy it. */
  cost: number
  /** `opening`: you bought it, and it is shown to both players a moment later. `private`: only you can see it. */
  state: 'locked' | 'opening' | 'public' | 'private'
  sealed: Sealed
  /** Present once you may see it. */
  picture?: Opened
  /** Since the start of the question, when it became visible to you. */
  atMs?: number
  /** Why it is public. Never says that someone had it privately. */
  by?: 'auto' | 'purchase'
  /** Who bought it publicly. Two when both pressed at the same moment and split the price. */
  buyers?: string[]
}
/** What both players may know, in order. */
export type EvidenceEvent =
  | { type: 'auto'; atMs: number; slot: number }
  | { type: 'purchase'; atMs: number; slot: number; playerIds: string[] }
  | { type: 'private'; atMs: number; playerId: string }
  | { type: 'locked_in'; atMs: number; playerId: string }

export type MindView = {
  instanceId: string
  kind: 'standard' | 'black_case' | 'sudden_death'
  /** `picture` arrives once both players are ready, a moment before the clock starts. */
  opening: { category: EvidenceCategory; sealed: Sealed; picture?: Opened }
  clues: EvidenceClue[]
  /** Share of the base still available from each moment on, and whether a clue opens then. */
  decay: { atMs: number; share: number }[]
  you: {
    /** Points already spent this question. */
    spent: number
    /** Private Investigations left for the rest of the match, and at the start of it. */
    privateLeft: number; privateTotal: number
    /** Wrong guesses this question, and the server time from which the next one is accepted. */
    wrongs: number; guessAt: number
    /** Server time from which you may buy another clue. */
    buyAt: number
    /** Your reward once you are right. It will not change. */
    award: MindAward | null
  }
  rival: { /** Spent on public clues only. */ spent: number; privateUsed: number; privateLeft: number; locked: boolean } | null
  events: EvidenceEvent[]
  /** Pictures of the next question, sealed, for loading early. */
  next: Sealed[]
}
export type MindAward = {
  elapsedMs: number
  /** Share of the base available at that moment. */
  share: number
  base: number; /** Clue costs that still counted against you. `base` has them taken off already. */ spent: number
  /** Clue costs given back for being right first, and the bonus for having opened a clue and being right first. */
  refund: number; finder: number
  speed: number; total: number
}
/** Commands added to `Command`. */
export type Investigate = { type: 'investigate'; slot: number; private: boolean; matchId: string; instanceId: string }

export type MindPicture = { slot: number; category: EvidenceCategory; asset: { id: string; url: string; width: number; height: number; hash: string }; about: string }
/** One player's round, public once the question is over. */
export type MindRoundPlayer = {
  playerId: string
  purchases: { slot: number; cost: number; private: boolean; atMs: number }[]
  spent: number
  /** Clues this player could see when they answered, or at the end. The opening does not count. */
  cluesSeen: number
  wrongs: number
  award: MindAward | null
  /** Part of the original base that was kept, 0 to 1. Null without a correct answer. */
  retained: number | null
  /** Right, with a clue on screen that only the opponent had paid for. */
  assisted: boolean
}
/** Added to `room.reveal` and to each question of a match review as `mind`. Slot 0 is the opening. */
export type MindReveal = { kind: MindView['kind']; pictures: MindPicture[]; events: EvidenceEvent[]; players: MindRoundPlayer[] }

export type MindTotals = {
  matches: number; wins: number; rounds: number; correct: number
  /** All clues bought, public and private, and the points they cost in rounds that were solved. */
  cluesPurchased: number; pointsSpent: number
  /** Average share of the base kept over solved rounds, 0 to 1. */
  pointsRetained: number | null
  correctWithoutPurchases: number
  privateUsed: number; /** Solved after a Private Investigation in the same round. */ privateSolved: number
  opponentAssisted: number
  blackCases: number; blackCasesSolved: number
  fastest: { ms: number; matchId: string } | null
  /** Most points for the smallest outlay: the best share of the maximum reward. */
  mostEfficient: { share: number; matchId: string; number: number } | null
}
/** GET /api/v1/me/mind-games */
export type MindStats = { playerId: string; people: MindTotals; bots: MindTotals }
