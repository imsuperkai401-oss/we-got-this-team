// Plays Mind Games strategies against each other with the real scoring rules, to look for a strategy that always wins.
// node tests/tools/mind-balance.ts [rounds]     The people are a model, so read the direction of a result, not its decimals.
import { affordable, mindAward, mindCosts, mindDecay, mindRules, shareAt } from '../../packages/rules/mind.ts'
import type { MindRules } from '../../packages/rules/mind.ts'

type Look = { t: number; base: number; share: number; nextStep: number | null; spent: number; open: boolean[]; mine: boolean[]; costs: number[]; privates: number; heard: number; /** The feeling of almost having it, 0 to 1. Real but unreliable. */ close: number }
/** Returns the clue to buy now, if any. Decides four times a second, from what a player could really see. */
type Plan = (s: Look, r: () => number) => { slot: number; private: boolean } | null
const cheapest = (s: Look, below = 5) => s.open.findIndex((o, i) => !o && !s.mine[i] && i < below)
const buy = (slot: number, hidden = false) => slot < 0 ? null : { slot, private: hidden }
export const plans: Record<string, Plan> = {
  never: () => null,
  patient: s => s.t >= 5_500 && s.t < 6_000 || s.t >= 13_000 && s.t < 13_500 ? buy(cheapest(s)) : null,
  early: s => s.t >= 2_500 && s.t < 3_000 ? buy(cheapest(s)) : null,
  analytic: s => s.nextStep !== null && s.t - s.heard > 2_500 && s.nextStep - s.t > 3_000 && s.costs[cheapest(s, 4)]! <= s.base * 0.12 ? buy(cheapest(s, 4)) : null,
  rush: s => s.t - s.heard > 2_000 ? buy(cheapest(s)) : null,
  decisive: s => s.t >= 1_500 && !s.open[4] ? buy(4) : null,
  private: s => s.privates > 0 && s.t >= 3_000 && s.t < 4_000 ? buy(s.open.findIndex((o, i) => !o && !s.mine[i] && i >= 1 && i < 4), true) : null,
  hunch: s => s.close > 0.72 && s.t - s.heard > 1_500 ? buy(cheapest(s, 4)) : null,
  secret: s => s.close > 0.72 && s.privates > 0 && s.t > 1_500 ? buy(s.open.findIndex((o, i) => !o && !s.mine[i] && i >= 1 && i < 4), true) : null,
  everything: s => buy(cheapest(s))
}
const random = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 2 ** 32 }
/** How much each picture tells, opening first. Someone knows the answer once what they have seen passes their own threshold. */
const tells = [0.2, 0.1, 0.12, 0.13, 0.15, 0.2]

export const duel = (a: Plan, b: Plan, r: () => number, rules: MindRules = mindRules, skill: [number, number] = [0, 0], privates: [number, number] = [1, 1]) => {
  const base = 150, D = rules.durationMs, decay = mindDecay(D), costs = mindCosts(base, 5), shared = r()
  const p = [a, b].map((plan, i) => ({ plan, need: 0.55 * shared + 0.45 * r() + 0.02 - skill[i]!, mood: (r() - 0.5) * 0.3, pace: 900 + r() * 2_200, mine: Array(5).fill(false) as boolean[], openPaid: 0, hidden: 0, knows: null as number | null, points: 0, bought: -1e9, done: false, privates: privates[i]!, used: 0 }))
  const open = Array(5).fill(false) as boolean[]; let heard = 0
  for (let t = 0; t < D; t += 250) {
    if (decay.some(d => d.atMs && d.atMs > t - 250 && d.atMs <= t)) { const last = t >= decay.at(-1)!.atMs, i = last && !open[4] ? 4 : open.findIndex((o, k) => !o && k < 4); if (i >= 0) { open[i] = true; heard = t } }
    const asks = p.map(x => x.done || t - x.bought < rules.gapMs ? null : x.plan({ t, base, share: shareAt(decay, t), nextStep: decay.find(d => d.atMs > t)?.atMs ?? null, spent: x.openPaid + x.hidden, open, mine: x.mine, costs, privates: x.privates, heard, close: Math.max(0, 1 - Math.max(0, x.need - tells[0]! - open.reduce((n, o, k) => n + (o || x.mine[k] ? tells[k + 1]! : 0), 0)) * 2.2 + x.mood) }, r))
    const fits = asks.map((k, i) => k && affordable(base, shareAt(decay, t), p[i]!.openPaid + p[i]!.hidden, costs[k.slot]!, rules) ? k : null)
    fits.forEach((k, i) => { if (!k) return; const x = p[i]!, y = fits[1 - i]; x.bought = t
      if (k.private) { x.privates--; x.used++; x.hidden += costs[k.slot]!; x.mine[k.slot] = true; return }
      x.openPaid += y && !y.private && y.slot === k.slot ? Math.ceil(costs[k.slot]! / 2) : costs[k.slot]!; heard = t })
    for (const k of fits) if (k && !k.private) open[k.slot] = true
    for (const i of r() < 0.5 ? [0, 1] : [1, 0]) { const x = p[i]!
      const seen = tells[0]! + open.reduce((n, o, k) => n + (o || x.mine[k] ? tells[k + 1]! : 0), 0)
      if (x.knows === null && seen >= x.need) x.knows = t + x.pace
      if (!x.done && x.knows !== null && t >= x.knows) { x.done = true; x.points = mindAward({ base, durationMs: D, open: x.openPaid, hidden: x.hidden, first: !p[1 - i]!.done }, t, rules).total }
    }
  }
  return p.map(x => x.points) as [number, number]
}
/** Average points per question of the row strategy minus the column strategy. */
export const table = (names: string[], n: number, rules: MindRules = mindRules) => { const m = names.map(() => names.map(() => 0)); names.forEach((a, i) => names.forEach((b, j) => {
  if (j <= i) return
  const r = random(7); let sum = 0
  for (let k = 0; k < n; k++) { const [x, y] = duel(plans[a]!, plans[b]!, r, rules, [0, 0], k % 8 ? [0, 0] : [1, 1]); sum += x - y }
  m[i]![j] = sum / n; m[j]![i] = -sum / n
})); return m }
/** The mix nobody can improve on, found by letting both sides keep learning. */
export const settle = (m: number[][]) => { const n = m.length, w = Array(n).fill(1 / n) as number[]
  for (let k = 0; k < 20_000; k++) { const gain = m.map(row => row.reduce((s, v, j) => s + v * w[j]!, 0)), best = gain.indexOf(Math.max(...gain)); for (let i = 0; i < n; i++) w[i] = w[i]! * (1 - 1 / (k + n)) + (i === best ? 1 / (k + n) : 0) } return w }

if (import.meta.main) {
  const n = Number(process.argv[2] ?? 2_000), names = Object.keys(plans), full = process.argv[4] === 'full'
  for (const spec of (process.argv[3] ?? '0:0:0,1:0.05:2000').split(',')) {
    const [lead, finder, gapMs] = spec.split(':').map(Number) as [number, number, number], m = table(names, n, { ...mindRules, lead, finder, gapMs }), w = settle(m)
    console.log(`refund ${lead * 100}% + finder ${finder * 100}% gap ${gapMs}: stable mix ${w.map((x, i) => x > 0.02 ? `${names[i]} ${Math.round(x * 100)}%` : '').filter(Boolean).join(', ')} | against a mixed field: ${m.map((r, i) => `${names[i]} ${(r.reduce((a, b) => a + b, 0) / r.length).toFixed(1)}`).join(' ')}`)
    if (full) { console.log(''.padEnd(11), names.map(x => x.slice(0, 8).padStart(9)).join('')); m.forEach((row, i) => console.log(names[i]!.padEnd(11), row.map(v => v.toFixed(1).padStart(9)).join(''))) }
  }
}
