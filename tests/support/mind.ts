// Mind Games on the virtual clock. Players see only their own copy; `hidden` is the one place that looks up answers.
import type { MindView, Room as State, Rules } from '../../packages/contracts/index.ts'
import { duel } from '../../packages/contracts/index.ts'
import type { BotLevel } from '../../apps/server/src/bot.ts'
import { MindBrain } from '../../apps/server/src/mind-bot.ts'
import { seeded } from '../../apps/server/src/deck.ts'
import type { Bundle } from '../../apps/server/src/content.ts'
import { World } from './world.ts'

export const mindRulesFor = (count: number): Rules => ({ ...duel, mode: 'mindgames', count, boss: true })
export class MindWorld extends World {
  constructor(count: number, rules: Partial<Rules> = {}, _seed = '', bundle?: Bundle) { super(['a', 'b'], { ...mindRulesFor(count), ...rules }, bundle ? { bundle } : {}) }
  go() { this.start(); this.open() }
  /** The last snapshot this player was sent. */
  seen(id: string): State { const m = this.inbox.get(id)!.filter(m => m.type === 'snapshot').at(-1)!; return (m as { room: State }).room }
  mind(id: string): MindView { return this.seen(id).mind! }
  hidden() {
    const q = this.room['match']!.live!.card.question
    return { id: q.id, answer: q.answer, animeId: q.animeId, assets: q.exhibits!.evidence.map(e => this.bundle.assets.get(e.asset)!), about: q.exhibits!.evidence.map(e => e.about) }
  }
  buy(id: string, slot: number, hidden = false) { return this.send(id, { type: 'investigate', slot, private: hidden, ...this.target }) }
  solve(id: string) { return this.send(id, { type: 'guess', selectedId: this.hidden().animeId, ...this.target }) }
  miss(id: string) { const right = this.room['match']!.live!.card.question.acceptedIds; return this.send(id, { type: 'guess', selectedId: this.bundle.catalogues.anime!.entries.find(e => !right.includes(e.id))!.id, ...this.target }) }
  /** Two computer rivals play a whole match through the ordinary commands. */
  bots(levels: [BotLevel, BotLevel], seed: string) {
    const random = seeded(seed), brains = new Map(['a', 'b'].map((id, i) => [id, new MindBrain(levels[i]!, random)])); let bought = 0, privates = 0
    this.start()
    for (let guard = 0; guard < 40 && this.state.phase !== 'results'; guard++) {
      this.open()
      while (this.state.phase === 'active') {
        for (const [id, brain] of brains) {
          const s = this.seen(id), me = s.players.find(p => p.id === id)!, evidence = this.room.evidenceFor(id)
          if (s.phase !== 'active' || me.locked || !evidence || !s.mind) continue
          const move = brain.decide({ view: s.mind, evidence, tier: s.question!.tier, base: s.question!.base, durationMs: s.question!.durationMs, t: this.clock.now() - s.startAt!, margin: me.score - s.players.find(p => p.id !== id)!.score, left: s.rules.count - s.question!.number + 1 })
          if (move.do === 'guess') this.solve(id); else if (move.do === 'buy' && this.buy(id, move.slot, move.private) === 'ok') { bought++; if (move.private) privates++ }
        }
        this.clock.advance(200)
      }
      if (this.state.phase === 'reveal') this.next()
    }
    const [a, b] = this.state.players
    return { winner: this.state.winnerIds.length === 1 ? this.state.winnerIds[0] : null, bought, privates, lowest: Math.min(a!.score, b!.score), scores: [a!.score, b!.score] as const }
  }
}
