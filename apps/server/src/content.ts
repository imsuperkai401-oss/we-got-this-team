// Loads built packs into an immutable bundle. Matches keep the bundle they started with.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { SearchCatalogue, SearchKind, Tier } from '../../../packages/contracts/index.ts'
import type { ContentStats } from '../../../packages/contracts/index.ts'
import { categories, questionAssets, validatePacks } from './content-schema.ts'
import type { Anime, BuiltAsset, Issue, Named, Pack, QuestionSource } from './content-schema.ts'

export const contentRoot = resolve(import.meta.dirname, '../../../content')
export type LiveQuestion = QuestionSource & { fixture: boolean; draft: boolean; genres: string[]; franchise: string }
export type Bundle = {
  version: string
  anime: Map<string, Anime>
  questions: LiveQuestion[]
  assets: Map<string, BuiltAsset>
  catalogues: Partial<Record<SearchKind, SearchCatalogue>>
  members: Partial<Record<SearchKind, Set<string>>>
}
const lines = (file: string): string[][] => existsSync(file)
  ? readFileSync(file, 'utf8').split('\n').filter(l => l.trim() && !l.startsWith('#')).map(l => l.split('\t')) : []
const list = (s: string | undefined, sep: string) => (s ?? '').split(sep).map(x => x.trim()).filter(Boolean)

export const loadCatalogueSources = (root = contentRoot) => {
  const anime: Anime[] = lines(join(root, 'catalogue/anime.tsv')).map(([id, label, detail, franchise, genres, aliases]) =>
    ({ id: id!, label: label!, detail: detail!, franchise: franchise!, genres: list(genres, ','), aliases: list(aliases, '|') }))
  const named: Partial<Record<SearchKind, Named[]>> = {}
  for (const kind of ['character', 'place', 'object'] as const) {
    const rows = lines(join(root, `catalogue/${kind}.tsv`)).map(([id, label, detail, animeId, aliases]) =>
      ({ id: id!, label: label!, detail: detail!, animeId: animeId!, aliases: list(aliases, '|') }))
    if (rows.length) named[kind] = rows
  }
  return { anime, named }
}
/** Adaptation id -> every id that also answers a franchise-level question about it. */
export const loadEquivalents = (root = contentRoot) =>
  new Map(lines(join(root, 'catalogue/equivalents.tsv')).flatMap(group => group.map(id => [id, group] as const)))
export const loadPacks = (root = contentRoot, fixtures = false): Pack[] => {
  const dir = join(root, 'build')
  if (!existsSync(dir)) return []
  return readdirSync(dir).sort().map(d => join(dir, d, 'pack.json')).filter(existsSync)
    .map(f => JSON.parse(readFileSync(f, 'utf8')) as Pack).filter(p => fixtures || !p.fixture)
}
const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16)

export const loadBundle = (root = contentRoot, fixtures = false, drafts = false): { bundle: Bundle; issues: Issue[] } => {
  const { anime, named } = loadCatalogueSources(root)
  const packs = loadPacks(root, fixtures)
  const issues = validatePacks(packs, anime, named)
  const bad = new Set(issues.filter(i => i.level === 'error').map(i => i.where.split('/')[0]!))
  const shows = new Map(anime.map(a => [a.id, a]))
  const assets = new Map(packs.flatMap(p => p.assets).map(a => [a.id, a]))
  const equal = loadEquivalents(root)
  const available = (id: string) => {
    const a = assets.get(id)
    return !!a && !bad.has(id) && existsSync(join(root, 'build/assets', a.hash, 'full.webp'))
  }
  const questions = packs.flatMap(p => p.questions
    .filter(q => (q.review.status === 'published' || (drafts && q.review.status === 'draft')) && !bad.has(q.id) && q.presentations.every(x => x.stages.every(s => s.assetIds.every(available))))
    .map(q => ({ ...q, acceptedIds: q.target === 'anime' && !q.options && !q.exact ? [...new Set([...q.acceptedIds, ...q.acceptedIds.flatMap(id => equal.get(id) ?? [])])] : q.acceptedIds, fixture: !!p.fixture, draft: q.review.status !== 'published', genres: shows.get(q.animeId)!.genres, franchise: shows.get(q.animeId)!.franchise })))
    .sort((a, b) => a.id < b.id ? -1 : 1)
  const catalogues: Bundle['catalogues'] = {}, members: Bundle['members'] = {}
  for (const [kind, rows] of [['anime', anime], ...Object.entries(named)] as [SearchKind, (Anime | Named)[]][]) {
    const entries = rows.map(({ id, label, aliases, detail }) => ({ id, label, aliases, ...(detail ? { detail } : {}) }))
    catalogues[kind] = { version: digest([kind, entries]), kind, entries }
    members[kind] = new Set(entries.map(e => e.id))
  }
  return { bundle: { version: digest([questions, [...assets.values()].map(a => a.hash)]), anime: shows, questions, assets, catalogues, members }, issues }
}

/** Current bundle plus every catalogue and image that a running match may still reference. */
export class ContentStore {
  readonly root: string
  readonly fixtures: boolean
  readonly drafts: boolean
  current: Bundle
  issues: Issue[]
  private readonly catalogues = new Map<string, SearchCatalogue>()
  private readonly hashes = new Map<string, BuiltAsset>()
  constructor(options: { root?: string; fixtures?: boolean; drafts?: boolean } = {}) {
    this.root = options.root ?? contentRoot
    this.fixtures = options.fixtures ?? false
    this.drafts = options.drafts ?? false
    ;({ bundle: this.current, issues: this.issues } = this.load())
  }
  private load() {
    const loaded = loadBundle(this.root, this.fixtures, this.drafts)
    for (const c of Object.values(loaded.bundle.catalogues)) this.catalogues.set(`${c.kind}/${c.version}`, c)
    for (const a of loaded.bundle.assets.values()) this.hashes.set(a.hash, a)
    return loaded
  }
  reload() { ({ bundle: this.current, issues: this.issues } = this.load()) }
  catalogue(kind: string, version: string) { return this.catalogues.get(`${kind}/${version}`) }
  /** Smallest derivative at least `width` wide, else the full image. */
  file(hash: string, width?: number): string | null {
    const a = this.hashes.get(hash)
    if (!a) return null
    const v = width ? a.variants.filter(w => w >= width).sort((x, y) => x - y)[0] : undefined
    return join(this.root, 'build/assets', hash, v ? `${v}.webp` : 'full.webp')
  }
  /** Used to decide whether a live fault report is genuinely a broken shared image. */
  intact(hash: string): boolean {
    try { return createHash('sha256').update(readFileSync(this.file(hash)!)).digest('hex').slice(0, 32) === hash } catch { return false }
  }
  stats(): ContentStats {
    const b = this.current, real = b.questions.filter(q => !q.fixture && !q.draft)
    const tally = (of: (q: LiveQuestion) => string) => real.reduce<Record<string, number>>((n, q) => { n[of(q)] = (n[of(q)] ?? 0) + 1; return n }, {})
    const focus = b.questions.filter(q => q.target !== 'anime').reduce<Record<string, number>>((n, q) => { n[q.animeId] = (n[q.animeId] ?? 0) + 1; return n }, {})
    return {
      version: b.version, fixturesEnabled: this.fixtures,
      playable: {
        questions: real.length, shows: new Set(real.map(q => q.animeId)).size,
        byCategory: tally(q => q.category), byTier: { easy: 0, medium: 0, hard: 0, ...tally(q => q.tier) } as Record<Tier, number>
      },
      fixtures: b.questions.filter(q => q.fixture).length, drafts: b.questions.filter(q => q.draft).length,
      draftPictures: new Set(b.questions.filter(q => q.draft).flatMap(questionAssets)).size,
      genres: [...new Set([...b.anime.values()].flatMap(a => a.genres))].sort(), categories: [...categories],
      series: Object.entries(focus).map(([id, focusQuestions]) => ({ id, label: b.anime.get(id)!.label, focusQuestions })).sort((a, z) => a.id < z.id ? -1 : 1)
    }
  }
}
