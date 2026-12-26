// Connections, room registry and matchmaking for one process.
import { randomInt } from 'node:crypto'
import { WebSocket } from 'ws'
import { isClientMessage, limits, requestIdOf } from '../../../packages/contracts/index.ts'
import type { AvailabilityReply, ClientMessage, Command, LiveMatch, QueueStatus, Rules, ServerMessage } from '../../../packages/contracts/index.ts'
import { BotPlayer, isBot } from './bot.ts'
import type { BotLevel } from './bot.ts'
import type { Clock } from './clock.ts'
import type { Timing } from './config.ts'
import { calibrate, shiftsFrom, usablePlays } from './calibrate.ts'
import type { Bundle, ContentStore } from './content.ts'
import { availability, eligible } from './deck.ts'
import type { Availability } from './deck.ts'
import { emptyProfile, levelOf } from '../../../packages/rules/progression.ts'
import { lookOf } from './progress.ts'
import { CommandError, Room, checkRules } from './room.ts'
import type { Guest, RoomHooks } from './room.ts'
import { Vault } from './vault.ts'
import type { Store } from './store.ts'

const botLevel = (name: string) => name.startsWith('Hard') ? 20 : name.startsWith('Normal') ? 10 : 1
type Conn = { socket: WebSocket; guest: Guest; /** Which session opened it. */ key: string; tokens: number; refilled: number; rtt: number; trips: number[]; pingAt: number; alive: boolean; strikes: number }
type Waiting = { guest: Guest; rules: Rules; key: string; since: number; seen: number; skill: number }
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const shortage = (a: Availability, r: Rules) => {
  const level = r.difficulty === 'mixed' ? '' : ` on ${r.difficulty[0]!.toUpperCase()}${r.difficulty.slice(1)}`
  const offer = a.alternative ? ` ${a.alternative.difficulty[0]!.toUpperCase()}${a.alternative.difficulty.slice(1)} has ${a.alternative.eligible}.` : ''
  return `${a.deck ? `Only ${a.deck} of ${a.requested} pictures are available${level}.` : `No pictures are available${level}.`}${offer}`
}
const burst = 40, perSecond = 20, rememberedReplies = 200, queueTimeout = 15_000
/** Half the quickest recent round trip, so one late reply cannot buy time, and never more than a quarter second. */
export const lagOf = (trips: number[]) => trips.length ? Math.min(250, Math.min(...trips) / 2) : 0

export class Hub {
  private readonly rooms = new Map<string, Room>()
  private readonly homes = new Map<string, string>()
  private readonly conns = new Map<string, Conn>()
  private readonly bots = new Map<string, BotPlayer>()
  private readonly replies = new Map<string, Map<string, ServerMessage>>()
  private readonly held = new Map<string, { ids: Set<string>; until: number }>()
  readonly vault = new Vault()
  private readonly matched = new Map<string, string>()
  private queue: Waiting[] = []
  private closing = false
  private readonly hooks: RoomHooks
  private readonly beat: NodeJS.Timeout
  private sinceCalibration = 0
  readonly clock: Clock
  readonly timing: Timing
  readonly store: Store
  readonly content: ContentStore
  readonly maxRooms: number

  constructor(o: { clock: Clock; timing: Timing; store: Store; content: ContentStore; maxRooms: number }) {
    this.clock = o.clock; this.timing = o.timing; this.store = o.store; this.content = o.content; this.maxRooms = o.maxRooms
    this.hooks = {
      clock: o.clock, timing: o.timing, vault: this.vault, content: () => o.content.current, intact: h => o.content.intact(h),
      send: (id, m) => this.send(id, m), rtt: id => this.conns.get(id)?.rtt ?? 0, lag: id => lagOf(this.conns.get(id)?.trips ?? []),
      excluded: id => o.store.excluded(id), recentFrames: id => o.store.recentFrames(id), // A bot has no history, so Revenge against one uses the person's own misses.
      misses: id => o.store.misses(isBot(id) ? this.roomOf(id)?.members().find(m => !isBot(m)) ?? id : id),
      towerCheckpoint: id => o.store.towerCheckpoint(id), adaptiveShift: ids => o.store.adaptiveShift(ids.filter(id => !isBot(id))),
      settled: s => { this.persist(() => o.store.settled(s)); this.sinceCalibration++ }, finished: (r, f) => this.persist(() => o.store.finished(r, f, id => o.content.current.anime.get(id)?.genres ?? [])),
      released: id => { this.homes.delete(id); queueMicrotask(() => this.sweep()) }
    }
    this.beat = setInterval(() => this.heartbeat(), 5_000)
    this.beat.unref()
    this.calibrate()
  }
  /** Relearns difficulty from every genuine answer so far. Applies to matches that start later. */
  calibrate() {
    this.sinceCalibration = 0
    this.persist(() => {
      const plays = usablePlays(this.store.plays()).plays, base = this.content.current.baseline ?? this.content.current
      this.content.calibrate(shiftsFrom(calibrate(plays, new Map(base.questions.map(q => [q.id, q.difficulty.score]))), base.questions))
    })
  }
  /** A storage failure loses that record, never the live match or the process. */
  private persist(save: () => void) { try { save() } catch (e) { console.error('Could not save match progress', e) } }
  close() {
    this.closing = true
    clearInterval(this.beat)
    for (const b of this.bots.values()) b.stop()
    for (const r of this.rooms.values()) r.close()
    for (const c of this.conns.values()) c.socket.close(1001, 'Server restarting')
  }
  get counts() { return { rooms: this.rooms.size, connections: this.conns.size } }
  roomOf(id: string) { return this.rooms.get(this.homes.get(id) ?? '') }

  // ---- connections ----
  /** Has the match socket open. */
  connected(id: string) { return this.conns.has(id) }
  inMatch(id: string) { const r = this.roomOf(id); return !!r?.live && r.has(id) }
  /** Everyone connected or seated, without bots. */
  people() { return new Set([...this.conns.keys(), ...this.homes.keys()].filter(id => !isBot(id))) }
  /** Closes the socket of a session that has ended. The seat is kept for the usual time, in case the player signs in again. */
  signedOut(id: string, gone: (key: string) => boolean) { const c = this.conns.get(id); if (c && gone(c.key)) c.socket.close(4003, 'Signed out') }
  /** Takes a player out of whatever they are doing. In a match this is a forfeit. */
  remove(id: string) { this.dequeue(id); const r = this.roomOf(id); if (r) { this.leave(r, id); this.sweep() } this.conns.get(id)?.socket.close(4003, 'Signed out') }
  attach(socket: WebSocket, guest: Guest, key = '') {
    this.conns.get(guest.id)?.socket.close(4001, 'Opened elsewhere')
    const conn: Conn = { socket, guest, key, tokens: burst, refilled: this.clock.now(), rtt: 0, trips: [], pingAt: 0, alive: true, strikes: 0 }
    this.conns.set(guest.id, conn)
    socket.on('message', (data, binary) => { if (!this.closing && this.conns.get(guest.id) === conn) this.receive(conn, binary ? '' : String(data)) })
    socket.on('pong', () => { conn.alive = true; conn.rtt = this.clock.now() - conn.pingAt; conn.trips = [...conn.trips, conn.rtt].slice(-6) })
    socket.on('error', () => {})
    socket.on('close', () => {
      if (this.closing || this.conns.get(guest.id) !== conn) return
      this.conns.delete(guest.id)
      this.roomOf(guest.id)?.disconnect(guest.id)
      this.sweep()
    })
    this.ping(conn)
  }
  private ping(c: Conn) { c.alive = false; c.pingAt = this.clock.now(); if (c.socket.readyState === WebSocket.OPEN) c.socket.ping() }
  private heartbeat() {
    for (const c of this.conns.values()) { if (!c.alive && this.clock.now() - c.pingAt > 9_000) c.socket.terminate(); else if (c.alive) this.ping(c) }
    // Only while nobody is playing, so a heavy sum can never disturb a clock.
    if (this.sinceCalibration >= 40 && ![...this.rooms.values()].some(r => r.live)) this.calibrate()
    for (const id of this.replies.keys()) if (!this.conns.has(id) && !this.homes.has(id)) this.replies.delete(id)
    this.sweep()
  }
  private write(socket: WebSocket, m: ServerMessage) {
    if (socket.readyState !== WebSocket.OPEN) return
    if (socket.bufferedAmount > 2_000_000) return socket.terminate() // a stalled reader must resume cleanly
    socket.send(JSON.stringify(m))
  }
  private send(id: string, m: ServerMessage) {
    if (m.type === 'snapshot') this.bots.get(id)?.see(m.room)
    const c = this.conns.get(id); if (c) this.write(c.socket, m)
  }

  private receive(conn: Conn, text: string) {
    const receivedAt = this.clock.now(), { guest, socket } = conn
    const fail = (requestId: string | undefined, code: string, message: string, retryable = false): ServerMessage =>
      ({ type: 'error', serverAt: this.clock.now(), ...(requestId ? { requestId } : {}), code, message, retryable })
    let raw: unknown
    try { raw = JSON.parse(text) } catch { raw = null }
    conn.tokens = Math.min(burst, conn.tokens + (receivedAt - conn.refilled) / 1000 * perSecond)
    conn.refilled = receivedAt
    if (conn.tokens < 1) {
      if (++conn.strikes > 200) return socket.close(1008, 'Too many messages')
      return this.write(socket, fail(requestIdOf(raw), 'rate_limited', 'Slow down a little', true))
    }
    conn.tokens--; conn.strikes = 0
    if (!isClientMessage(raw)) return this.write(socket, fail(requestIdOf(raw), 'bad_message', 'Message does not match aniq.v1'))
    const m = raw
    if (m.type === 'sync') return this.write(socket, { type: 'synced', requestId: m.requestId, sentAt: m.sentAt, receivedAt, serverAt: this.clock.now() })

    const memory = this.replies.get(guest.id) ?? new Map<string, ServerMessage>()
    this.replies.set(guest.id, memory)
    const old = memory.get(m.requestId)
    if (old) { // same command retried after a reconnect: same answer, applied once
      this.write(socket, old)
      return this.roomOf(guest.id)?.snapshotFor(guest.id)
    }
    let reply: ServerMessage, refresh = false
    try {
      reply = { type: 'ack', serverAt: receivedAt, requestId: m.requestId, status: this.apply(guest, m, receivedAt) }
      if (m.type === 'guess' && reply.status === 'retry') Object.assign(reply, this.roomOf(guest.id)?.retryAt(guest.id))
      if (m.type === 'guess' && reply.status === 'locked') Object.assign(reply, this.roomOf(guest.id)?.receipt(guest.id))
    } catch (e) {
      if (!(e instanceof CommandError)) { console.error('Command failed', m.type, e); reply = fail(m.requestId, 'internal', 'Something went wrong', true) }
      else { reply = fail(m.requestId, e.code, e.message, e.retryable); refresh = e.refresh }
    }
    if (m.type !== 'resume' && !(reply.type === 'error' && reply.retryable)) {
      memory.set(m.requestId, reply)
      if (memory.size > rememberedReplies) memory.delete(memory.keys().next().value!)
    }
    this.write(socket, reply) // the private ack always precedes the snapshot it caused
    const room = this.roomOf(guest.id)
    room?.settleClock()
    if (refresh) room?.snapshotFor(guest.id)
    this.sweep()
  }
  private apply(guest: Guest, m: Exclude<ClientMessage, { type: 'sync' }>, now: number): 'ok' | 'retry' | 'locked' {
    const home = this.roomOf(guest.id)
    if (m.type === 'create') {
      checkRules(m.rules, this.content.current)
      this.depart(guest.id)
      this.enter(this.open(m.rules), guest)
      return 'ok'
    }
    if (m.type === 'join' || m.type === 'resume') {
      const key = m.code.trim().toUpperCase(), room = this.rooms.get(key)
      if (!room) throw new CommandError('room_not_found', 'That room does not exist or has closed')
      if (m.type === 'resume' || room.has(guest.id)) {
        room.tick(now)
        room.resume(guest)
        return 'ok'
      }
      const hold = this.held.get(key)
      if (hold && !hold.ids.has(guest.id)) throw new CommandError('room_full', 'This room is reserved')
      if (room.members().some(id => this.store.blocked(id, guest.id))) throw new CommandError('room_not_found', 'That room does not exist or has closed')
      room.tick(now)
      if (room.live) throw new CommandError('match_in_progress', 'This match has already started')
      if (room.size >= room.rules.capacity) throw new CommandError('room_full', 'This room is full')
      this.depart(guest.id)
      this.enter(room, guest)
      return 'ok'
    }
    if (!home) throw new CommandError('no_room', 'Join a room first')
    if (m.type === 'configure' && home.members().some(isBot)) throw new CommandError('bad_rules', 'Bot matches have fixed rules')
    if (m.type === 'leave') { this.leave(home, guest.id); return 'ok' }
    return home.handle(guest.id, m, now)
  }
  private leave(room: Room, id: string) { room.tick(this.clock.now()); room.leave(id); this.homes.delete(id); this.matched.delete(id); room.settleClock() }
  private depart(id: string) {
    const home = this.roomOf(id)
    if (home?.live && home.has(id)) throw new CommandError('in_match', 'Leave your current match first')
    if (home) this.leave(home, id)
    this.dequeue(id)
  }
  private open(rules: Rules, autoStart = false) {
    if (this.rooms.size >= this.maxRooms) throw new CommandError('server_full', 'No free rooms right now', true)
    let code: string
    do code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join(''); while (this.rooms.has(code))
    const room = new Room(code, rules, this.hooks, autoStart)
    this.rooms.set(code, room)
    return room
  }
  private enter(room: Room, guest: Guest) { room.join(guest); this.homes.set(guest.id, room.code) }
  /** Removes empty rooms and expired matchmaking entries. */
  private sweep() {
    const now = this.clock.now()
    for (const [code, h] of this.held) if (now >= h.until || h.ids.size === 0 || !this.rooms.has(code)) {
      this.held.delete(code)
      for (const id of h.ids) if (this.matched.get(id) === code) this.matched.delete(id)
    }
    for (const r of [...this.rooms.values()]) if (r.size && r.members().every(isBot)) for (const id of r.members()) {
      this.bots.get(id)?.stop(); this.bots.delete(id) // a bot never stays behind
      this.leave(r, id)
    }
    for (const [code, r] of this.rooms) if (!r.size && !this.held.has(code)) { r.close(); this.rooms.delete(code) }
    this.queue = this.queue.filter(w => now - w.seen < queueTimeout)
  }
  exclusionsChanged(id: string) { const r = this.roomOf(id); if (r) { r.refreshPool(); r.settleClock() } }
  guestChanged(guest: Guest) { const c = this.conns.get(guest.id); if (c) c.guest = guest }

  /** Who is in the caller's room, how they look, and the standings that snapshots leave out. */
  liveMatch(id: string): LiveMatch {
    const room = this.roomOf(id)
    if (!room) return { code: null, matchId: null, leaderId: null, margin: 0, players: [] }
    const { players, ...rest } = room.standings()
    return { code: room.code, ...rest, players: players.map(p => {
      const bot = isBot(p.id), profile = bot ? emptyProfile() : this.store.profile(p.id)
      return { ...p, bot, level: bot ? botLevel(p.name) : levelOf(profile.xp).level, equipped: lookOf(profile) }
    }) }
  }

  /** What a match under these rules would offer this player. */
  available(id: string | null, rules: Rules): AvailabilityReply {
    checkRules(rules, this.content.current)
    const excluded = id ? this.store.excluded(id) : [], bundle = this.content.current, key = excluded.length ? '' : JSON.stringify({ ...rules, capacity: 2 })
    if (this.offers?.bundle !== bundle) this.offers = { bundle, seen: new Map() }
    const kept = key && this.offers.seen.get(key)
    if (kept) return kept
    const a = availability(bundle, rules, new Set(excluded)), reply: AvailabilityReply = { ...a, ...(a.enough ? {} : { message: shortage(a, rules) }) }
    if (key && this.offers.seen.size < 2_000) this.offers.seen.set(key, reply)
    return reply
  }
  private offers: { bundle: Bundle; seen: Map<string, AvailabilityReply> } | null = null
  /** Nobody should wait for a rival, or sit in a lobby, for a match that cannot start. */
  private mustExist(id: string, rules: Rules) {
    if (eligible(this.content.current, rules, new Set(this.store.excluded(id))).length) return
    const a = this.available(id, rules)
    throw new CommandError(a.alternative ? 'difficulty_unavailable' : 'pool_empty', a.message!)
  }

  // ---- computer rival ----
  /** Seats the player and a bot in a two-player duel that starts once the player is ready. */
  practice(guest: Guest, level: BotLevel, asked: Rules): QueueStatus {
    if (!this.conns.has(guest.id)) throw new CommandError('not_connected', 'Connect before starting a match', true)
    const rules = { ...asked, capacity: 2 }
    checkRules(rules, this.content.current)
    this.mustExist(guest.id, rules)
    this.depart(guest.id)
    this.sweep()
    const room = this.open(rules, true), bot = new BotPlayer(level, this.clock, {
      send: (id, c) => this.play(id, c), solution: id => this.roomOf(id)?.solution(id), links: id => this.roomOf(id)?.solutionLinks(id), evidence: id => this.roomOf(id)?.evidenceFor(id)
    })
    this.bots.set(bot.guest.id, bot)
    this.enter(room, guest); this.enter(room, bot.guest) // the person is the host
    room.settleClock()
    return { status: 'matched', code: room.code }
  }
  private play(id: string, c: Command) {
    const room = this.roomOf(id)
    if (!room || this.closing) return
    try { room.handle(id, c, this.clock.now()) } catch (e) { if (!(e instanceof CommandError)) console.error('Bot command failed', c.type, e) }
    room.settleClock()
  }

  // ---- quick match ----
  enqueue(guest: Guest, rules: Rules): QueueStatus {
    checkRules(rules, this.content.current)
    if (this.roomOf(guest.id)?.live) throw new CommandError('in_match', 'Leave your current match first')
    this.mustExist(guest.id, rules)
    this.dequeue(guest.id); this.matched.delete(guest.id)
    const now = this.clock.now(), key = JSON.stringify([rules.mode, rules.difficulty, rules.count, rules.capacity, [...rules.genres].sort(), [...rules.categories].sort(), rules.seriesId ?? '', rules.hints, rules.boss])
    this.queue.push({ guest, rules, key, since: now, seen: now, skill: this.store.skill(guest.id) })
    this.pair()
    return this.queueStatus(guest.id)
  }
  dequeue(id: string) { this.queue = this.queue.filter(w => w.guest.id !== id) }
  queueStatus(id: string): QueueStatus {
    const code = this.matched.get(id)
    if (code && this.rooms.has(code)) return { status: 'matched', code }
    const me = this.queue.find(w => w.guest.id === id)
    if (!me) return { status: 'idle' }
    me.seen = this.clock.now()
    this.pair()
    const now = this.matched.get(id)
    if (now) return { status: 'matched', code: now }
    return { status: 'waiting', since: me.since, waitingPlayers: this.queue.filter(w => w.key === me.key).length, needed: me.rules.capacity,
      elsewhere: [...this.queue.reduce((n, w) => w.key === me.key ? n : n.set(w.rules.mode, (n.get(w.rules.mode) ?? 0) + 1), new Map<Rules['mode'], number>())].map(([mode, players]) => ({ mode, players })) }
  }
  private pair() {
    const now = this.clock.now(), bundle = this.content.current
    this.queue = this.queue.filter(w => now - w.seen < queueTimeout)
    for (const first of [...this.queue]) {
      if (!this.queue.includes(first)) continue
      // Adaptive rooms look for similar skill first and widen by 10 points every five seconds.
      const reach = first.rules.mode === 'adaptive' ? 0.1 + Math.floor((now - first.since) / 5_000) * 0.1 : Infinity
      const group = [first]
      const rivals = this.queue.filter(w => w !== first && w.key === first.key && !this.store.blocked(first.guest.id, w.guest.id) && Math.abs(w.skill - first.skill) <= reach)
        .sort((a, b) => first.rules.mode === 'adaptive' ? Math.abs(a.skill - first.skill) - Math.abs(b.skill - first.skill) : a.since - b.since)
      for (const w of rivals) {
        if (group.length === first.rules.capacity) break
        const excluded = new Set([...group, w].flatMap(g => this.store.excluded(g.guest.id)))
        const n = eligible(bundle, first.rules, excluded).length
        if (first.rules.mode === 'daily' ? n === eligible(bundle, first.rules, new Set()).length : n > 0) group.push(w)
      }
      if (group.length < first.rules.capacity) continue
      this.reserve(group.map(g => g.guest), first.rules)
    }
  }
  /** Opens a room that only these players can join, and that starts once they are ready. */
  private reserve(guests: Guest[], rules: Rules): string {
    const room = this.open(rules, true), ids = new Set(guests.map(g => g.id))
    this.queue = this.queue.filter(w => !ids.has(w.guest.id))
    this.held.set(room.code, { ids, until: this.clock.now() + this.timing.seatHoldMs })
    for (const id of ids) this.matched.set(id, room.code)
    return room.code
  }
  /** Throws, with a message to show, when these players could not have this match together. */
  playable(ids: string[], rules: Rules) {
    const excluded = new Set(ids.flatMap(id => this.store.excluded(id))), bundle = this.content.current, n = eligible(bundle, rules, excluded).length
    if (!n) throw new CommandError('pool_empty', 'No pictures fit this match for both players')
    if (rules.mode === 'daily' && n !== eligible(bundle, rules, new Set()).length) throw new CommandError('daily_blocked', 'A spoiler filter blocks today’s pictures')
  }
  /** Seats invited players together. */
  seat(guests: Guest[], rules: Rules): string {
    for (const g of guests) if (this.inMatch(g.id)) throw new CommandError('in_match', 'One of you is already in a match')
    this.playable(guests.map(g => g.id), rules)
    return this.reserve(guests, rules)
  }
}
export const maxMessageBytes = limits.maxMessageBytes
