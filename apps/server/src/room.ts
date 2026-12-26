// One room: lobby, match flow and settlement. Single-threaded and driven only by commands and the injected clock.
import { randomUUID } from 'node:crypto'
import { mindBase, mindRules } from '../../../packages/rules/mind.ts'
import type { Command, Outcome, Question, Reveal, Room as RoomState, Rules, ServerMessage, Tier } from '../../../packages/contracts/index.ts'
import type { MatchReview, MindAward, MindReveal, Receipt, RoomReason } from '../../../packages/contracts/index.ts'
import { award, maxStake, tierPoints } from '../../../packages/rules/index.ts'
import type { Clock } from './clock.ts'
import type { Timing } from './config.ts'
import type { Bundle, LiveQuestion } from './content.ts'
import { cardAssets, dailySeed, eligible, footprint, knownCategory, planDeck, seeded, shuffle, towerTiers } from './deck.ts'
import type { Card } from './deck.ts'
import { bossesOf } from './mind-content.ts'
import { MindRound } from './mind.ts'
import type { Exhibit } from './mind.ts'
import { decided, leaders, livesModes } from './standings.ts'
import { Vault } from './vault.ts'

export class CommandError extends Error {
  code: string; retryable: boolean; refresh: boolean
  constructor(code: string, message: string, retryable = false, refresh = false) {
    super(message); this.code = code; this.retryable = retryable; this.refresh = refresh
  }
}
export type Guest = { id: string; name: string; avatarId: string }
type Lock = { result: Exclude<Outcome['result'], 'timeout'>; elapsed: number | null }
type Kind = 'regular' | 'boss' | 'sudden'
export type Settled = {
  matchId: string; instanceId: string; rules: Rules; question: LiveQuestion; asked: Question; reveal: Reveal
  frames: string[]; kind: Kind
  /** Different wrong answers tried, per player. */
  wrongs: Map<string, number>
  /** Players whose result says nothing about the question: offline at the end, or their pictures failed. */
  unreliable: Set<string>
  mind?: MindReveal
  /** Sudden Death in Mind Games: who was right first, both when it was too close to call. */
  firsts?: string[]
}
export type RoomHooks = {
  clock: Clock
  timing: Timing
  /** Holds the sealed evidence pictures. A room makes its own when none is given. */
  vault?: Vault
  content(): Bundle
  intact(hash: string): boolean
  send(playerId: string, message: ServerMessage): void
  rtt(playerId: string): number
  /** One-way network delay credited to this player's answers, in ms. Measured by the server and capped. */
  lag(playerId: string): number
  excluded(playerId: string): Iterable<string>
  recentFrames(playerId: string): Iterable<string>
  misses(playerId: string): { target: string; subjectId: string; frames: string[] }[]
  towerCheckpoint(playerId: string): number
  adaptiveShift(playerIds: string[]): 'up' | 'down' | 'hold'
  settled(s: Settled): void
  finished(review: MatchReview, frames: string[]): void
  /** The player no longer belongs to this room. */
  released(playerId: string): void
}
type Seat = Guest & {
  ready: boolean; connected: boolean; gone: boolean
  offlineAt: number; graceUntil: number | null; graceUsed: number
}
type Contender = {
  id: string; name: string; score: number; correct: number; unaided: number; lives: number; outAt: number
  forfeited: boolean; deficit: number; wager: number | 'skip' | null
}
type Live = {
  card: Card; kind: Kind; question: Question; hashes: Set<string>; publicIds: Map<string, string>
  players: Set<string>; prepared: Set<string>; locks: Map<string, Lock>
  wrongs: Map<string, Set<string>>
  faults: Map<string, number>; liveFaults: Set<string>; prepareBy: number; timeouts: number
  mind: MindRound | null
}
type Match = {
  id: string; bundle: Bundle; rules: Rules; deck: Card[]; reserves: Card[]; boss: Card | null; bossReserves: Card[]
  index: number; number: number; players: Map<string, Contender>; live: Live | null
  speedLeft: number | null; sudden: { ids: string[]; asked: number } | null; bossDone: boolean; swaps: number
  /** Private Investigations left, and the sealed pictures of each planned question. */
  privates: Map<string, number>; exhibits: Map<string, Exhibit[]>
  log: Settled[]; frames: string[]; retired: Set<string>; daily?: { date: string; version: string }
}
/** Replacements in a row before a match is called off. A settled question starts the count again. */
const maxSwaps = 4
/** Times one question may run out of loading time before the match is called off. */
const maxTimeouts = 3
const code = (r: RoomReason) => r

export class Room {
  readonly code: string
  readonly autoStart: boolean
  rules: Rules
  phase: RoomState['phase'] = 'lobby'
  revision = 0
  private hostId = ''
  private readonly seats = new Map<string, Seat>()
  private match: Match | null = null
  private winnerIds: string[] = []
  private startAt: number | null = null
  private endAt: number | null = null
  private wagerDeadline: number | null = null
  private revealUntil = 0
  private reveal: Reveal | null = null
  private reason: string | undefined
  /** Last revision at which rules or roster changed. Ready/start built on anything older is stale. */
  private gate = 0
  private pool = 0
  private rounds: string[][] = []
  private dirty = false
  private closed = false
  private cancelTimer: (() => void) | null = null
  private readonly h: RoomHooks
  private readonly vault: Vault

  constructor(roomCode: string, rules: Rules, hooks: RoomHooks, autoStart = false) {
    this.code = roomCode; this.rules = rules; this.h = hooks; this.autoStart = autoStart; this.vault = hooks.vault ?? new Vault()
  }

  // ---------- roster ----------
  get size() { return this.present().length }
  get live() { return !['lobby', 'results', 'cancelled'].includes(this.phase) }
  has(id: string) { const s = this.seats.get(id); return !!s && !s.gone }
  private present() { return [...this.seats.values()].filter(s => !s.gone) }

  join(guest: Guest) {
    const seat = this.seats.get(guest.id)
    if (seat && !seat.gone) return this.resume(guest)
    if (this.live) throw new CommandError('match_in_progress', 'This match has already started')
    if (this.size >= this.rules.capacity) throw new CommandError('room_full', 'This room is full')
    this.seats.delete(guest.id)
    this.seats.set(guest.id, { ...guest, ready: false, connected: true, gone: false, offlineAt: 0, graceUntil: null, graceUsed: 0 })
    if (!this.seats.has(this.hostId) || this.seats.get(this.hostId)!.gone) this.hostId = guest.id
    this.rosterChanged()
  }
  resume(guest: Guest) {
    const seat = this.seats.get(guest.id)
    if (!seat || seat.gone) throw new CommandError('not_member', 'You are not in this room')
    seat.name = guest.name; seat.avatarId = guest.avatarId
    if (!seat.connected) {
      seat.graceUsed += Math.max(0, this.h.clock.now() - seat.offlineAt)
      seat.connected = true; seat.graceUntil = null
      if (this.phase === 'preparing' && this.match?.live) this.match.live.prepareBy = this.h.clock.now() + this.h.timing.prepareMs
    } else if (this.phase === 'preparing') {
      this.match?.live?.prepared.delete(guest.id) // a second tab must decode again
    }
    this.dirty = true
    this.checkRoster()
  }
  disconnect(id: string) {
    const seat = this.seats.get(id)
    if (!seat || seat.gone || !seat.connected) return
    const now = this.h.clock.now()
    this.tick(now)
    seat.connected = false; seat.offlineAt = now
    if (this.phase === 'lobby') seat.ready = false
    const left = this.live ? this.h.timing.graceBudgetMs - seat.graceUsed : this.h.timing.graceMs
    seat.graceUntil = now + Math.max(0, Math.min(this.h.timing.graceMs, left))
    // A reloaded page has lost its decoded images, so readiness must be proven again.
    if (this.phase === 'preparing') this.match?.live?.prepared.delete(id)
    this.dirty = true
    this.settleClock()
  }
  leave(id: string) {
    const seat = this.seats.get(id)
    if (!seat || seat.gone) return
    seat.connected = false; seat.graceUntil = null
    if (this.live) {
      seat.gone = true
      this.forfeit(id)
    } else { this.seats.delete(id); this.rosterChanged() }
    this.moveHost()
    this.h.released(id)
    this.dirty = true
  }
  private moveHost() {
    const host = this.seats.get(this.hostId)
    if (host && !host.gone && (host.connected || host.graceUntil !== null)) return
    const next = this.present().find(s => s.connected) ?? this.present()[0]
    if (next && next.id !== this.hostId) { this.hostId = next.id; this.dirty = true }
  }
  private purge() {
    for (const s of [...this.seats.values()]) if (s.gone || (!s.connected && s.graceUntil === null)) {
      this.seats.delete(s.id)
      if (!s.gone) this.h.released(s.id)
    }
    this.moveHost()
  }
  private rosterChanged() {
    for (const s of this.seats.values()) s.ready = false
    this.gate = this.revision + 1
    this.dirty = true
    this.refreshPool()
  }
  private exclusions() { return new Set(this.present().flatMap(s => [...this.h.excluded(s.id)])) }
  /** Recounts the eligible pool. Only the total is public; whose filter applied is not. */
  refreshPool() {
    if (this.live) return
    const bundle = this.h.content()
    this.pool = eligible(bundle, this.rules, this.exclusions()).length
    this.dirty = true
    if (this.phase !== 'lobby') return
    this.reason = undefined
    if (this.rules.mode === 'adaptive') this.reason = code(`adaptive_${this.h.adaptiveShift(this.present().map(s => s.id))}`)
    if (this.rules.mode === 'tower') this.reason = code(`tower_from_${this.towerFloor()}`)
    if (this.pool < this.rules.count - (this.rules.mode === 'mindgames' ? 1 : 0)) this.reason = code('pool_short')
    if (this.rules.mode === 'mindgames') { if (!bossesOf(bundle, this.rules, this.exclusions()).length) this.reason = code('boss_unavailable') } else if (this.rules.boss && !eligible(bundle, { ...this.rules, difficulty: 'mixed' }, this.exclusions()).some(q => q.boss)) this.reason = code('boss_unavailable')
    if (!this.pool) this.reason = code('pool_empty')
  }
  private towerFloor() { return Math.min(...this.present().map(s => this.h.towerCheckpoint(s.id)), Infinity) || 1 }

  // ---------- commands ----------
  /** Returns the private ack status. Throws CommandError. Call flush() after sending the ack. */
  handle(id: string, c: Command, now: number): 'ok' | 'retry' | 'locked' {
    this.tick(now)
    const seat = this.seats.get(id)
    if (!seat || seat.gone) throw new CommandError('not_member', 'You are not in this room')
    const status = this.run(seat, c, now)
    this.tick(now)
    return status
  }
  private run(seat: Seat, c: Command, now: number): 'ok' | 'retry' | 'locked' {
    switch (c.type) {
      case 'configure': {
        if (seat.id !== this.hostId) throw new CommandError('not_host', 'Only the host can change the rules')
        if (this.live) throw new CommandError('wrong_phase', 'Rules are locked during a match')
        checkRules(c.rules, this.h.content())
        if (c.rules.capacity < this.size) throw new CommandError('bad_rules', 'More players are here than that capacity allows')
        this.rules = c.rules
        this.toLobby()
        return 'ok'
      }
      case 'ready':
        if (this.phase !== 'lobby') throw new CommandError('wrong_phase', 'The room is not in the lobby', false, true)
        this.fresh(c.revision)
        seat.ready = c.ready
        this.dirty = true
        if (this.autoStart && this.size === this.rules.capacity && this.present().every(s => s.ready && s.connected)) this.beginOrExplain(now)
        return 'ok'
      case 'start':
        if (seat.id !== this.hostId) throw new CommandError('not_host', 'Only the host can start')
        if (this.phase !== 'lobby') throw new CommandError('wrong_phase', 'The room is not in the lobby', false, true)
        this.fresh(c.revision)
        if (this.size < 2) throw new CommandError('need_players', 'At least two players are needed')
        if (!this.present().every(s => s.ready && s.connected)) throw new CommandError('not_ready', 'Everyone must be ready', true, true)
        this.begin(now)
        return 'ok'
      case 'rematch': {
        if (this.live || !this.match || c.matchId !== this.match.id) throw new CommandError('stale_match', 'That match is not waiting for a rematch', false, true)
        if (this.phase === 'lobby') throw new CommandError('wrong_phase', 'The room is in the lobby', false, true)
        seat.ready = true
        this.dirty = true
        const waiting = this.present().filter(s => s.connected || s.graceUntil !== null)
        if (waiting.length >= 2 && waiting.every(s => s.ready && s.connected)) {
          this.beginOrExplain(now)
        }
        return 'ok'
      }
      case 'wager': {
        const p = this.match?.players.get(seat.id)
        if (!this.match || c.matchId !== this.match.id) throw new CommandError('stale_match', 'That match is over', false, true)
        if (this.phase !== 'wager') throw new CommandError('late', 'The decision window is closed', false, true)
        if (!p || p.forfeited) throw new CommandError('not_playing', 'You are not playing this question')
        if (p.wager !== null) return 'locked'
        if (c.amount !== 'skip' && c.amount > maxStake(p.score)) throw new CommandError('bad_wager', `The largest stake is ${maxStake(p.score)}`, true)
        p.wager = c.amount
        this.dirty = true
        return 'locked'
      }
      case 'prepared': case 'fault': case 'guess': case 'pass': case 'investigate': return this.answer(seat.id, c, now)
      default: throw new CommandError('unsupported', 'Unsupported command')
    }
  }
  private fresh(revision: number) {
    if (revision < this.gate || revision > this.revision) throw new CommandError('stale_revision', 'The lobby changed. Check it again.', true, true)
  }
  private answer(id: string, c: Extract<Command, { instanceId: string }>, now: number): 'ok' | 'retry' | 'locked' {
    const m = this.match, live = m?.live
    if (!m || !live || c.matchId !== m.id || c.instanceId !== live.question.instanceId || !this.live) {
      throw new CommandError('stale_question', 'That question is no longer active', false, true)
    }
    if (!live.players.has(id)) throw new CommandError('not_playing', 'You are not playing this question')
    if (c.type === 'prepared') {
      if (this.phase !== 'preparing') return 'ok'
      const sent = new Set(c.hashes)
      if (sent.size !== live.hashes.size || [...live.hashes].some(h => !sent.has(h))) throw new CommandError('hash_mismatch', 'Every image of this question must be prepared', true)
      live.prepared.add(id)
      return 'ok'
    }
    if (c.type === 'fault') {
      if (this.phase === 'reveal') throw new CommandError('late', 'That question is finished')
      if (this.phase === 'active') {
        live.liveFaults.add(id)
        // Nobody can void a question alone: the file must really be broken, or most of the room must agree.
        const online = [...live.players].filter(p => this.seats.get(p)?.connected)
        if (live.card.question.presentations.flatMap(p => live.mind ? p.stages.flatMap(s => s.assetIds) : []).map(a => m.bundle.assets.get(a)!.hash).concat(live.mind ? [] : [...live.hashes]).some(h => !this.h.intact(h)) || (online.length > 1 && live.liveFaults.size > online.length / 2)) this.replace('question_voided', now)
        return 'ok'
      }
      const n = (live.faults.get(id) ?? 0) + 1
      live.faults.set(id, n)
      live.prepared.delete(id)
      if (n === 1) { if (this.phase === 'scheduled') this.unschedule(now); return 'retry' }
      this.replace('asset_replaced', now)
      return 'ok'
    }
    if (this.phase === 'preparing' || this.phase === 'scheduled') throw new CommandError('premature', 'The question has not started', false)
    if (this.phase !== 'active') throw new CommandError('late', 'Time is up', false, true)
    if (live.locks.has(id)) { if (c.type === 'investigate') throw new CommandError('already_solved', 'You have already answered this one'); return 'locked' }
    // Judged at the moment the player pressed, not when a slow connection delivered it.
    const elapsed = Math.max(0, now - this.startAt! - this.h.lag(id))
    if (elapsed >= live.question.durationMs) throw new CommandError('late', 'Time is up', false, true)
    const lock = (result: Lock['result']) => { live.locks.set(id, { result, elapsed }); this.dirty = true; return 'locked' as const }
    if (c.type === 'investigate') {
      if (!live.mind) throw new CommandError('unsupported', 'There is no evidence to buy here')
      const late = Math.max(0, ...[...live.players].filter(p => p !== id && this.seats.get(p)?.connected).map(p => this.h.lag(p)))
      const no = live.mind.buy(id, c.slot, c.private, now - this.startAt!, elapsed, late)
      if (no) throw new CommandError(no.code, no.message, no.retryable, !no.retryable)
      this.dirty = true
      return 'ok'
    }
    if (c.type === 'pass') return lock('pass')
    const q = live.card.question, input = live.question.input
    if (input.kind === 'choice') {
      if (!input.options.some(o => o.id === c.selectedId)) throw new CommandError('unknown_entry', 'That is not one of the choices')
      return lock(q.acceptedIds.includes(c.selectedId) ? 'correct' : 'miss')
    }
    if (!m.bundle.members[input.target]?.has(c.selectedId)) throw new CommandError('unknown_entry', 'That entry is not in this catalogue')
    const wait = live.mind?.pause(id, now - this.startAt!) ?? 0
    if (wait > 0) throw new CommandError('cooldown', `Wait ${Math.ceil(wait / 100) / 10} seconds before the next guess`, true)
    if (live.mind && q.acceptedIds.includes(c.selectedId)) live.mind.right(id, elapsed, now - this.startAt!)
    if (q.acceptedIds.includes(c.selectedId) && !live.card.links?.some((a, i) => live.publicIds.get(a) !== c.links?.[i])) return lock('correct')
    live.mind?.wrong(id, now - this.startAt!)
    const tried = live.wrongs.get(id) ?? new Set<string>()
    live.wrongs.set(id, tried)
    if (tried.size < 200) tried.add([c.selectedId, ...c.links ?? []].join())
    return 'retry'
  }

  /** What a locked correct answer is worth, for the private reply to the player who gave it. */
  receipt(id: string): Receipt | undefined {
    const live = this.match?.live, l = live?.locks.get(id)
    if (!live || l?.result !== 'correct') return
    const solved = live.mind?.award(id)
    if (solved) return { elapsedMs: solved.elapsedMs, points: { base: solved.base + solved.finder, speed: solved.speed, stake: 0, total: solved.total }, mind: solved }
    const a = award(live.question, l.elapsed!), wager = live.kind === 'boss' ? this.match!.players.get(id)!.wager : 0, stake = typeof wager === 'number' ? wager : 0
    return { elapsedMs: Math.round(l.elapsed!), points: { base: a.base, speed: a.speed, stake, total: a.total + stake } }
  }

  /** After a wrong guess in Mind Games: the server time from which the next one is accepted. */
  retryAt(id: string) { const live = this.match?.live, t = this.h.clock.now(); return live?.mind && live.players.has(id) ? { guessAt: Math.round(t + live.mind.pause(id, t - this.startAt!)) } : undefined }

  // ---------- match ----------
  private toLobby() {
    this.purge()
    this.phase = 'lobby'
    this.clearQuestion()
    this.winnerIds = []; this.match = null
    this.rosterChanged()
  }
  private clearQuestion() {
    if (this.match) this.match.live = null
    this.reveal = null; this.startAt = this.endAt = this.wagerDeadline = null
  }
  /** Used where nobody pressed Start: an impossible match returns the room to the lobby with the reason. */
  private beginOrExplain(now: number) {
    try { this.begin(now) } catch (e) { if (!(e instanceof CommandError)) throw e; const why = e.code; this.toLobby(); this.reason = why }
  }
  private begin(now: number) {
    const bundle = this.h.content(), rules = this.rules, excluded = this.exclusions()
    this.purge()
    const ids = this.present().map(s => s.id)
    const recent = new Set([...this.rounds.flat(), ...ids.flatMap(id => [...this.h.recentFrames(id)])])
    const id = randomUUID()
    let seed: string = id, tiers: (Tier | undefined)[] | undefined, daily: Match['daily'], required: LiveQuestion[] | undefined
    let count = rules.count, floor = 1
    if (rules.mode === 'tower') { floor = this.towerFloor(); count = 9; tiers = towerTiers }
    if (rules.mode === 'adaptive') tiers = adaptiveTiers(count, this.h.adaptiveShift(ids))
    if (rules.mode === 'revenge') required = this.revengeCards(bundle, rules, excluded, ids, recent)
    if (rules.mode === 'daily') {
      daily = { date: new Date(now).toISOString().slice(0, 10), version: bundle.version }
      seed = dailySeed(daily.date, daily.version)
    }
    const plan = planDeck({
      // Everyone's Daily is the same all day, so corrections learned meanwhile must not change it.
      bundle: daily ? bundle.baseline ?? bundle : bundle, rules, seed, count, excluded: daily ? new Set() : excluded, ...(daily ? {} : { recent }),
      ...(tiers ? { tiers } : {}), ...(required ? { required } : {})
    })
    const deck = plan.cards
    if (rules.mode === 'mindgames' && deck.length < 2) throw new CommandError('pool_empty', 'Not enough evidence for these filters')
    if (rules.mode === 'tower') {
      if (plan.boss) deck.push(plan.boss)
      if (deck.length < 10) throw new CommandError('pool_empty', 'Not enough fresh pictures for a full tower section')
    }
    if (!deck.length) throw new CommandError('pool_empty', 'No pictures match these filters')
    if (daily && [...deck, ...plan.reserves].some(c => c.question.spoilerScope.some(s => excluded.has(s)) || excluded.has(c.question.franchise))) {
      throw new CommandError('daily_blocked', 'Today\'s deck conflicts with a spoiler filter. Try a custom duel.')
    }
    this.match = {
      id, bundle, rules: { ...rules, count: deck.length }, deck, reserves: plan.reserves,
      boss: rules.boss && rules.mode !== 'tower' && rules.mode !== 'mindgames' ? plan.boss : null, bossReserves: plan.bossReserves,
      index: 0, number: floor, live: null, sudden: null, bossDone: false, swaps: 0, log: [], frames: [], retired: new Set(), exhibits: new Map(),
      privates: new Map(ids.map(id => [id, privatesFor(rules.count)])),
      speedLeft: rules.mode === 'speedrun' ? this.h.timing.speedrunMs : null,
      players: new Map(this.present().map(s => [s.id, {
        id: s.id, name: s.name, score: 0, correct: 0, unaided: 0, lives: 3, outAt: Infinity, forfeited: false, deficit: 0, wager: null
      }])),
      ...(daily ? { daily } : {})
    }
    for (const s of this.seats.values()) { s.ready = false; s.graceUsed = 0 }
    this.winnerIds = []; this.reason = undefined
    this.ask(deck[0]!, 'regular', now)
  }
  /** Equal numbers of earlier misses per player, each with a frame that player has not seen. */
  private revengeCards(bundle: Bundle, rules: Rules, excluded: Set<string>, ids: string[], recent: Set<string>): LiveQuestion[] {
    const pool = eligible(bundle, rules, excluded)
    const key = (q: { target: string; subjectId: string }) => `${q.target}:${q.subjectId}`
    const lists = ids.map(id => {
      const mine = new Map<string, LiveQuestion>()
      for (const miss of this.h.misses(id)) {
        const q = pool.find(q => key(q) === key(miss) && !footprint(bundle, q).some(f => miss.frames.includes(f) || recent.has(f)))
        if (q) mine.set(key(miss), q)
      }
      return mine
    })
    const each = Math.min(Math.max(1, Math.floor(rules.count / ids.length)), ...lists.map(l => l.size))
    if (each < 1) throw new CommandError('revenge_unavailable', 'Not enough earlier misses to balance this match. Try a regular rematch.')
    const chosen = new Map<string, LiveQuestion>()
    for (const l of lists) for (const [k, q] of [...l].slice(0, each)) if (!chosen.has(k)) chosen.set(k, q)
    return [...chosen.values()]
  }

  private playing() { return [...this.match!.players.values()].filter(p => !p.forfeited) }
  private ask(card: Card, kind: Kind, now: number, timeouts = 0) {
    const m = this.match!, q = card.question
    const full = card.links ? this.h.timing.connectMs : this.h.timing.questionMs
    const duration = m.speedLeft !== null && kind === 'regular' ? Math.min(full, Math.floor(m.speedLeft)) : full
    // Clues that could never appear inside a shortened window are not sent at all.
    const stages = card.presentation.stages.filter(s => s.atMs < duration)
    const publicIds = new Map([...new Set(stages.flatMap(s => s.assetIds))].map(a => [a, m.bundle.assets.get(a)!.hash.slice(0, 16)]))
    const factors = [1, 0.9, 0.75], instanceId = randomUUID()
    const options = q.options?.map(o => ({ ...o }))
    if (options) shuffle(options, seeded(instanceId))
    const question: Question = {
      instanceId, number: m.number, boss: kind === 'boss' || (m.rules.mode === 'tower' && m.index === 9),
      prompt: q.prompt ?? `Name the ${q.target}`, category: q.category, tier: q.tier, ...tierPoints[q.tier], durationMs: duration,
      input: options ? { kind: 'choice', options } : { kind: 'search', target: q.target, catalogueVersion: m.bundle.catalogues[q.target]!.version },
      assets: [...publicIds].map(([a, id]) => {
        const { hash, width, height } = m.bundle.assets.get(a)!
        return { id, url: `/assets/${hash}.webp`, width, height, hash }
      }),
      stages: stages.map((s, i) => ({ ...s, assetIds: s.assetIds.map(a => publicIds.get(a)!), baseFactor: factors[i] ?? 0.75 }))
    }
    const players = new Set(this.playing().filter(p =>
      kind === 'sudden' ? m.sudden!.ids.includes(p.id) : p.outAt === Infinity && !(kind === 'boss' && p.wager === 'skip')).map(p => p.id))
    let mind: MindRound | null = null
    if (q.exhibits) {
      const share = this.h.timing.mindMs / mindRules.durationMs, exhibits = this.exhibitsOf(card), id = exhibits[0]!.sealed.id, { width, height } = exhibits[0]!
      question.base = mindBase(q.tier, q.exhibits.boss); question.speedCap = Math.round(question.base * mindRules.speed)
      question.durationMs = Math.round((q.exhibits.boss ? mindRules.boss.durationMs : mindRules.durationMs) * share); question.boss = q.exhibits.boss
      // Only the opening has to be ready before the clock starts. It is named by its sealed copy, never by its file.
      question.assets = [{ id, url: exhibits[0]!.sealed.url, width, height, hash: id }]; question.stages = [{ atMs: 0, effect: 'still', assetIds: [id], baseFactor: 1 }]
      const total = privatesFor(this.rules.count)
      mind = new MindRound({ instanceId, kind: kind === 'sudden' ? 'sudden_death' : q.exhibits.boss ? 'black_case' : 'standard', base: question.base, durationMs: question.durationMs, exhibits, players: [...players].map(p => ({ id: p, left: m.privates.get(p) ?? 0, total })) })
    }
    m.live = {
      mind, card, kind, question, hashes: new Set(question.assets.map(a => a.hash)), publicIds, players, timeouts,
      prepared: new Set(), locks: new Map(), wrongs: new Map(), faults: new Map(), liveFaults: new Set(), prepareBy: now + this.h.timing.prepareMs
    }
    m.frames.push(...footprint(m.bundle, q))
    this.reveal = null; this.startAt = this.endAt = this.wagerDeadline = null
    this.phase = 'preparing'
    this.dirty = true
  }
  /** The pictures of one question, each with a sealed copy that this match's players may fetch early. */
  private exhibitsOf(card: Card): Exhibit[] {
    const m = this.match!, q = card.question, had = m.exhibits.get(q.id)
    if (had) return had
    const seats = new Set(m.players.keys())
    const list = q.exhibits!.evidence.map(e => { const a = m.bundle.assets.get(e.asset)!; return { ...e, hash: a.hash, width: a.width, height: a.height, ...this.vault.add(m.id, seats, a) } })
    m.exhibits.set(q.id, list)
    return list
  }
  private unschedule(now: number) {
    this.phase = 'preparing'; this.startAt = this.endAt = null
    this.match!.live!.prepareBy = now + this.h.timing.prepareMs
    this.dirty = true
  }
  /** Same reserve for everyone. Unsettled time, lives, stakes and streaks were never charged, so nothing needs refunding. */
  private replace(reason: RoomReason, now: number, timeouts = 0) {
    const m = this.match!, old = m.live!
    for (const f of footprint(m.bundle, old.card.question)) m.retired.add(f)
    this.reason = reason
    if (++m.swaps > maxSwaps) return this.finish(false, 'technical_fault')
    const bossy = old.kind === 'boss' || old.question.boss
    const pool = bossy ? m.bossReserves : m.reserves
    const i = Math.max(0, pool.findIndex(c => c.question.tier === old.card.question.tier))
    const card = pool.splice(i, 1)[0]
    if (card) return this.ask(card, old.kind, now, timeouts)
    m.live = null
    this.advance(now)
  }

  private settle(now: number) {
    const m = this.match!, live = m.live!, q = live.question
    const outcomes: Outcome[] = []
    const lossy = livesModes.includes(m.rules.mode) && live.kind === 'regular'
    for (const p of m.players.values()) {
      const base = { playerId: p.id, elapsedMs: null, stage: null, baseAward: 0, speedAward: 0, stakeDelta: 0, delta: 0 }
      if (!live.players.has(p.id)) {
        if (live.kind === 'boss' && p.wager === 'skip' && !p.forfeited) outcomes.push({ ...base, result: 'skip', total: p.score })
        continue
      }
      const l = live.locks.get(p.id), o: Outcome = { ...base, result: l?.result ?? 'timeout', total: 0 }
      if (l && l.elapsed !== null) o.elapsedMs = Math.round(l.elapsed)
      const stake = live.kind === 'boss' && typeof p.wager === 'number' ? p.wager : 0
      if (l?.result === 'correct') {
        const solved: MindAward | null = live.mind?.award(p.id) ?? null, a = solved ? { stage: live.mind!.cluesSeen(p.id), base: solved.base + solved.finder, speed: solved.speed } : award(q, l.elapsed!)
        o.stage = a.stage; o.baseAward = a.base; o.speedAward = a.speed; o.stakeDelta = stake
        p.correct++
        if (a.stage === 0) p.unaided++
      } else if (o.result !== 'forfeit') {
        o.stakeDelta = -stake
        if (lossy && --p.lives === 0) p.outAt = m.index
      }
      o.stakeDelta ||= 0 // no negative zero on the wire
      o.delta = o.baseAward + o.speedAward + o.stakeDelta
      p.score += o.delta
      o.total = p.score
      outcomes.push(o)
    }
    const mind = live.mind?.result(), pictures = mind?.pictures.map(p => p.asset)
    if (live.mind) for (const id of live.players) m.privates.set(id, live.mind.privateLeft(id))
    const top = Math.max(...this.playing().map(p => p.score))
    for (const p of m.players.values()) p.deficit = Math.max(p.deficit, top - p.score)
    if (m.speedLeft !== null && live.kind === 'regular') m.speedLeft -= Math.min(now, this.endAt!) - this.startAt!
    this.reveal = {
      ...(live.card.links ? { links: live.card.links.map(a => live.publicIds.get(a)!) } : {}),
      instanceId: q.instanceId, answer: live.card.question.answer, explanation: live.card.question.explanation,
      ...(mind ? { mind } : {}),
      credits: [...live.publicIds].map(([a, assetId]) => { const { source, credit } = m.bundle.assets.get(a)!; return { assetId, source, credit } }),
      outcomes
    }
    // Looked back on, a question shows its real pictures; the sealed copies end with the match.
    const asked: Question = mind ? { ...q, assets: pictures!, stages: [{ ...q.stages[0]!, assetIds: [pictures![0]!.id] }] } : q
    const s: Settled = {
      asked,
      matchId: m.id, instanceId: q.instanceId, rules: m.rules, question: live.card.question, ...(mind ? { mind } : {}), ...(live.mind?.kind === 'sudden_death' ? { firsts: live.mind.firsts() } : {}), reveal: this.reveal,
      frames: footprint(m.bundle, live.card.question), kind: live.kind,
      wrongs: new Map([...live.wrongs].map(([id, w]) => [id, w.size])),
      unreliable: new Set([...live.players].filter(id => live.liveFaults.has(id) || !this.seats.get(id)?.connected))
    }
    m.log.push(s)
    this.h.settled(s)
    m.swaps = 0
    this.phase = 'reveal'
    this.reason = undefined
    this.revealUntil = now + this.h.timing.revealMs
    this.dirty = true
  }

  private advance(now: number) {
    const m = this.match!, last = m.live?.kind ?? (m.sudden ? 'sudden' : m.bossDone ? 'boss' : 'regular')
    m.number++
    if (last === 'sudden') return this.breakTie(now)
    if (last === 'regular') {
      if (decided(m.rules.mode, [...m.players.values()])) return this.breakTie(now)
      const next = m.deck[++m.index]
      if (next && (m.speedLeft === null || m.speedLeft >= this.h.timing.minWindowMs)) return this.ask(next, 'regular', now)
      if (m.boss) {
        for (const p of m.players.values()) p.wager = null
        this.clearQuestion()
        this.phase = 'wager'; this.wagerDeadline = now + this.h.timing.wagerMs
        this.dirty = true
        return
      }
    }
    this.breakTie(now)
  }
  private breakTie(now: number) {
    const m = this.match!
    let ids = leaders(m.rules.mode, [...m.players.values()])
    if (m.sudden) {
      ids = m.sudden.ids.filter(id => !m.players.get(id)!.forfeited)
      const s = m.log.at(-1)
      if (s?.kind === 'sudden') {
        const deltas = new Map(s.reveal.outcomes.map(o => [o.playerId, s.firsts ? Number(s.firsts.includes(o.playerId)) : o.delta])), best = Math.max(...ids.map(id => deltas.get(id) ?? 0))
        ids = ids.filter(id => (deltas.get(id) ?? 0) === best)
      }
    }
    const card = ids.length > 1 && (m.sudden?.asked ?? 0) < 3 ? m.reserves.shift() : undefined
    if (!card) return this.finish(true, undefined, ids)
    m.sudden = { ids, asked: (m.sudden?.asked ?? 0) + 1 }
    this.reason = code('sudden_death')
    this.ask(card, 'sudden', now)
  }
  private forfeit(id: string) {
    const m = this.match, p = m?.players.get(id)
    if (!m || !p || p.forfeited) return
    p.forfeited = true
    if (this.phase === 'active' && m.live?.players.has(id)) m.live.locks.set(id, { result: 'forfeit', elapsed: null })
    else m.live?.players.delete(id)
    this.dirty = true
    this.checkRoster()
  }
  /** Ends the match when at most one player remains who has not forfeited. */
  private checkRoster() {
    if (!this.live) return
    const left = this.playing()
    if (left.length > 1) return
    const last = left[0] && this.seats.get(left[0].id)
    if (last?.connected) return this.finish(true, 'opponents_left', [last.id])
    if (!last || last.graceUntil === null) this.finish(false, 'everyone_left')
    // Otherwise the last player is still inside their rejoin window.
  }
  private finish(contest: boolean, reason?: RoomReason, winners: string[] = []) {
    const m = this.match!, finishedAt = this.h.clock.now()
    this.winnerIds = contest ? winners : []
    this.phase = contest ? 'results' : 'cancelled'
    this.reason = reason
    this.clearQuestion()
    this.rounds = [...this.rounds, [...m.frames, ...m.retired]].slice(-3)
    for (const s of this.seats.values()) s.ready = false
    this.vault.forget(m.id)
    this.dirty = true
    const solves = m.log.flatMap(s => s.reveal.outcomes.filter(o => o.result === 'correct' && o.stage === 0)
      .map(o => ({ playerId: o.playerId, number: s.asked.number, elapsedMs: o.elapsedMs! }))).sort((a, b) => a.elapsedMs - b.elapsedMs)
    const comeback = this.winnerIds.map(id => m.players.get(id)!).filter(p => p.deficit > 0).sort((a, b) => b.deficit - a.deficit)[0]
    this.h.finished({
      matchId: m.id, rules: m.rules, finishedAt, contest, ...(reason ? { reason } : {}), winnerIds: this.winnerIds,
      players: [...m.players.values()].map(({ id, name, score, correct, unaided, forfeited }) => ({ id, name, score, correct, unaided, forfeited })),
      awards: { biggestComeback: contest && comeback ? { playerId: comeback.id, deficit: comeback.deficit } : null, earliestUnaided: contest ? solves[0] ?? null : null },
      ...(m.daily ? { daily: { ...m.daily, firstAttempt: false } } : {}),
      questions: m.log.map(s => ({ question: s.asked, ...(s.mind ? { mind: s.mind } : {}), answer: s.reveal.answer, ...(s.reveal.links ? { links: s.reveal.links } : {}), explanation: s.reveal.explanation, credits: s.reveal.credits, outcomes: s.reveal.outcomes }))
    }, m.frames)
  }

  // ---------- time ----------
  /** Applies every transition due at or before `now`. Deadlines are judged by this clock, never by timer order. */
  tick(now: number) {
    for (let guard = 0; guard < 50 && this.step(now); guard++);
  }
  private awaited() { // players whose absence holds the room between questions
    const m = this.match!
    return this.playing().filter(p => (m.sudden ? m.sudden.ids.includes(p.id) : p.outAt === Infinity) && !this.seats.get(p.id)?.connected)
  }
  /** The deadline plus the delay still owed to anyone who has not answered. */
  private closesAt() {
    const live = this.match!.live!
    // Sudden Death ends with the first right answer, plus the moment in which another one still counts as equal.
    if (live.mind?.kind === 'sudden_death') {
      const solved = [...live.locks.values()].flatMap(l => l.result === 'correct' ? l.elapsed! : [])
      if (solved.length) return Math.min(this.endAt!, this.startAt! + Math.min(...solved) + mindRules.suddenTieMs) + Math.max(0, ...[...live.players].filter(p => !live.locks.has(p)).map(p => this.h.lag(p)))
    }
    return this.endAt! + Math.max(0, ...[...live.players].filter(p => !live.locks.has(p) && this.seats.get(p)?.connected).map(p => this.h.lag(p)))
  }
  private step(now: number): boolean {
    const m = this.match, live = m?.live
    if (this.phase === 'active' && live!.mind?.advance(Math.min(now, this.endAt!) - this.startAt!)) { this.dirty = true; return true }
    // A question deadline that came first is settled before a later grace expiry.
    if (this.phase === 'active' && now >= this.closesAt()) { this.settle(Math.min(this.endAt!, now)); return true }
    for (const s of this.seats.values()) if (s.graceUntil !== null && now >= s.graceUntil) {
      s.graceUntil = null
      if (this.live) { this.forfeit(s.id); this.checkRoster(); this.moveHost() } else if (this.phase === 'lobby') {
        this.seats.delete(s.id); this.h.released(s.id); this.moveHost(); this.rosterChanged()
      } else { s.gone = true; this.h.released(s.id); this.moveHost(); this.dirty = true }
      return true
    }
    switch (this.phase) {
      case 'preparing': {
        if (!live!.players.size) { this.advance(now); return true }
        if (this.awaited().some(p => live!.players.has(p.id))) return false
        if ([...live!.players].every(p => live!.prepared.has(p))) {
          const trip = Math.max(0, ...[...live!.players].map(p => this.h.rtt(p)))
          this.startAt = Math.ceil(now + Math.max(this.h.timing.leadMs, 3 * trip + 200))
          this.endAt = this.startAt + live!.question.durationMs
          this.phase = 'scheduled'; this.dirty = true
          return true
        }
        if (now < live!.prepareBy) return false
        if (live!.timeouts + 1 < maxTimeouts) this.replace('asset_replaced', now, live!.timeouts + 1)
        else { this.finish(false, 'technical_fault'); this.toLobby(); this.reason = code('prepare_timeout') }
        return true
      }
      case 'scheduled':
        if (now < this.startAt!) return false
        this.phase = 'active'; this.dirty = true
        return true
      case 'active':
        if (![...live!.players].every(p => live!.locks.has(p))) return false
        this.settle(now)
        return true
      case 'reveal':
        if (now < this.revealUntil) return false
        if (this.awaited().length) {
          if (this.reason !== 'waiting_for_player') { this.reason = code('waiting_for_player'); this.dirty = true }
          return false
        }
        if (this.reason === 'waiting_for_player') this.reason = undefined
        this.advance(now)
        return true
      case 'wager': {
        const undecided = this.playing().filter(p => p.wager === null)
        if (undecided.length && now < this.wagerDeadline!) return false
        for (const p of undecided) p.wager = 0 // free play by default
        m!.bossDone = true
        if (this.playing().every(p => p.wager === 'skip')) this.breakTie(now)
        else { const card = m!.boss!; m!.boss = null; this.ask(card, 'boss', now) }
        return true
      }
      default: return false
    }
  }
  private nextDue(): number | null {
    const due: number[] = [...this.seats.values()].flatMap(s => s.graceUntil ?? [])
    if (this.phase === 'preparing' && !this.awaited().length) due.push(this.match!.live!.prepareBy)
    if (this.phase === 'scheduled') due.push(this.startAt!)
    if (this.phase === 'active') { due.push(this.closesAt()); const next = this.match!.live!.mind?.due(); if (next != null) due.push(this.startAt! + next) }
    if (this.phase === 'reveal' && this.reason !== 'waiting_for_player') due.push(this.revealUntil)
    if (this.phase === 'wager') due.push(this.wagerDeadline!)
    return due.length ? Math.min(...due) : null
  }
  /** Broadcasts pending changes and arms the next timer. */
  settleClock() {
    if (this.closed) return
    this.flush()
    this.cancelTimer?.()
    const due = this.nextDue()
    this.cancelTimer = due === null ? null : this.h.clock.after(due - this.h.clock.now(), () => { this.tick(this.h.clock.now()); this.settleClock() })
  }
  close() { this.closed = true; this.cancelTimer?.(); this.cancelTimer = null }

  // ---------- view ----------
  private flush() {
    if (!this.dirty) return
    this.dirty = false
    this.revision++
    const serverAt = this.h.clock.now(), shared = this.match?.live?.mind ? null : this.view()
    // In Mind Games every player gets a view of their own.
    for (const s of this.present()) if (s.connected) this.h.send(s.id, { type: 'snapshot', serverAt, selfId: s.id, room: shared ?? this.view(s.id) })
  }
  snapshotFor(id: string) { this.h.send(id, { type: 'snapshot', serverAt: this.h.clock.now(), selfId: id, room: this.view(id) }) }
  /** `seat`: whose copy this is. Without one it holds only what everybody may know. */
  view(seat?: string): RoomState {
    const m = this.match, live = m?.live
    const inMatch = !!m && this.phase !== 'lobby', lives = inMatch && livesModes.includes(m.rules.mode)
    return {
      code: this.code, hostId: this.hostId, rules: inMatch ? m.rules : this.rules, eligible: this.pool, phase: this.phase, revision: this.revision,
      players: [...this.seats.values()].map(s => {
        const p = inMatch ? m.players.get(s.id) : undefined
        return {
          id: s.id, name: s.name, avatarId: s.avatarId, ready: s.ready, connected: s.connected,
          locked: !!live?.locks.has(s.id) || (!!p && (this.phase === 'wager' ? p.wager !== null : live?.kind === 'boss' && p.wager === 'skip')),
          score: p?.score ?? 0, ...(lives && p ? { lives: p.lives } : {}), // Players who fell together still play the tiebreak.
          eliminated: !!p && (p.forfeited || (p.outAt !== Infinity && !m!.sudden?.ids.includes(s.id)))
        }
      }),
      matchId: inMatch ? m.id : null, question: live?.question ?? null, startAt: this.startAt, endAt: this.endAt,
      ...(m?.speedLeft != null && live?.kind === 'regular' && this.phase !== 'reveal' ? { roundRemainingAtStartMs: Math.max(0, Math.floor(m.speedLeft)) } : {}),
      ...(this.wagerDeadline !== null ? { wagerDeadline: this.wagerDeadline } : {}),
      ...(live?.mind && seat !== undefined ? { mind: this.mindView(seat, live.mind) } : {}),
      reveal: this.reveal, winnerIds: this.winnerIds, ...(this.reason ? { reason: this.reason } : {})
    }
  }
  private mindView(seat: string, mind: MindRound) {
    const m = this.match!, shown = this.phase !== 'preparing', next = m.sudden ? m.reserves[0] : m.deck[m.index + 1]
    const view = mind.view(seat, { startAt: this.startAt, shown, next: next ? this.exhibitsOf(next).map(e => e.sealed) : [] })
    for (const p of [view.opening.picture, ...view.clues.map(c => c.picture)]) if (p) this.vault.open(p.id, seat)
    return view
  }
  /** What a computer rival may reason about: the strength of the pictures it can see, and how known the show is. */
  evidenceFor(id: string) {
    const live = this.match?.live
    return live?.mind && this.phase === 'active' && live.players.has(id) ? { sees: live.mind.sees(id), knowledge: live.card.question.difficulty.knowledge, genres: live.card.question.genres } : undefined
  }
  /** Images for the next two cards, for preloading only. Carries no question or answer data. */
  upcoming() {
    const m = this.match
    // Mind Games lists its next pictures inside each snapshot, sealed, so none can be opened early.
    if (!m || !this.live || m.rules.mode === 'mindgames') return { matchId: null, assets: [] }
    const cards = m.sudden ? m.reserves.slice(0, 1) : m.deck.slice(m.index + 1, m.index + 3)
    if (m.rules.mode === 'connect') cards.splice(1)
    if (cards.length < 2 && !m.sudden && m.boss) cards.push(m.boss)
    return {
      matchId: m.id, assets: cards.flatMap(c => cardAssets(c).map(a => {
        const { hash, width, height } = m.bundle.assets.get(a)! // boards show nine at once, so they use the small version
        return { id: hash.slice(0, 16), url: `/assets/${hash}${c.links ? '/480' : ''}.webp`, width, height, hash }
      }))
    }
  }
  /** An accepted answer to the question being played, for computer rivals only. Never sent to a client. */
  solutionLinks(id: string) {
    const live = this.match?.live
    return this.phase === 'active' && live?.players.has(id) ? live.card.links?.map(a => live.publicIds.get(a)!) : undefined
  }
  solution(id: string) {
    const live = this.match?.live
    return this.phase === 'active' && live?.players.has(id) ? live.card.question.acceptedIds[0] : undefined
  }
  standings() {
    const m = this.match, log = m?.log ?? []
    const players = this.present().map(({ id, name, avatarId }) => {
      let streak = 0, bestStreak = 0
      for (const s of log) { const r = s.reveal.outcomes.find(o => o.playerId === id)?.result; if (!r || r === 'skip') continue; streak = r === 'correct' ? streak + 1 : 0; bestStreak = Math.max(bestStreak, streak) }
      return { id, name, avatarId, streak, bestStreak, correct: m?.players.get(id)?.correct ?? 0 }
    })
    const [a, b] = [...m?.players.values() ?? []].filter(p => !p.forfeited).sort((x, y) => y.score - x.score), margin = a ? a.score - (b?.score ?? 0) : 0
    return { matchId: m?.id ?? null, leaderId: margin > 0 ? a!.id : null, margin, players }
  }
  members() { return this.present().map(s => s.id) }
  /** Maps a public instance back to authored content for a report. */
  questionId(matchId: string, instanceId: string) {
    return this.match?.id === matchId ? this.match.log.find(s => s.instanceId === instanceId)?.question.id : undefined
  }
}

/** Private Investigations for a match of this length. */
export const privatesFor = (count: number) => count >= 20 ? 3 : count >= 12 ? 2 : 1
export const adaptiveTiers = (count: number, shift: 'up' | 'down' | 'hold'): Tier[] => {
  const order: Tier[] = ['easy', 'medium', 'hard'], n = Math.round(count / 4)
  const base = Array.from({ length: count }, (_, i): Tier => i < count / 4 ? 'easy' : i < count * 3 / 4 ? 'medium' : 'hard')
  // Up lifts the easiest movable quarter; down eases the hardest movable quarter.
  if (shift === 'up') return base.map((t, i) => i < n ? order[Math.min(2, order.indexOf(t) + 1)]! : t)
  if (shift === 'down') return base.map((t, i) => i >= count - n ? order[Math.max(0, order.indexOf(t) - 1)]! : t)
  return base
}

export const checkRules = (r: Rules, bundle: Bundle) => {
  const bad = (m: string) => { throw new CommandError('bad_rules', m) }
  const genres = new Set([...bundle.anime.values()].flatMap(a => a.genres))
  if (r.genres.some(g => !genres.has(g))) bad('Unknown genre')
  if (r.categories.some(c => !knownCategory(c))) bad('Unknown category')
  if (r.seriesId && !bundle.anime.has(r.seriesId)) bad('Unknown series')
  if (r.mode === 'focus' && !r.seriesId) bad('Series Focus needs a series')
  if (r.mode === 'focus' && r.count > 8) bad('Series Focus has at most eight questions')
  if (r.mode === 'mastery' && (r.categories.length !== 1 || r.count > 8)) bad('Mastery Clash needs one category and at most eight questions')
  if (r.mode === 'adaptive' && r.difficulty !== 'mixed') bad('Adaptive rooms use mixed difficulty')
  if (r.mode === 'tower' && (r.count !== 10 || r.boss)) bad('A tower section has exactly ten floors and its own boss')
  if (r.mode === 'mindgames' && (!mindRules.counts.includes(r.count) || r.capacity !== 2 || r.categories.length || r.seriesId || !r.hints || !r.boss)) bad('Mind Games is for two players, 8, 12, 16 or 20 questions, and always ends with the Black Case')
  if (r.mode === 'memory' && !r.hints) bad('Memory Flash cannot be a static match')
  if (!r.hints && (r.mode === 'dna' || r.mode === 'show' || r.mode === 'connect')) bad('This mode needs its picture sequence')
  if (r.mode === 'daily' && (r.count !== 8 || r.genres.length || r.categories.length || r.seriesId || r.difficulty !== 'mixed' || r.boss || !r.hints)) bad('The Daily Duel has fixed rules')
}
