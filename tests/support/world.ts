// Virtual-clock room harness. The only place where tests look up hidden answers.
import type { Command, Room as State, Rules, ServerMessage, Tier } from '../../packages/contracts/index.ts'
import { duel } from '../../packages/contracts/index.ts'
import type { Clock } from '../../apps/server/src/clock.ts'
import { defaultTiming } from '../../apps/server/src/config.ts'
import type { Timing } from '../../apps/server/src/config.ts'
import { ContentStore } from '../../apps/server/src/content.ts'
import type { Bundle, LiveQuestion } from '../../apps/server/src/content.ts'
import { CommandError, Room } from '../../apps/server/src/room.ts'
import { Store } from '../../apps/server/src/store.ts'

export class FakeClock implements Clock {
  t = Date.UTC(2026, 0, 5, 12)
  private timers: { at: number; run: () => void }[] = []
  now() { return this.t }
  after(ms: number, run: () => void) {
    const timer = { at: this.t + Math.max(0, ms), run }
    this.timers.push(timer)
    return () => { this.timers = this.timers.filter(x => x !== timer) }
  }
  advance(ms: number) {
    const end = this.t + ms
    for (;;) {
      const next = this.timers.filter(x => x.at <= end).sort((a, b) => a.at - b.at)[0]
      if (!next) break
      this.timers = this.timers.filter(x => x !== next)
      this.t = Math.max(this.t, next.at)
      next.run()
    }
    this.t = end
  }
}
let shared: ContentStore | undefined
export const fixtures = () => shared ??= new ContentStore({ fixtures: true })
export const questionOf = (bundle: Bundle, hashes: string[]): LiveQuestion => {
  // One picture file can belong to two packs.
  const ids = [...bundle.assets.values()].filter(a => a.hash === hashes[0]).map(a => a.id)
  return bundle.questions.find(q => q.presentations.some(p => p.stages.some(s => s.assetIds.some(a => ids.includes(a)))))!
}
/** A valid catalogue entry (or option) that is not accepted. */
export const wrongFor = (bundle: Bundle, q: LiveQuestion) =>
  q.options ? q.options.find(o => !q.acceptedIds.includes(o.id))!.id : bundle.catalogues[q.target]!.entries.find(e => !q.acceptedIds.includes(e.id))!.id

type Answer = { at?: number; do: 'right' | 'wrong' | 'pass' }
export class World {
  clock = new FakeClock()
  store: Store
  room: Room
  inbox = new Map<string, ServerMessage[]>()
  bundle: Bundle
  broken = new Set<string>()
  /** One-way delay per player, in ms. */
  lags: Record<string, number> = {}
  overrides: { shift?: 'up' | 'down' | 'hold' } = {}
  constructor(ids: string[], rules: Partial<Rules> = {}, options: { timing?: Partial<Timing>; bundle?: Bundle; store?: Store } = {}) {
    this.bundle = options.bundle ?? fixtures().current
    this.store = options.store ?? new Store(':memory:')
    const store = this.store
    this.room = new Room('TESTAA', { ...duel, capacity: Math.max(2, ids.length), ...rules }, {
      clock: this.clock, timing: { ...defaultTiming, ...options.timing }, content: () => this.bundle, intact: h => !this.broken.has(h),
      send: (id, m) => this.inbox.set(id, [...this.inbox.get(id) ?? [], m]), rtt: () => 0, lag: id => this.lags[id] ?? 0,
      excluded: id => store.excluded(id), recentFrames: id => store.recentFrames(id), misses: id => store.misses(id),
      towerCheckpoint: id => store.towerCheckpoint(id), adaptiveShift: ids => this.overrides.shift ?? store.adaptiveShift(ids),
      settled: s => store.settled(s), finished: (r, f) => store.finished(r, f), released: () => {}
    })
    for (const id of ids) this.join(id)
  }
  join(id: string) { this.room.join({ id, name: id, avatarId: 'a' }); this.room.settleClock() }
  get state(): State { return this.room.view() }
  send(id: string, c: Command): string {
    try { return this.room.handle(id, c, this.clock.now()) } catch (e) { if (e instanceof CommandError) return e.code; throw e } finally { this.room.settleClock() }
  }
  start() {
    const s = this.state
    for (const p of s.players) this.send(p.id, { type: 'ready', ready: true, revision: this.state.revision })
    return this.send(s.hostId, { type: 'start', revision: this.state.revision })
  }
  get target() { return { matchId: this.state.matchId!, instanceId: this.state.question!.instanceId } }
  prepare(ids = this.state.players.filter(p => p.connected).map(p => p.id)) {
    const hashes = this.state.question!.assets.map(a => a.hash)
    for (const id of ids) if (this.state.phase === 'preparing') this.send(id, { type: 'prepared', hashes, ...this.target })
  }
  /** Prepare and advance to the shared start instant. */
  open() { this.prepare(); this.clock.advance(this.state.startAt! - this.clock.now()) }
  current() { return questionOf(this.bundle, this.state.question!.assets.map(a => a.hash)) }
  answer(id: string, how: Answer['do']) {
    if (how === 'pass') return this.send(id, { type: 'pass', ...this.target })
    const q = this.current()
    return this.send(id, { type: 'guess', selectedId: how === 'right' ? q.acceptedIds[0]! : wrongFor(this.bundle, q), ...this.target })
  }
  /** Play one question. Players without a plan let the clock run out. */
  round(plan: Record<string, Answer | undefined>) {
    this.open()
    const start = this.state.startAt!
    for (const [id, a] of Object.entries(plan).filter(([, a]) => a).sort(([, a], [, b]) => (a!.at ?? 1000) - (b!.at ?? 1000))) {
      this.clock.advance(Math.max(0, start + (a!.at ?? 1000) - this.clock.now()))
      this.answer(id, a!.do)
    }
    if (this.state.phase === 'active') this.clock.advance(this.state.endAt! - this.clock.now())
    return this.state.reveal!
  }
  next() { this.clock.advance(5_000) }
  outcome(id: string) { return this.state.reveal!.outcomes.find(o => o.playerId === id) }
  last(id: string) { return this.inbox.get(id)?.at(-1) }
}
export const tiersOf = (w: World): Tier[] => w.store.review(w.state.matchId!, 'a')!.questions.map(q => q.question.tier)
