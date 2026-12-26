// A computer rival. It holds an ordinary seat and plays through the same commands, clock and scoring as a person.
import { randomUUID } from 'node:crypto'
import type { Command, Room as RoomState, Tier } from '../../../packages/contracts/index.ts'
import type { Clock } from './clock.ts'
import { MindBrain } from './mind-bot.ts'
import type { BotEvidence } from './mind-bot.ts'
import type { Guest } from './room.ts'

export const botLevels = ['easy', 'normal', 'hard'] as const
export type BotLevel = typeof botLevels[number]
export const isBotLevel = (v: unknown): v is BotLevel => (botLevels as readonly unknown[]).includes(v)
export const isBot = (playerId: string) => playerId.startsWith('bot:')

/** Chance of solving each tier, and when, as a share of the question time. */
const skills: Record<BotLevel, { solves: Record<Tier, number>; from: number; to: number }> = {
  easy: { solves: { easy: 0.5, medium: 0.3, hard: 0.1 }, from: 0.4, to: 0.9 },
  normal: { solves: { easy: 0.75, medium: 0.5, hard: 0.25 }, from: 0.25, to: 0.75 },
  hard: { solves: { easy: 0.95, medium: 0.8, hard: 0.55 }, from: 0.12, to: 0.45 }
}
/** When the bot will answer this question, in ms after the start, or null if it does not know. */
export const botPlan = (level: BotLevel, tier: Tier, durationMs: number, random: () => number = Math.random): number | null => {
  const s = skills[level]
  return random() < s.solves[tier] ? Math.round(durationMs * (s.from + random() * (s.to - s.from))) : null
}

type Seat = {
  send(id: string, c: Command): void
  /** An accepted answer for the current question. */
  links?(id: string): string[] | undefined
  solution(id: string): string | undefined
  /** Mind Games: only the pictures this seat can see. */
  evidence?(id: string): BotEvidence | undefined
}
export class BotPlayer {
  readonly guest: Guest
  private readonly level: BotLevel
  private readonly clock: Clock
  private readonly seat: Seat
  private plan: { instanceId: string; at: number | null } | null = null
  private cancel: (() => void) | null = null
  private readonly brain: MindBrain

  constructor(level: BotLevel, clock: Clock, seat: Seat) {
    this.level = level; this.clock = clock; this.seat = seat; this.brain = new MindBrain(level)
    this.guest = { id: `bot:${randomUUID()}`, name: `${level[0]!.toUpperCase()}${level.slice(1)} bot`, avatarId: 'bot' }
  }
  /** Each snapshot replaces the previous intention, so the bot never acts on an old state. */
  see(room: RoomState) {
    this.stop()
    const me = room.players.find(p => p.id === this.guest.id), q = room.question
    if (!me) return
    const soon = (ms: number, c: Command) => this.after(ms, () => this.seat.send(me.id, c))
    if (room.phase === 'lobby') { if (!me.ready && room.players.length > 1) soon(150, { type: 'ready', ready: true, revision: room.revision }); return }
    if (!room.matchId) return
    if (room.phase === 'results' || room.phase === 'cancelled') { if (!me.ready) soon(900, { type: 'rematch', matchId: room.matchId }); return }
    if (room.phase === 'wager') { if (!me.locked) soon(1200, { type: 'wager', matchId: room.matchId, amount: 0 }); return }
    if (!q || me.eliminated) return
    const target = { matchId: room.matchId, instanceId: q.instanceId }
    if (room.phase === 'preparing') return soon(50, { type: 'prepared', hashes: q.assets.map(a => a.hash), ...target })
    if (room.phase !== 'active' || me.locked) return
    if (room.mind) return this.investigate(room)
    if (this.plan?.instanceId !== q.instanceId) this.plan = { instanceId: q.instanceId, at: botPlan(this.level, q.tier, q.durationMs) }
    if (this.plan.at !== null) {
      this.after(room.startAt! + this.plan.at - this.clock.now(), () => {
        const selectedId = this.seat.solution(me.id)
        const links = this.seat.links?.(me.id)
        if (selectedId) this.seat.send(me.id, { type: 'guess', selectedId, ...(links ? { links } : {}), ...target })
      })
    } else if (room.players.every(p => p.id === me.id || p.locked || p.eliminated)) soon(800, { type: 'pass', ...target }) // nobody waits for a bot that is stuck
  }
  /** Looks again every moment until it answers, or until a new snapshot replaces this one. */
  private investigate(room: RoomState) {
    const me = this.guest.id, q = room.question!, target = { matchId: room.matchId!, instanceId: q.instanceId }, mine = room.players.find(p => p.id === me)!, rival = room.players.find(p => p.id !== me)
    const evidence = this.seat.evidence?.(me), t = this.clock.now() - room.startAt!
    if (!evidence || t >= q.durationMs) return
    const move = this.brain.decide({ view: room.mind!, evidence, tier: q.tier, base: q.base, durationMs: q.durationMs, t, margin: mine.score - (rival?.score ?? 0), left: room.rules.count - q.number + 1 })
    if (move.do === 'guess') { const selectedId = this.seat.solution(me); if (selectedId) this.after(0, () => this.seat.send(me, { type: 'guess', selectedId, ...target })); return }
    if (move.do === 'buy') return this.after(0, () => { this.after(500, () => this.investigate(room)); this.seat.send(me, { type: 'investigate', slot: move.slot, private: move.private, ...target }) })
    this.after(Math.max(20, move.ms), () => this.investigate(room))
  }
  private after(ms: number, run: () => void) { this.cancel = this.clock.after(ms, () => { this.cancel = null; run() }) }
  stop() { this.cancel?.(); this.cancel = null }
}
