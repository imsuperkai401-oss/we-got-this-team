// AniQ v1. JSON over native WebSocket. Epoch times and durations in ms.
export const protocol = 'aniq.v1' as const
export type Tier = 'easy' | 'medium' | 'hard'
export type Mode = 'rush' | 'show' | 'mixed' | 'focus' | 'dna' | 'connect' |
  'memory' | 'survival' | 'speedrun' | 'tower' | 'revenge' | 'mastery' | 'daily' | 'adaptive'
export type Rules = {
  mode: Mode
  difficulty: Tier | 'mixed'
  count: number
  capacity: number
  genres: string[]
  categories: string[]
  seriesId?: string
  hints: boolean
  boss: boolean
}
export type Player = {
  id: string
  name: string
  avatarId: string
  ready: boolean
  connected: boolean
  locked: boolean
  score: number // public settled total only
  lives?: number
  eliminated: boolean
}
export type Asset = { id: string; url: string; width: number; height: number; hash: string }
export type Stage = {
  atMs: number // relative to shared start
  assetIds: string[]
  effect: 'still' | 'zoom' | 'tiles' | 'pixel' | 'spotlight' | 'silhouette' | 'flash' | 'blur'
  crop?: [number,number,number,number] // normalized x,y,width,height
  tiles?: number[] // visible cells, row-major 0..15
  visibleMs?: number
  maskId?: string
  pixelWidth?: number
  blurFraction?: number
  baseFactor: number
}
export type SearchKind = 'anime' | 'character' | 'place' | 'object'
export type SearchEntry = { id:string; label:string; aliases:string[]; detail?:string }
export type SearchCatalogue = {
  version:string
  kind:SearchKind
  entries:SearchEntry[]
}
export type Question = {
  instanceId: string
  number: number
  boss: boolean
  prompt: string
  category: string
  tier: Tier
  base: number
  speedCap: number
  durationMs: number
  input: { kind:'search'; target:SearchKind; catalogueVersion:string } | { kind: 'choice'; options: {id:string; label:string}[] }
  assets: Asset[]
  stages: Stage[]
}
export type Outcome = {
  playerId: string
  result: 'correct' | 'miss' | 'pass' | 'timeout' | 'skip' | 'forfeit'
  elapsedMs: number | null
  stage: number | null
  baseAward: number
  speedAward: number
  stakeDelta: number
  delta: number
  total: number
}
export type Reveal = {
  instanceId: string
  answer: string
  explanation: string
  credits: {assetId:string; source:string; credit:string}[]
  outcomes: Outcome[]
}
export type Room = {
  code: string
  hostId: string
  rules: Rules
  eligible: number
  players: Player[]
  phase: 'lobby' | 'preparing' | 'scheduled' | 'active' | 'reveal' | 'wager' | 'results' | 'cancelled'
  revision: number
  matchId: string | null
  question: Question | null
  startAt: number | null
  endAt: number | null
  roundRemainingAtStartMs?: number
  wagerDeadline?: number
  reveal: Reveal | null
  winnerIds: string[]
  reason?: string
}
type Target = {matchId:string; instanceId:string}
export type Command =
  | {type:'create'; rules:Rules}
  | {type:'join'; code:string}
  | {type:'resume'; code:string; lastRevision:number}
  | {type:'sync'; sentAt:number}
  | {type:'configure'; rules:Rules}
  | {type:'ready'; ready:boolean; revision:number}
  | {type:'start'; revision:number}
  | ({type:'prepared'; hashes:string[]} & Target)
  | ({type:'fault'; reason:'decode'|'load'|'presentation'} & Target)
  | ({type:'guess'; selectedId:string} & Target)
  | ({type:'pass'} & Target)
  | {type:'wager'; matchId:string; amount:number | 'skip'}
  | {type:'rematch'; matchId:string}
  | {type:'leave'}
export type ClientMessage = Command & {requestId:string}
export type ServerMessage = {serverAt:number} & (
  | {type:'snapshot'; selfId:string; room:Room}
  | {type:'synced'; requestId:string; sentAt:number; receivedAt:number}
  | {type:'ack'; requestId:string; status:'ok'|'retry'|'locked'}
  | {type:'error'; requestId?:string; code:string; message:string; retryable:boolean}
)
export const duel: Rules = {
  mode:'rush', difficulty:'mixed', count:8, capacity:2,
  genres:[], categories:[], hints:true, boss:false
}
