// Mind Games: one question's evidence, purchases and scoring. Pure: every time is in ms since the question started, passed in by the room.
import type { EvidenceCategory, EvidenceClue, EvidenceEvent, MindAward, MindReveal, MindRoundPlayer, MindView, Opened, Sealed } from '../../../packages/contracts/aniq-mind-v1.ts'
import { affordable, guessPause, mindAward, mindCosts, mindDecay, mindRules, shareAt } from '../../../packages/rules/mind.ts'

/** One picture of a set, with the sealed copy players download before they may see it. */
export type Exhibit = { asset: string; hash: string; width: number; height: number; category: EvidenceCategory; /** How much it gives away to someone who knows the show, 0 to 100. */ strength: number; about: string; sealed: Sealed; opened: Opened }
type Clue = Exhibit & { slot: number; cost: number; publicAt: number | null; by: 'auto' | 'purchase' | null; buyers: string[]; pending: { until: number; ids: string[] } | null; mine: Map<string, number> }
type Side = {
  id: string; open: number; hidden: number; boughtAt: number; privateLeft: number; privateTotal: number; privateUsed: number
  wrongs: number; guessAt: number; award: MindAward | null; seen: number; assisted: boolean
  purchases: { slot: number; cost: number; private: boolean; atMs: number }[]
}
export type Refusal = { code: string; message: string; retryable: boolean }
const no = (code: string, message: string, retryable = false): Refusal => ({ code, message, retryable })

export class MindRound {
  readonly kind: MindView['kind']
  readonly base: number
  readonly durationMs: number
  readonly opening: Exhibit
  readonly decay: { atMs: number; share: number }[]
  private readonly clues: Clue[]
  private readonly sides: Map<string, Side>
  private readonly instanceId: string
  private readonly events: EvidenceEvent[] = []
  /** How many of the scheduled reveals have happened. */
  private step = 0

  constructor(o: { instanceId: string; kind: MindView['kind']; base: number; durationMs: number; exhibits: Exhibit[]; players: { id: string; left: number; total: number }[] }) {
    this.instanceId = o.instanceId; this.kind = o.kind; this.base = o.base; this.durationMs = o.durationMs
    this.opening = o.exhibits[0]!
    const costs = mindCosts(o.base, o.exhibits.length - 1)
    this.clues = o.exhibits.slice(1).map((e, i) => ({ ...e, slot: i + 1, cost: costs[i]!, publicAt: null, by: null, buyers: [], pending: null, mine: new Map() }))
    this.decay = mindDecay(o.durationMs)
    this.sides = new Map(o.players.map(p => [p.id, { id: p.id, open: 0, hidden: 0, boughtAt: -Infinity, privateLeft: p.left, privateTotal: p.total, privateUsed: 0, wrongs: 0, guessAt: 0, award: null, seen: 0, assisted: false, purchases: [] }]))
  }

  // ---- time ----
  /** When something next happens by itself. */
  due(): number | null {
    const at = [...this.clues.flatMap(c => c.pending?.until ?? []), ...this.decay.slice(this.step + 1, this.step + 2).map(d => d.atMs)]
    return at.length ? Math.min(...at) : null
  }
  /** Applies every reveal due by `t`, in the order it was due. True when anything changed. */
  advance(t: number): boolean {
    let changed = false
    for (let at = this.due(); at !== null && at <= t; at = this.due()) {
      changed = true
      const bought = this.clues.find(c => c.pending && c.pending.until <= at)
      if (bought) this.publish(bought)
      else { this.step++; this.automatic(at) }
    }
    return changed
  }
  private publish(c: Clue) {
    const { until, ids } = c.pending!, cost = Math.ceil(c.cost / ids.length)
    c.pending = null; c.publicAt = until; c.by = 'purchase'; c.buyers = ids
    for (const id of ids) {
      const s = this.sides.get(id)!, had = s.purchases.find(p => p.slot === c.slot && !p.private)!
      s.open += cost - had.cost; had.cost = cost // both pressed together, so both pay half
    }
    this.events.push({ type: 'purchase', atMs: until, slot: c.slot, playerIds: [...ids] })
  }
  /** Opens the weakest clue still locked; the last step opens the decisive one. Never looks at who holds what privately. */
  private automatic(at: number) {
    const locked = this.clues.filter(c => c.publicAt === null && !c.pending), last = this.step === this.decay.length - 1, end = this.clues.at(-1)!
    const c = last ? locked.find(c => c === end) ?? locked[0] : locked.find(c => c !== end)
    if (!c) return
    c.publicAt = at; c.by = 'auto'
    this.events.push({ type: 'auto', atMs: at, slot: c.slot })
  }

  // ---- players ----
  /** `t`: when it arrived. `pressed`: when the player pressed, network delay taken off. `extra`: delay still owed to the rival. */
  buy(id: string, slot: number, hidden: boolean, t: number, pressed: number, extra = 0): Refusal | null {
    const s = this.sides.get(id)!, c = this.clues[slot - 1]
    if (this.kind === 'sudden_death') return no('no_purchases', 'Nothing can be bought in Sudden Death')
    if (!c) return no('unknown_clue', 'There is no such clue')
    if (s.award) return no('already_solved', 'You have already solved this one')
    if (c.publicAt !== null) return no('already_open', 'That clue is already open')
    if (c.mine.has(id)) return no('already_yours', 'You can already see that clue')
    if (c.pending?.ids.includes(id)) return no('already_yours', 'That clue is already opening')
    if (hidden && s.privateLeft < 1) return no('no_private_left', 'No Private Investigations left')
    if (hidden && c.slot === this.clues.length) return no('decisive_is_public', 'Decisive evidence cannot be investigated privately')
    if (hidden && c.pending) return no('already_open', 'That clue is opening for everyone')
    if (t < s.boughtAt + mindRules.gapMs) return no('too_soon', 'Wait a moment before the next clue', true)
    if (!affordable(this.base, shareAt(this.decay, pressed), s.open + s.hidden, c.cost)) return no('too_expensive', 'Your reward no longer covers that clue')
    s.boughtAt = t
    s.purchases.push({ slot, cost: c.cost, private: hidden, atMs: Math.round(pressed) })
    if (hidden) {
      s.hidden += c.cost; s.privateLeft--; s.privateUsed++
      c.mine.set(id, t)
      this.events.push({ type: 'private', atMs: Math.round(t), playerId: id })
      return null
    }
    s.open += c.cost
    if (c.pending) c.pending.ids.push(id); else c.pending = { until: t + mindRules.windowMs + extra, ids: [id] }
    return null
  }
  /** How long this player must still wait before another guess counts, in ms. */
  pause(id: string, t: number) { return Math.max(0, this.sides.get(id)!.guessAt - t) }
  wrong(id: string, t: number) { const s = this.sides.get(id)!; s.wrongs++; s.guessAt = t + guessPause(s.wrongs) }
  right(id: string, elapsed: number, t: number): MindAward {
    const s = this.sides.get(id)!, others = [...this.sides.values()].filter(o => o !== s && o.award)
    const seen = this.visible(id, t)
    s.seen = seen.length
    s.assisted = seen.some(c => c.publicAt !== null && c.by === 'purchase' && !c.buyers.includes(id) && !c.mine.has(id))
    // A slow connection can deliver the earlier answer second. Whoever pressed first is first; what the other already has stays.
    const first = others.every(o => elapsed <= o.award!.elapsedMs)
    s.award = this.kind === 'sudden_death' ? { elapsedMs: Math.round(elapsed), share: 1, base: 0, spent: 0, refund: 0, finder: 0, speed: 0, total: 0 }
      : mindAward({ base: this.base, durationMs: this.durationMs, open: s.open, hidden: s.hidden, first }, elapsed)
    this.events.push({ type: 'locked_in', atMs: Math.round(t), playerId: id })
    return s.award
  }
  award(id: string) { return this.sides.get(id)?.award ?? null }
  cluesSeen(id: string) { return this.sides.get(id)?.seen ?? 0 }
  privateLeft(id: string) { return this.sides.get(id)?.privateLeft ?? 0 }
  /** Everyone who solved a Sudden Death question close enough to the first to share it. */
  firsts(): string[] {
    const solved = [...this.sides.values()].filter(s => s.award), best = Math.min(...solved.map(s => s.award!.elapsedMs))
    return solved.filter(s => s.award!.elapsedMs - best <= mindRules.suddenTieMs).map(s => s.id)
  }
  private visible(id: string, t: number) { return this.clues.filter(c => (c.publicAt !== null && c.publicAt <= t) || c.mine.has(id)) }
  /** What this seat can see right now, for computer rivals. The same pictures their view shows, never more. */
  sees(id: string) { return [{ slot: 0, strength: this.opening.strength }, ...this.clues.filter(c => c.publicAt !== null || c.mine.has(id)).map(c => ({ slot: c.slot, strength: c.strength }))] }

  // ---- views ----
  /** Everything one player may know. Pictures are named by their sealed copies, so nothing here identifies a locked one. */
  view(id: string, o: { startAt: number | null; shown: boolean; next: Sealed[] }): MindView {
    const me = this.sides.get(id), rival = [...this.sides.values()].find(s => s.id !== id), at = (t: number) => o.startAt === null || !Number.isFinite(t) ? 0 : Math.round(o.startAt + t)
    return {
      instanceId: this.instanceId, kind: this.kind, opening: { category: this.opening.category, sealed: this.opening.sealed, ...(o.shown ? { picture: this.opening.opened } : {}) },
      clues: this.clues.map((c): EvidenceClue => {
        const own = c.mine.get(id), open = c.publicAt !== null
        return {
          slot: c.slot, category: c.category, decisive: c.slot === this.clues.length, cost: c.cost, sealed: c.sealed,
          state: open ? 'public' : own !== undefined ? 'private' : c.pending?.ids.includes(id) ? 'opening' : 'locked',
          ...(open || own !== undefined ? { picture: c.opened, atMs: Math.round(own ?? c.publicAt!) } : {}), ...(open ? { by: c.by!, ...(c.buyers.length ? { buyers: [...c.buyers] } : {}) } : {})
        }
      }),
      decay: this.decay,
      you: { spent: me ? me.open + me.hidden : 0, privateLeft: me?.privateLeft ?? 0, privateTotal: me?.privateTotal ?? 0, wrongs: me?.wrongs ?? 0, guessAt: me?.guessAt ? at(me.guessAt) : 0, buyAt: me && Number.isFinite(me.boughtAt) ? at(me.boughtAt + mindRules.gapMs) : 0, award: me?.award ?? null },
      // A purchase still inside its window is not public yet, so neither is its price.
      rival: rival ? { spent: rival.purchases.filter(p => !p.private && !this.clues[p.slot - 1]!.pending).reduce((n, p) => n + p.cost, 0), privateUsed: rival.privateUsed, privateLeft: rival.privateLeft, locked: !!rival.award } : null,
      events: this.events.map(e => ({ ...e })), next: o.next
    }
  }
  result(): MindReveal {
    const end = this.durationMs
    return {
      kind: this.kind, events: this.events.map(e => ({ ...e })),
      pictures: [this.opening, ...this.clues].map((e, slot) => ({ slot, category: e.category, about: e.about, asset: { id: e.hash.slice(0, 16), url: `/assets/${e.hash}.webp`, width: e.width, height: e.height, hash: e.hash } })),
      players: [...this.sides.values()].map((s): MindRoundPlayer => ({
        playerId: s.id, purchases: s.purchases.map(p => ({ ...p })), spent: s.open + s.hidden, cluesSeen: s.award ? s.seen : this.visible(s.id, end).length, wrongs: s.wrongs, award: s.award,
        retained: s.award && this.kind !== 'sudden_death' ? Math.round((s.award.base + s.award.finder) / this.base * 1000) / 1000 : null, assisted: s.assisted
      }))
    }
  }
}
