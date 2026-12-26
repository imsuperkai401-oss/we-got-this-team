// Pure deck planning. Same input and seed always gives the same deck.
import { cluesFor } from './clues.ts'
import { createHash } from 'node:crypto'
import type { Mode, Rules, Tier } from '../../../packages/contracts/index.ts'
import type { Bundle, LiveQuestion } from './content.ts'
import { categories, presentationAssets, questionAssets, visualCategories } from './content-schema.ts'
import type { Presentation } from './content-schema.ts'
import { planMind } from './mind-content.ts'
import { disguise, unlike } from './style.ts'
import type { Style } from './style.ts'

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

/** Difficulty under these rules. Series Focus ranks a show's own characters against each other. */
const tierIn = (q: LiveQuestion, r: Pick<Rules, 'mode'>): Tier => r.mode === 'focus' ? q.focusTier ?? q.tier : q.tier
/** Everything the current rules and everyone's exclusions permit. */
export const eligible = (bundle: Bundle, rules: Rules, excluded: ReadonlySet<string>): LiveQuestion[] =>
  (rules.mode === 'mindgames' ? (bundle.mind ?? []).filter(q => !q.boss) : bundle.questions).filter(q =>
    !(q.category === 'scenes' && q.id.endsWith('-c')) && (!q.modes || q.modes.includes(rules.mode)) &&
    !q.spoilerScope.some(s => excluded.has(s)) && !excluded.has(q.franchise) &&
    (rules.difficulty === 'mixed' || rules.mode === 'tower' || tierIn(q, rules) === rules.difficulty) &&
    (!rules.genres.length || rules.genres.some(g => q.genres.includes(g))) &&
    (!rules.categories.length || rules.categories.includes(q.category)) &&
    (!rules.seriesId || q.animeId === rules.seriesId) &&
    (allowed[rules.mode]?.(q, rules) ?? true) && presentationsFor(q, rules).length > 0)
    .map(q => tierIn(q, rules) === q.tier ? q : { ...q, tier: tierIn(q, rules) })

const levels = ['easy', 'medium', 'hard', 'mixed'] as const
export type Availability = {
  /** Questions that fit these rules, and how many a match would really have. */
  eligible: number; requested: number; deck: number; enough: boolean
  byDifficulty: Record<typeof levels[number], number>
  /** Another difficulty that can fill the match. Only ever offered, never applied. */
  alternative: { difficulty: typeof levels[number]; eligible: number } | null
}
/** What a match under these rules would get, before anyone commits to it. */
export const availability = (bundle: Bundle, rules: Rules, excluded: ReadonlySet<string>): Availability => {
  const count = (difficulty: typeof levels[number]) => eligible(bundle, { ...rules, difficulty }, excluded).length
  const byDifficulty = { easy: count('easy'), medium: count('medium'), hard: count('hard'), mixed: count('mixed') }
  // Tower, Adaptive and Daily set their own difficulty, so theirs is the mixed pool.
  const pool = eligible(bundle, rules, excluded).length, deck = pool ? planDeck({ bundle, rules, excluded, seed: 'availability' }).cards.length : 0
  const near = { easy: ['medium', 'mixed'], medium: ['easy', 'hard', 'mixed'], hard: ['medium', 'mixed'], mixed: [] } as const
  const enough = deck >= rules.count, other = enough ? undefined : [...near[rules.difficulty]].sort((a, b) => Number(byDifficulty[b] >= rules.count) - Number(byDifficulty[a] >= rules.count)).find(d => byDifficulty[d] > pool)
  return { eligible: pool, requested: rules.count, deck, enough, byDifficulty, alternative: other ? { difficulty: other, eligible: byDifficulty[other] } : null }
}

export const knownCategory = (c: string) => (categories as readonly string[]).includes(c)

/** All frames and near-duplicate families of a question, including hidden stages and other effects. */
export const footprint = (bundle: Bundle, q: LiveQuestion): string[] => [...new Set(questionAssets(q).flatMap(id => {
  const a = bundle.assets.get(id)!
  return ['f:' + a.frameId, 'y:' + (a.family ?? a.frameId)]
}))]

/** Mixed matches of any length: easy, then medium, and only the last quarter hard, because rarely known shows are always Hard. */
export const ramp = (n: number): Tier[] => Array.from({ length: n }, (_, i) => i < n * 3 / 8 ? 'easy' : i < n * 6 / 8 ? 'medium' : 'hard')
export const towerTiers: Tier[] = ['easy', 'easy', 'easy', 'medium', 'medium', 'medium', 'medium', 'medium', 'hard']

const rank: Record<Tier, number> = { easy: 0, medium: 1, hard: 2 }

export const planDeck = (input: PlanInput): Deck => {
  if (input.rules.mode === 'mindgames') return planMind(input)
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
    let chosen = list[Math.floor(random() * list.length)]!
    // The planner can draw any effect for a single picture, so a match need not repeat the one its pack happens to name.
    if (rules.hints && ['cast', 'scenes'].includes(q.category) && !plain && chosen.kind !== 'still' && (effects.get(chosen.kind) ?? 0) >= 2) {
      const kinds = ['zoom', 'tiles', 'pixel', 'blur'] as const, least = Math.min(...kinds.map(k => effects.get(k) ?? 0)), open = kinds.filter(k => (effects.get(k) ?? 0) === least)
      const kind = open[Math.floor(random() * open.length)]!
      chosen = { ...chosen, kind, id: kind }
    }
    const presentation = rules.mode === 'connect' || !rules.hints ? chosen
      : cluesFor({ presentation: chosen, category: q.category, mode: rules.mode, tier: q.tier, boss: !!q.boss, random, view: id => bundle.views.get(id)!, ...(q.clueOrder ? { clueOrder: q.clueOrder } : {}) })
    if (presentation.kind !== 'still') effects.set(presentation.kind, (effects.get(presentation.kind) ?? 0) + 1)
    return { question: q, presentation }
  }
  const next = (tier?: Tier, only: (q: LiveQuestion) => boolean = () => true, from = pool): LiveQuestion | undefined => {
    let best: LiveQuestion | undefined, low = Infinity
    for (const q of from) {
      if (picked.has(q.id) || !only(q)) continue
      const marks = prints.get(q.id)!
      if (marks.some(m => used.has(m))) continue // never repeat a source frame, hidden stages included
      const cost = (franchises.get(q.franchise) ?? 0) * 40 + (formats.get(q.category) ?? 0) * 12 + ((formats.get(q.category) ?? 0) >= 2 ? 30 : 0) +
        (marks.some(m => recent.has(m)) ? 100 : 0) + (tier ? Math.abs(rank[q.tier] - rank[tier]) * 150 : 0) +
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
  // Within each step the easier question comes first, so the climb is gradual.
  else if (tiers.length) for (let i = 0; i < cards.length;) {
    let j = i + 1
    while (j < cards.length && tiers[j] === tiers[i]) j++
    cards.splice(i, j - i, ...cards.slice(i, j).sort((a, b) => a.question.difficulty.score - b.question.difficulty.score)); i = j
  }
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
    const shape = (id: string) => { const a = bundle.assets.get(id)!, r = a.width / a.height; return r > 1.95 ? 2 : r > 1.55 ? 1 : 0 }
    const typical = new Map<string, Style | null>()
    const lookOf = (q: LiveQuestion): Style | null => {
      if (!typical.has(q.id)) {
        const all = questionAssets(q).map(id => bundle.styles.get(id)).filter(x => !!x)
        typical.set(q.id, all.length ? all[0]!.map((_, i) => all.reduce((n, s) => n + s[i]!, 0) / all.length) : null)
      }
      return typical.get(q.id)!
    }
    const build = (c: Card): Card[] => {
      const q = c.question, mine = questionAssets(q), look = lookOf(q), near = { easy: 0.5, medium: 1, hard: 1.8 }[q.tier]
      const rank = groups
        .filter(g => g.q.franchise !== q.franchise && g.q.animeId !== q.animeId && !g.q.acceptedIds.some(id => q.acceptedIds.includes(id)) && !g.marks.some(f => blocked.has(f)))
        .map(g => {
          const other = lookOf(g.q), shared = q.genres.filter(x => g.q.genres.includes(x)).length
          return { ...g, cost:
            (g.marks.some(f => recent.has(f)) ? 100 : 0) + (targets.some(c => c.question.animeId === g.q.animeId) ? 50 : 0) +
            // Decoys come from shows of a similar look, kind, time and fame. Harder boards insist on it more.
            near * ((look && other ? 9 * unlike(look, other) : 0) + (shared ? -4 * Math.min(2, shared) : 8) + (q.year && g.q.year ? Math.min(12, Math.abs(q.year - g.q.year)) : 4)) +
            Math.abs(q.difficulty.knowledge - g.q.difficulty.knowledge) * 0.15 +
            // Older shows are narrower; a lone one could be found without knowing it.
            20 * Math.min(...[0, 1, 2].map(k => Math.abs(questionAssets(g.q).filter(i => shape(i) === k).length - mine.filter(i => shape(i) === k).length))) + random() * 14 }
        })
        .sort((a, b) => a.cost - b.cost).slice(0, 160)
      if (rank.length < 3) return []
      const goal = { easy: 0.15, medium: 0.3, hard: 0.42 }[q.tier], styled = [...mine, ...rank.flatMap(g => questionAssets(g.q))].every(i => bundle.styles.has(i))
      let best: { rows: string[][]; links: string[]; cost: number; exposed: boolean } | undefined
      // Some shows look so unusual that their own pictures always stand out. Those boards get more tries, with decoys from further afield.
      for (let attempt = 0; attempt < 72 || (best?.exposed && attempt < 400); attempt++) {
        // Lean towards the best decoys, and look further down the list only when the board gives itself away.
        const chosen: typeof rank = []
        for (let k = 0; k < 40 && chosen.length < 3; k++) {
          const g = rank[Math.floor(random() ** 1.6 * Math.min(rank.length, attempt < 72 ? Math.min(40, 8 + attempt) : attempt - 32))]!
          if (!chosen.some(x => x.q.franchise === g.q.franchise || x.q.animeId === g.q.animeId || x.q.acceptedIds.some(id => g.q.acceptedIds.includes(id)))) chosen.push(g)
        }
        if (chosen.length < 3) continue
        const [links, b, d, e] = [q, ...chosen.map(g => g.q)].map(x => { const ids = questionAssets(x); shuffle(ids, random); return ids }) as [string[], string[], string[], string[]]
        // Every two rows have a second plausible link. Only all three together identify the answer.
        const pairs = [[b[0]!, d[0]!], [b[1]!, e[0]!], [d[1]!, e[1]!]]
        shuffle(pairs, random)
        const rows = pairs.map((pair, i) => { const row = [links[i]!, ...pair]; shuffle(row, random); return row })
        const alone = rows.filter((row, i) => row.every(x => x === links[i] || shape(x) !== shape(links[i]!))).length
        const hidden: number = styled ? disguise(rows.map(r => r.map(i => bundle.styles.get(i)!)), rows.map((r, i) => r.indexOf(links[i]!))) : 1
        const cost = chosen.reduce((n, g) => n + g.cost, 0) / 3 + (alone === 3 ? 1000 : alone * 25) + (hidden < goal ? 400 + (goal - hidden) * 200 : hidden > 0.94 ? 300 : 0)
        // At either end the answer is the most alike or the least alike set on the board, so it can be picked by eye.
        const exposed = styled && (hidden === 0 || hidden === 1)
        if (!best || (exposed === best.exposed ? cost < best.cost : best.exposed)) best = { rows, links, cost, exposed }
        if (attempt >= 11 && best.cost < 300 && !best.exposed) break
      }
      if (!best || best.cost >= 1000 || best.exposed) return [] // a board that shows its answer by shape or style is worse than one board fewer
      const { rows, links } = best
      const presentation: Presentation = { ...c.presentation, notes: ['One from each row'], stages: [{ atMs: 0, effect: 'still', assetIds: rows.flat() }] }
      const question = {
        ...q,
        prompt: 'Pick one per row. Name their anime.',
        explanation: `${q.explanation} · Columns ${rows.map((row, i) => row.indexOf(links[i]!) + 1).join(' / ')}`,
        presentations: [presentation]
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
    const extra = reserves.flatMap(grid)
    // Fill gaps from the spares, same difficulty first, before shortening the match.
    while (regular.length < cards.length && extra.length) {
      const lost = cards.find(c => !regular.some(r => r.question.id === c.question.id) && extra.some(e => e.question.tier === c.question.tier))
      const at = lost ? cards.indexOf(lost) : regular.length
      regular.splice(at, 0, extra.splice(Math.max(0, extra.findIndex(e => e.question.tier === lost?.question.tier)), 1)[0]!)
    }
    return {
      cards: regular,
      boss: final,
      reserves: extra,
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
