// Pure deck planning. Same input and seed always gives the same deck.
import { challenge, lateOnly } from './challenge.ts'
import { createHash } from 'node:crypto'
import type { Mode, Rules, Tier } from '../../../packages/contracts/index.ts'
import type { Bundle, LiveQuestion } from './content.ts'
import { categories, presentationAssets, questionAssets, visualCategories } from './content-schema.ts'
import type { Presentation } from './content-schema.ts'

export type Card = { question: LiveQuestion; presentation: Presentation; links?: string[] }
export type Deck = { cards: Card[]; reserves: Card[]; boss: Card | null; bossReserves: Card[] }
export type PlanInput = {
  bundle: Bundle; rules: Rules; excluded: ReadonlySet<string>; seed: string
  /** Frames seen in the last three rounds. Avoided when possible. */
  recent?: ReadonlySet<string>
  tiers?: (Tier | undefined)[]
  /** Subjects that must be in the deck, for Revenge. */
  required?: LiveQuestion[]
  count?: number
}

/** mulberry32 seeded from a string hash. */
export const seeded = (seed: string) => {
  let a = createHash('sha256').update(seed).digest().readUInt32LE(0)
  return () => {
    a = a + 0x6d2b79f5 | 0
    let t = Math.imul(a ^ a >>> 15, 1 | a)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) / 2 ** 32
  }
}

export const presentationsFor = (q: LiveQuestion, rules: Pick<Rules, 'mode' | 'hints'>): Presentation[] => {
  const fits = q.presentations.filter(p => !p.tiers || p.tiers.includes(q.tier))
  if (rules.mode === 'memory') return fits.filter(p => p.kind === 'still').map(flash)
  if (rules.mode === 'dna') return fits.filter(p => p.kind === 'dna')
  if (rules.mode === 'connect') return fits.filter(p => p.kind === 'connect')
  // hints:false means a static match: nothing that changes or depends on reveals.
  return rules.hints ? fits : fits.filter(p => p.kind === 'still')
}
const flash = (p: Presentation): Presentation => {
  const { assetIds } = p.stages[0]!
  return {
    ...p, id: `${p.id}-flash`, notes: ['1 second', '2 seconds', 'stays'],
    stages: [
      { atMs: 0, assetIds, effect: 'flash', visibleMs: 1000 },
      { atMs: 7000, assetIds, effect: 'flash', visibleMs: 2000 },
      { atMs: 14000, assetIds, effect: 'still' }
    ]
  }
}

const allowed: Partial<Record<Mode, (q: LiveQuestion, r: Rules) => boolean>> = {
  show: q => q.target === 'anime' && (q.category === 'show'),
  dna: q => q.category === 'dna',
  connect: q => q.category === 'connect',
  memory: q => (visualCategories as readonly string[]).includes(q.category),
  // A selected show's own title would give the answer away.
  focus: (q, r) => q.animeId === r.seriesId && q.target !== 'anime'
}

/** Everything the current rules and everyone's exclusions permit. */
export const eligible = (bundle: Bundle, rules: Rules, excluded: ReadonlySet<string>): LiveQuestion[] =>
  bundle.questions.filter(q =>
    !(q.category === 'scenes' && (q.id.endsWith('-c') || lateOnly.has(q.presentations[0]!.stages[0]!.assetIds[0]!))) &&
    !q.spoilerScope.some(s => excluded.has(s)) && !excluded.has(q.franchise) &&
    (rules.difficulty === 'mixed' || rules.mode === 'tower' || q.tier === rules.difficulty) &&
    (!rules.genres.length || rules.genres.some(g => q.genres.includes(g))) &&
    (!rules.categories.length || rules.categories.includes(q.category)) &&
    (!rules.seriesId || q.animeId === rules.seriesId) &&
    (allowed[rules.mode]?.(q, rules) ?? true) && presentationsFor(q, rules).length > 0)

export const knownCategory = (c: string) => (categories as readonly string[]).includes(c)

/** All frames and near-duplicate families of a question, including hidden stages and other effects. */
export const footprint = (bundle: Bundle, q: LiveQuestion): string[] => [...new Set(questionAssets(q).flatMap(id => {
  const a = bundle.assets.get(id)!
  return ['f:' + a.frameId, 'y:' + (a.family ?? a.frameId)]
}))]

/** Mixed Arcade and other ramps: rising difficulty across the deck. */
const ramp = (n: number): Tier[] => Array.from({ length: n }, (_, i) => i < n * 3 / 8 ? 'easy' : i < n * 6 / 8 ? 'medium' : 'hard')
export const towerTiers: Tier[] = ['easy', 'easy', 'easy', 'medium', 'medium', 'medium', 'medium', 'hard', 'hard', 'hard']

export const planDeck = (input: PlanInput): Deck => {
  const { bundle, rules, seed } = input
  const random = seeded(seed), recent = input.recent ?? new Set<string>()
  const pool = eligible(bundle, rules, input.excluded)
  const bosses = !(rules.boss || rules.mode === 'tower') ? [] // a boss is genuinely hard even in an easy match
    : eligible(bundle, { ...rules, difficulty: 'mixed' }, input.excluded).filter(q => q.boss && q.tier === 'hard')
  const every = [...new Set([...pool, ...bosses])].sort((a, b) => a.id < b.id ? -1 : 1)
  const order = new Map(every.map(q => [q.id, random()]))
  const prints = new Map(every.map(q => [q.id, footprint(bundle, q)]))
  const used = new Set<string>(), franchises = new Map<string, number>(), formats = new Map<string, number>()
  const effects = new Map<string, number>(), subjects = new Set<string>(), picked = new Set<string>()
  const count = input.count ?? rules.count
  const tiers = input.tiers ?? (rules.difficulty === 'mixed' ? ramp(count) : [])

  const take = (q: LiveQuestion, plain = false): Card => {
    picked.add(q.id)
    for (const f of prints.get(q.id) ?? footprint(bundle, q)) used.add(f)
    franchises.set(q.franchise, (franchises.get(q.franchise) ?? 0) + 1)
    formats.set(q.category, (formats.get(q.category) ?? 0) + 1)
    subjects.add(`${q.target}:${q.subjectId}:${q.category}`)
    const fits = presentationsFor(q, rules)
    const staged = fits.filter(p => p.kind !== 'still')
    const options = rules.hints && staged.length && ['cast','scenes'].includes(q.category) ? staged : fits
    // A given effect appears at most twice when feasible; plain images stay in the mix.
    const fresh = options.filter(p => (effects.get(p.kind) ?? 0) < 2)
    const from = plain ? options.filter(p => p.kind === 'still') : fresh
    const list = from.length ? from : options.filter(p => p.kind === 'still').length ? options.filter(p => p.kind === 'still') : options
    const presentation = list[Math.floor(random() * list.length)]!
    if (presentation.kind !== 'still') effects.set(presentation.kind, (effects.get(presentation.kind) ?? 0) + 1)
    return { question: q, presentation: rules.mode === 'connect' ? presentation : challenge(q, presentation, rules, random) }
  }
  const next = (tier?: Tier, only: (q: LiveQuestion) => boolean = () => true, from = pool): LiveQuestion | undefined => {
    let best: LiveQuestion | undefined, low = Infinity
    for (const q of from) {
      if (picked.has(q.id) || !only(q)) continue
      const marks = prints.get(q.id)!
      if (marks.some(m => used.has(m))) continue // never repeat a source frame, hidden stages included
      const cost = (franchises.get(q.franchise) ?? 0) * 40 + (formats.get(q.category) ?? 0) * 12 + ((formats.get(q.category) ?? 0) >= 2 ? 30 : 0) +
        (marks.some(m => recent.has(m)) ? 100 : 0) + (tier && q.tier !== tier ? 60 : 0) +
        (subjects.has(`${q.target}:${q.subjectId}:${q.category}`) ? 25 : 0) + order.get(q.id)! * 10
      if (cost < low) { low = cost; best = q }
    }
    return best
  }

  // Bosses are set aside first so the regular deck cannot spend them.
  let boss: Card | null = null
  const bossReserves: Card[] = []
  if (bosses.length) {
    const q = next('hard', undefined, bosses)
    if (q) boss = take(q)
    const r = boss && next('hard', undefined, bosses)
    if (r) bossReserves.push(take(r))
    for (const m of [formats, franchises]) m.clear()
    effects.clear()
  }
  const cards: Card[] = []
  for (const q of input.required ?? []) {
    if (cards.length < count && !picked.has(q.id) && !footprint(bundle, q).some(m => used.has(m))) cards.push(take(q))
  }
  while (cards.length < count) {
    const q = next(tiers[cards.length], q => !q.boss || !(rules.boss || rules.mode === 'tower')) ?? next(tiers[cards.length])
    if (!q) break // shorten an exhausted deck before duplicating anything
    cards.push(take(q))
  }
  if (input.required?.length) shuffle(cards, random)
  const reserves: Card[] = []
  // Two spares of every difficulty in the deck, so a replacement is worth the same as the picture it replaces.
  const spare = [...new Set(cards.map(c => c.question.tier))]
  while (reserves.length < 9) { const q = next(spare[reserves.length % spare.length]); if (!q) break; reserves.push(take(q)) }
  if (rules.mode === 'connect') {
    const donors = eligible(
      bundle,
      { ...rules, mode: 'show', difficulty: 'mixed', categories: [] },
      input.excluded,
    )
    const candidates = [...eligible(bundle, { ...rules, difficulty: 'mixed' }, input.excluded), ...donors]
    // Reserve targets before spending any distractors. In a small catalogue,
    // release spares first, then shorten the deck rather than repeat pictures.
    const blocked = new Set<string>()
    const groups = candidates
      .filter((q) => !q.options && questionAssets(q).length === 3)
      .map((q) => ({ q, marks: footprint(bundle, q) }))
    const wide = (q: LiveQuestion) => questionAssets(q).every((id) => bundle.assets.get(id)!.width / bundle.assets.get(id)!.height > 1.55)
    const build = (c: Card): Card[] => {
      const q = c.question
      const chosen = [q]
      const rank = groups
        .filter((g) => !g.marks.some((f) => blocked.has(f)))
        .map((g) => ({
          ...g,
          cost:
            (g.marks.some((f) => recent.has(f)) ? 100 : 0) +
            (q.tier === g.q.tier ? 0 : 30) +
            // Older shows have black bars at the sides; a lone one could be found without knowing it.
            (wide(q) === wide(g.q) ? 0 : 60) +
            (q.genres.some((x) => g.q.genres.includes(x)) ? 0 : 10) +
            (targets.some((c) => c.question.animeId === g.q.animeId) ? 50 : 0) +
            random(),
        }))
        .sort((a, b) => a.cost - b.cost)
      for (const g of rank) {
        if (
          chosen.some(
            (x) =>
              x.franchise === g.q.franchise ||
              x.animeId === g.q.animeId ||
              x.acceptedIds.some((id) => g.q.acceptedIds.includes(id)),
          )
        )
          continue
        chosen.push(g.q)
        if (chosen.length === 4) break
      }
      if (chosen.length !== 4) return []
      const [links, b, d, e] = chosen.map((x) => {
        const ids = questionAssets(x)
        shuffle(ids, random)
        return ids
      }) as [string[], string[], string[], string[]]
      // Every two rows have a second plausible intersection. Only the
      // intersection of all three identifies the solution.
      const pairs = [
        [b[0]!, d[0]!],
        [b[1]!, e[0]!],
        [d[1]!, e[1]!],
      ]
      shuffle(pairs, random)
      const rows = pairs.map((pair, i) => {
        const row = [links[i]!, ...pair]
        shuffle(row, random)
        return row
      })
      const presentation: Presentation = {
        ...c.presentation,
        notes: ['One from each row'],
        stages: [{ atMs: 0, effect: 'still', assetIds: rows.flat() }],
      }
      const key = rows.map((row, i) => row.indexOf(links[i]!) + 1).join(' / ')
      const question = {
        ...q,
        prompt: 'Pick one per row. Name their anime.',
        explanation: q.explanation + ' · Columns ' + key,
        presentations: [presentation],
      }
      for (const f of footprint(bundle, question)) blocked.add(f)
      return [{ question, presentation, links }]
    }
    const targets = [...cards, ...(boss ? [boss] : []), ...reserves, ...bossReserves]
    // Protect regular and boss targets. Release reserves when supply is tight.
    const capacity = new Set(groups.map((g) => g.q.franchise)).size
    const protect = targets.slice(0, Math.max(1, Math.floor(capacity / 4)))
    for (const c of protect) for (const f of footprint(bundle, c.question)) blocked.add(f)
    const grid = (c: Card) =>
      protect.includes(c) || !footprint(bundle, c.question).some((f) => blocked.has(f)) ? build(c) : []
    const regular = cards.flatMap(grid)
    const final = boss ? (grid(boss)[0] ?? null) : null
    return {
      cards: regular,
      boss: final,
      reserves: reserves.flatMap(grid),
      bossReserves: bossReserves.flatMap(grid),
    }
  }
  return { cards, reserves, boss, bossReserves }
}

export const shuffle = <T>(xs: T[], random: () => number) => {
  for (let i = xs.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [xs[i], xs[j]] = [xs[j]!, xs[i]!] }
}
export const cardAssets = (c: Card) => presentationAssets(c.presentation)
/** Independent of who plays: the daily deck depends only on date and content version. */
export const dailySeed = (date: string, version: string) => `daily:${date}:${version}`
