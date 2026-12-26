// Mind Games evidence sets: format, checks, loading and deck planning. Kept apart from ordinary packs, which it never changes.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { evidenceCategories } from '../../../packages/contracts/aniq-mind-v1.ts'
import type { EvidenceCategory } from '../../../packages/contracts/aniq-mind-v1.ts'
import type { Rules, Tier } from '../../../packages/contracts/index.ts'
import type { Bundle, LiveQuestion } from './content.ts'
import type { Anime, AssetSource, BuiltAsset, Issue } from './content-schema.ts'
import { eligible, footprint, ramp, seeded } from './deck.ts'
import type { Card, Deck, PlanInput } from './deck.ts'
import { borders, floorOf, midpoint, showKnowledge, tierOf } from './difficulty.ts'
import type { Evidence } from './evidence.ts'

export type MindEvidence = { asset: string; category: EvidenceCategory; /** 0 to 100: how much it gives away to someone who knows the show. */ strength: number; about: string }
export type MindSet = {
  id: string; animeId: string
  /** Seven pictures instead of six, only ever used as the Black Case. */
  boss?: true
  /** The opening first, the decisive clue last. */
  evidence: MindEvidence[]
  review: { by: 'ai' | 'person'; note?: string }
}
export type MindSource = { pack: string; version: 1; fixture?: boolean; assets: AssetSource[]; sets: MindSet[] }
export type MindPack = Omit<MindSource, 'assets'> & { assets: BuiltAsset[] }
export type Exhibits = { boss: boolean; evidence: MindEvidence[] }

export const checkMind = (packs: (MindSource | MindPack)[], anime: ReadonlyMap<string, Anime>): Issue[] => {
  const issues: Issue[] = [], error = (where: string, message: string) => { issues.push({ level: 'error', where, message }) }
  const assets = new Map(packs.flatMap(p => p.assets.map(a => [a.id, a] as const))), ids = new Set<string>(), used = new Map<string, string>()
  for (const p of packs) for (const s of p.sets) {
    if (ids.has(s.id)) error(s.id, 'Duplicate set ID')
    ids.add(s.id)
    if (!anime.has(s.animeId)) error(s.id, `Unknown anime ${s.animeId}`)
    if (s.evidence.length !== (s.boss ? 7 : 6)) error(s.id, `Needs ${s.boss ? 7 : 6} pictures, has ${s.evidence.length}`)
    const families = new Set<string>()
    for (const [i, e] of s.evidence.entries()) {
      const a = assets.get(e.asset)
      if (!a) { error(s.id, `Missing picture ${e.asset}`); continue }
      if (a.animeId !== s.animeId) error(s.id, `${e.asset} is from another show`)
      families.add(a.family ?? a.frameId)
      if (!evidenceCategories.includes(e.category)) error(s.id, `Unknown category ${e.category}`)
      if ((e.category === 'decisive') !== (i === s.evidence.length - 1)) error(s.id, 'Exactly the last picture is decisive evidence')
      if (!i && e.category === 'main-character') error(s.id, 'A main character may not open the case')
      if (!(e.strength >= 0 && e.strength <= 100) || !e.about?.trim()) error(s.id, `${e.asset} needs a strength and a description`)
      const other = used.get(e.asset)
      if (other) error(s.id, `${e.asset} is already in ${other}`)
      used.set(e.asset, s.id)
    }
    if (families.size !== s.evidence.length) error(s.id, 'Two of its pictures show the same frame')
    const strengths = s.evidence.map(e => e.strength)
    if (strengths.some((v, i) => i && v < strengths[i - 1]!)) error(s.id, 'Evidence must grow stronger from the opening to the end')
  }
  return issues
}

/** Reads every built evidence pack. Nothing here touches ordinary questions or the content version. */
export const loadMind = (root: string, fixtures: boolean, drafts: boolean, shows: Map<string, Anime>, evidence: Evidence, equal: Map<string, string[]>): { questions: LiveQuestion[]; assets: Map<string, BuiltAsset>; issues: Issue[] } => {
  const dir = join(root, 'build')
  const packs = !existsSync(dir) ? [] : readdirSync(dir).sort().map(d => join(dir, d, 'evidence.json')).filter(existsSync).map(f => JSON.parse(readFileSync(f, 'utf8')) as MindPack).filter(p => p.fixture ? fixtures : true)
  const issues = checkMind(packs, shows), bad = new Set(issues.map(i => i.where)), assets = new Map<string, BuiltAsset>()
  const questions = packs.flatMap(p => {
    const own = new Map(p.assets.map(a => [a.id, a]))
    // Nobody has inspected these by eye outside the review by AI, so like every other draft they only load in a private game.
    return p.sets.filter(s => !bad.has(s.id) && (p.fixture || drafts || s.review.by === 'person')).flatMap((s): LiveQuestion[] => {
      const note = evidence.curation.questions[s.id], show = shows.get(s.animeId)!
      if (note?.exclude || s.evidence.some(e => evidence.curation.assets[e.asset]?.exclude || !existsSync(join(root, 'build/assets', own.get(e.asset)!.hash, 'full.webp')))) return []
      for (const e of s.evidence) assets.set(e.asset, own.get(e.asset)!)
      const people = evidence.shows.get(s.animeId)?.people, title = people ? showKnowledge(people) : 50
      // The first pictures decide how soon someone who knows the show can name it. Later ones help everybody.
      const early = s.evidence.slice(0, 4).reduce((n, e, i) => n + e.strength * [0.4, 0.3, 0.2, 0.1][i]!, 0)
      const score = p.fixture ? midpoint[(['easy', 'medium', 'hard'] as Tier[])[Number(/\d+$/.exec(s.id)?.[0] ?? 0) % 3]!] : note?.difficulty ?? Math.round(Math.max(floorOf(title, true), Math.min(100, 0.6 * title + 0.4 * (100 - early) + (s.boss ? 8 : 0))))
      const tier = note?.tier ?? (s.boss ? 'hard' : tierOf(score))
      return [{
        id: s.id, category: 'scenes', target: 'anime', acceptedIds: [...new Set([s.animeId, ...equal.get(s.animeId) ?? []])], answer: show.label, animeId: s.animeId, subjectId: s.animeId, tier,
        prompt: p.fixture ? 'TEST FIXTURE: Name the anime' : 'Name the anime', explanation: s.evidence.at(-1)!.about, rationale: 'Popularity and evidence strength', spoilerScope: [s.animeId],
        presentations: [{ id: 'evidence', version: 1, kind: 'still', notes: s.evidence.map(e => e.about), stages: [{ atMs: 0, effect: 'still', assetIds: s.evidence.map(e => e.asset) }] }],
        review: { status: p.fixture ? 'published' : 'draft' }, fixture: !!p.fixture, draft: !p.fixture, genres: show.genres, franchise: show.franchise, year: evidence.shows.get(s.animeId)?.year ?? 0,
        difficulty: { score: s.boss ? Math.max(borders.hard, score) : score, knowledge: Math.round(title), picture: Math.round(100 - early), shift: 0, source: 'estimate' }, ...(s.boss ? { boss: true } : {}),
        exhibits: { boss: !!s.boss, evidence: s.evidence }
      }]
    })
  }).sort((a, b) => a.id < b.id ? -1 : 1)
  return { questions, assets, issues }
}

const rank: Record<Tier, number> = { easy: 0, medium: 1, hard: 2 }
/** One show at most once per match, no picture twice, the Black Case last, and spares of every difficulty. */
export const planMind = (input: PlanInput): Deck => {
  const { bundle, rules } = input, random = seeded(input.seed), recent = input.recent ?? new Set<string>(), count = input.count ?? rules.count
  const pool = eligible(bundle, rules, input.excluded), order = new Map((bundle.mind ?? []).map(q => [q.id, random()]))
  const shows = new Set<string>(), franchises = new Set<string>(), used = new Set<string>()
  const pick = (from: LiveQuestion[], tier?: Tier): Card | undefined => {
    let best: LiveQuestion | undefined, low = Infinity
    for (const q of from) {
      if (shows.has(q.animeId)) continue
      const marks = footprint(bundle, q)
      if (marks.some(m => used.has(m))) continue
      const cost = (franchises.has(q.franchise) ? 200 : 0) + marks.filter(m => recent.has(m)).length * 60 + (tier ? Math.abs(rank[q.tier] - rank[tier]) * 150 : 0) + order.get(q.id)! * 50
      if (cost < low) { low = cost; best = q }
    }
    if (!best) return
    shows.add(best.animeId); franchises.add(best.franchise)
    for (const m of footprint(bundle, best)) used.add(m)
    return { question: best, presentation: best.presentations[0]! }
  }
  const several = (n: number, from: LiveQuestion[], tier: (i: number) => Tier | undefined) => { const out: Card[] = []; while (out.length < n) { const c = pick(from, tier(out.length)); if (!c) break; out.push(c) } return out }
  // The Black Case ignores the chosen difficulty: it is meant to be the hardest thing in the match.
  const cases = bossesOf(bundle, rules, input.excluded), [boss, spare] = several(2, cases, () => 'hard')
  const tiers = rules.difficulty === 'mixed' ? ramp(count - 1) : [], cards = several(count - 1, pool, i => tiers[i])
  if (tiers.length) for (const t of [0, 1, 2]) { const at = cards.findIndex((_, i) => rank[tiers[i]!] === t), n = tiers.filter(x => rank[x] === t).length; if (at >= 0) cards.splice(at, n, ...cards.slice(at, at + n).sort((a, b) => a.question.difficulty.score - b.question.difficulty.score)) }
  const kinds = [...new Set(cards.map(c => c.question.tier))], reserves = several(9, pool, i => kinds[i % kinds.length])
  return { cards: cards.length && boss ? [...cards, boss] : [], reserves, boss: null, bossReserves: spare ? [spare] : [] }
}
export const bossesOf = (bundle: Bundle, rules: Rules, excluded: ReadonlySet<string>) =>
  (bundle.mind ?? []).filter(q => q.boss && !excluded.has(q.franchise) && !q.spoilerScope.some(s => excluded.has(s)) && (!rules.genres.length || rules.genres.some(g => q.genres.includes(g))))
