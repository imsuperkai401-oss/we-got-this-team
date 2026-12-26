// How a computer rival plays Mind Games. It reasons only from its own view: pictures it can see, prices, the clock and the score.
import type { MindView } from '../../../packages/contracts/aniq-mind-v1.ts'
import type { Tier } from '../../../packages/contracts/index.ts'
import { affordable, mindRules, shareAt } from '../../../packages/rules/mind.ts'
import type { BotLevel } from './bot.ts'

export const mindStyles = ['patient', 'aggressive', 'analytical'] as const
export type MindStyle = typeof mindStyles[number]
/** What a rival knows about one question. `sees` holds the pictures open to it, and nothing about the others. */
export type BotEvidence = { sees: { slot: number; strength: number }[]; /** 0: everybody knows the show. 100: hardly anyone does. */ knowledge: number; genres: string[] }
/** `reach`: how obscure a show it still knows. `eye`: how much it gets out of a picture. `think`: ms from recognising to answering. */
const skills: Record<BotLevel, { reach: number; eye: number; think: [number, number] }> = {
  easy: { reach: 34, eye: 0.62, think: [2_600, 5_200] }, normal: { reach: 58, eye: 0.85, think: [1_700, 3_600] }, hard: { reach: 82, eye: 1.05, think: [1_000, 2_200] }
}
const logistic = (x: number) => 1 / (1 + Math.exp(-x))
/** Chance of knowing a show at all, from its popularity, the difficulty and how much of the genre this rival watches. */
export const knowsShow = (level: BotLevel, knowledge: number, tier: Tier, taste: number) => logistic((skills[level].reach + taste - knowledge - { easy: -6, medium: 0, hard: 6 }[tier]) / 11)

type Mind = { instanceId: string; knows: boolean; /** How much evidence it takes this time. */ need: number; pace: number; /** Slots already looked at. */ seen: Set<number>; total: number; answerAt: number | null; settled: number; lapse: number }
export type MindMove = { do: 'guess' } | { do: 'buy'; slot: number; private: boolean } | { do: 'wait'; ms: number }

export class MindBrain {
  readonly style: MindStyle
  private readonly level: BotLevel
  private readonly random: () => number
  private readonly tastes = new Map<string, number>()
  private mind: Mind | null = null
  constructor(level: BotLevel, random: () => number = Math.random, style?: MindStyle) {
    this.level = level; this.random = random; this.style = style ?? mindStyles[Math.floor(random() * mindStyles.length)]!
  }
  /** Each rival likes some genres more than others, for as long as it exists. */
  private taste(genres: string[]) {
    const of = genres.map(g => { if (!this.tastes.has(g)) this.tastes.set(g, (this.random() - 0.5) * 24); return this.tastes.get(g)! })
    return of.length ? of.reduce((a, b) => a + b, 0) / of.length : 0
  }
  decide(s: { view: MindView; evidence: BotEvidence; tier: Tier; base: number; durationMs: number; t: number; /** Own score minus the rival's. */ margin: number; /** Questions still to come, this one included. */ left: number }): MindMove {
    const { view, evidence, t } = s, skill = skills[this.level]
    if (this.mind?.instanceId !== view.instanceId) this.mind = {
      instanceId: view.instanceId, knows: this.random() < knowsShow(this.level, evidence.knowledge, s.tier, this.taste(evidence.genres)),
      need: 45 + this.random() * 95, pace: skill.think[0] + this.random() * (skill.think[1] - skill.think[0]), seen: new Set(), total: 0, answerAt: null, settled: t, lapse: this.random()
    }
    const m = this.mind
    for (const e of evidence.sees) if (!m.seen.has(e.slot)) { m.seen.add(e.slot); m.total += e.strength * skill.eye * (0.75 + this.random() * 0.5); m.settled = t }
    if (m.knows && m.answerAt === null && m.total >= m.need) m.answerAt = Math.max(t, m.settled) + m.pace
    if (m.answerAt !== null) return t >= m.answerAt ? { do: 'guess' } : { do: 'wait', ms: Math.min(400, m.answerAt - t) }
    const wait: MindMove = { do: 'wait', ms: 400 }
    if (view.kind === 'sudden_death' || view.clues.some(c => c.state === 'opening') || t - m.settled < 1_200) return wait
    // It has a feeling about whether it is close, as a person has. The feeling is about itself, not about locked pictures.
    const close = m.knows ? Math.min(1, m.total / m.need) : m.lapse * 0.55
    const locked = view.clues.filter(c => c.state === 'locked' && affordable(s.base, shareAt(view.decay, t), view.you.spent, c.cost)), cheap = locked.find(c => !c.decisive)
    if (!cheap) return wait
    const next = view.decay.find(d => d.atMs > t)?.atMs ?? s.durationMs, behind = s.margin < 0, quiet = t - m.settled
    if (view.you.privateLeft > 0 && !cheap.decisive && this.useful(view, s, close)) return { do: 'buy', slot: (locked.filter(c => !c.decisive).at(1) ?? cheap).slot, private: true }
    const want = this.style === 'patient' ? close > 0.7 && quiet > 4_500 && next - t > 1_500
      : this.style === 'aggressive' ? quiet > 1_800 && (close > 0.35 || behind) && next - t > 700
      : close > 0.5 && quiet > 2_500 && next - t > 3_000 && cheap.cost <= s.base * (behind ? 0.16 : 0.11)
    return want ? { do: 'buy', slot: cheap.slot, private: false } : wait
  }
  /** A Private Investigation is worth most when nearly sure, and is spread over the match rather than hoarded. */
  private useful(view: MindView, s: { t: number; left: number; margin: number }, close: number) {
    const due = view.you.privateLeft / Math.max(1, s.left)
    return s.t > 2_500 && close > (view.kind === 'black_case' || due > 0.4 ? 0.5 : 0.78) && !(view.rival?.locked && s.margin > 0)
  }
}
export const botRules = { skills, gapMs: mindRules.gapMs }
