// Runtime validators for the v1 wire format. Keep in step with aniq-contract-v1.ts.
import type { SearchCatalogue, SearchKind } from './aniq-contract-v1.ts'
import { evidenceCategories } from './aniq-mind-v1.ts'
import type { ClientMessage, Mode, Rules, ServerMessage } from './types.ts'

export const modes: readonly Mode[] = ['rush', 'show', 'mixed', 'focus', 'dna', 'connect',
  'memory', 'survival', 'speedrun', 'tower', 'revenge', 'mastery', 'daily', 'adaptive', 'mindgames']
export const searchKinds: readonly SearchKind[] = ['anime', 'character', 'place', 'object']
export const limits = { minCount: 1, maxCount: 30, minCapacity: 2, maxCapacity: 8, maxMessageBytes: 16_384 } as const

type Check = (v: unknown) => boolean
const str = (max = 200, min = 1): Check => v => typeof v === 'string' && v.length >= min && v.length <= max
const num: Check = v => typeof v === 'number' && Number.isFinite(v)
const int = (lo: number, hi: number): Check => v => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi
const bool: Check = v => typeof v === 'boolean'
const oneOf = (...xs: readonly unknown[]): Check => v => xs.includes(v)
const arr = (c: Check, max = 100_000): Check => v => Array.isArray(v) && v.length <= max && v.every(c)
const opt = (c: Check): Check => v => v === undefined || c(v)
const nil = (c: Check): Check => v => v === null || c(v)
const or = (...cs: Check[]): Check => v => cs.some(c => c(v))
/** Unknown extra fields are tolerated so later additive fields do not break older peers. */
const obj = (shape: Record<string, Check>): Check => v =>
  typeof v === 'object' && v !== null && !Array.isArray(v) &&
  Object.entries(shape).every(([k, c]) => c((v as Record<string, unknown>)[k]))

const id = str(128)
const tier = oneOf('easy', 'medium', 'hard')
const count = int(0, Number.MAX_SAFE_INTEGER)
const rulesShape = {
  mode: oneOf(...modes), difficulty: or(tier, oneOf('mixed')),
  count: int(limits.minCount, limits.maxCount), capacity: int(limits.minCapacity, limits.maxCapacity),
  genres: arr(str(40), 40), categories: arr(str(40), 40), seriesId: opt(id), hints: bool, boss: bool
}
const rules = obj(rulesShape)
const target = { matchId: id, instanceId: id }

const commands: Record<ClientMessage['type'], Check> = {
  create: obj({ rules }),
  join: obj({ code: str(16) }),
  resume: obj({ code: str(16), lastRevision: int(-1, Number.MAX_SAFE_INTEGER) }),
  sync: obj({ sentAt: num }),
  configure: obj({ rules }),
  ready: obj({ ready: bool, revision: count }),
  start: obj({ revision: count }),
  prepared: obj({ ...target, hashes: arr(str(128), 32) }),
  fault: obj({ ...target, reason: oneOf('decode', 'load', 'presentation') }),
  guess: obj({ ...target, selectedId: id, links: opt(arr(id, 3)) }),
  pass: obj(target),
  investigate: obj({ ...target, slot: int(1, 6), private: bool }),
  wager: obj({ matchId: id, amount: or(int(0, 100), oneOf('skip')) }),
  rematch: obj({ matchId: id }),
  leave: obj({})
}

const player = obj({
  id, name: str(60), avatarId: str(60), ready: bool, connected: bool, locked: bool,
  score: num, lives: opt(count), eliminated: bool
})
const asset = obj({ id, url: str(500), width: count, height: count, hash: id })
const stage = obj({
  atMs: count, assetIds: arr(id, 16),
  effect: oneOf('still', 'zoom', 'tiles', 'pixel', 'spotlight', 'silhouette', 'flash', 'blur'),
  crop: opt(v => arr(num, 4)(v) && (v as number[]).length === 4), tiles: opt(arr(int(0, 15), 16)),
  visibleMs: opt(count), maskId: opt(id), pixelWidth: opt(count), blurFraction: opt(num), baseFactor: num
})
const question = obj({
  instanceId: id, number: count, boss: bool, prompt: str(300), category: str(40), tier,
  base: count, speedCap: count, durationMs: count,
  input: or(
    obj({ kind: oneOf('search'), target: oneOf(...searchKinds), catalogueVersion: id }),
    obj({ kind: oneOf('choice'), options: arr(obj({ id, label: str(200) }), 12) })),
  assets: arr(asset, 32), stages: arr(stage, 8)
})
const outcome = obj({
  playerId: id, result: oneOf('correct', 'miss', 'pass', 'timeout', 'skip', 'forfeit'),
  elapsedMs: nil(num), stage: nil(count), baseAward: num, speedAward: num, stakeDelta: num, delta: num, total: num
})
const reveal = obj({
  instanceId: id, answer: str(300), links: opt(arr(id, 3)), explanation: str(2000, 0),
  credits: arr(obj({ assetId: id, source: str(1000, 0), credit: str(1000, 0) }), 32), outcomes: arr(outcome, 8)
})
const sealed = obj({ id, url: str(500), bytes: count })
const opened = obj({ id, url: str(500), width: count, height: count, key: str(64) })
const evidence = oneOf(...evidenceCategories)
const mindAward = obj({ elapsedMs: num, share: num, base: num, spent: num, refund: num, finder: num, speed: num, total: num })
const mind = obj({
  instanceId: id, kind: oneOf('standard', 'black_case', 'sudden_death'), opening: obj({ category: evidence, sealed, picture: opt(opened) }),
  clues: arr(obj({ slot: int(1, 6), category: evidence, decisive: bool, cost: count, state: oneOf('locked', 'opening', 'public', 'private'), sealed, picture: opt(opened), atMs: opt(num), by: opt(oneOf('auto', 'purchase')), buyers: opt(arr(id, 2)) }), 6),
  decay: arr(obj({ atMs: count, share: num }), 8),
  you: obj({ spent: count, privateLeft: count, privateTotal: count, wrongs: count, guessAt: num, buyAt: num, award: nil(mindAward) }),
  rival: nil(obj({ spent: count, privateUsed: count, privateLeft: count, locked: bool })),
  events: arr(obj({ type: oneOf('auto', 'purchase', 'private', 'locked_in'), atMs: num }), 40), next: arr(sealed, 7)
})
const room = obj({
  code: str(16), hostId: id, rules, eligible: count, players: arr(player, 8),
  phase: oneOf('lobby', 'preparing', 'scheduled', 'active', 'reveal', 'wager', 'results', 'cancelled'),
  revision: count, matchId: nil(id), question: nil(question), startAt: nil(num), endAt: nil(num),
  roundRemainingAtStartMs: opt(num), wagerDeadline: opt(num), reveal: nil(reveal),
  winnerIds: arr(id, 8), reason: opt(str(200)), mind: opt(mind)
})
const serverMessages: Record<ServerMessage['type'], Check> = {
  snapshot: obj({ serverAt: num, selfId: id, room }),
  synced: obj({ serverAt: num, requestId: id, sentAt: num, receivedAt: num }),
  ack: obj({ serverAt: num, requestId: id, status: oneOf('ok', 'retry', 'locked') }),
  error: obj({ serverAt: num, requestId: opt(id), code: str(80), message: str(1000, 0), retryable: bool })
}
const catalogue = obj({
  version: id, kind: oneOf(...searchKinds),
  entries: arr(obj({ id, label: str(200), aliases: arr(str(200), 100), detail: opt(str(200)) }))
})

export const isRules = (v: unknown): v is Rules => rules(v)
export const isClientMessage = (v: unknown): v is ClientMessage => {
  if (!obj({ type: str(20), requestId: id })(v)) return false
  const type = (v as { type: string }).type
  return Object.hasOwn(commands, type) && commands[type as ClientMessage['type']](v)
}
export const isServerMessage = (v: unknown): v is ServerMessage => {
  const type = (v as { type?: string } | null)?.type
  return typeof type === 'string' && Object.hasOwn(serverMessages, type) && serverMessages[type as ServerMessage['type']](v)
}
export const isSearchCatalogue = (v: unknown): v is SearchCatalogue => catalogue(v)

/** Best-effort requestId extraction, so errors for malformed messages can still be correlated. */
export const requestIdOf = (v: unknown): string | undefined => {
  const r = (v as { requestId?: unknown } | null)?.requestId
  return id(r) ? r as string : undefined
}
