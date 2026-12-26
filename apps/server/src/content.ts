// Loads built packs into an immutable bundle. Matches keep the bundle they started with.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Mode, SearchCatalogue, SearchKind, Tier } from '../../../packages/contracts/index.ts'
import { duel } from '../../../packages/contracts/index.ts'
import type { ContentStats } from '../../../packages/contracts/index.ts'
import { cluesFor, faultsOf, richness, sightOf } from './clues.ts'
import type { View } from './clues.ts'
import { categories, presentationAssets, questionAssets, validatePacks } from './content-schema.ts'
import type { Anime, BuiltAsset, Issue, Named, Pack, QuestionSource } from './content-schema.ts'
import { eligible } from './deck.ts'
import { blend, characterKnowledge, famousCharacter, floorOf, midpoint, pictureDifficulty, showKnowledge, tierOf } from './difficulty.ts'
import type { Difficulty } from './difficulty.ts'
import { loadEvidence } from './evidence.ts'
import type { Evidence } from './evidence.ts'
import { afterTrim, inspect } from './quality.ts'
import type { Flag } from './quality.ts'
import { loadMind } from './mind-content.ts'
import type { Exhibits } from './mind-content.ts'
import { styleOf, unlike } from './style.ts'
import type { Style } from './style.ts'

export const contentRoot = resolve(import.meta.dirname, '../../../content')
export type LiveQuestion = QuestionSource & { fixture: boolean; draft: boolean; genres: string[]; franchise: string
  /** The estimate behind `tier`. */
  difficulty: Difficulty
  /** In a match about its own show the title is known, so characters are ranked against each other instead. */
  focusTier?: Tier
  /** Only these modes, when a curator says so. */
  modes?: Mode[]
  clueOrder?: string[]
  /** Mind Games only: what each picture shows and how much it gives away. */
  exhibits?: Exhibits
  /** First broadcast year; 0 when unknown. */
  year: number
}
export type Held = { id: string; animeId: string; kind: 'question' | 'picture'; reasons: string[] }
export type Bundle = {
  version: string
  anime: Map<string, Anime>
  questions: LiveQuestion[]
  assets: Map<string, BuiltAsset>
  catalogues: Partial<Record<SearchKind, SearchCatalogue>>
  members: Partial<Record<SearchKind, Set<string>>>
  views: Map<string, View>
  styles: Map<string, Style>
  /** Quality findings per picture. */
  flags: Map<string, Flag[]>
  /** Kept out of play, with the reasons. Nothing is deleted. */
  held: Held[]
  /** Pictures that stand in for a held-back one inside a set. */
  swaps: { question: string; from: string; to: string }[]
  /** The same content before matches corrected its difficulty. The daily deck uses it, so one day has one deck. */
  baseline?: Bundle
  /** Evidence sets for Mind Games. No other mode looks here. */
  mind?: LiveQuestion[]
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
  const evidence = loadEvidence(root)
  issues.push(...evidence.issues)
  const available = (id: string) => {
    const a = assets.get(id)
    return !!a && !bad.has(id) && existsSync(join(root, 'build/assets', a.hash, 'full.webp'))
  }
  const fake = new Set(packs.filter(p => p.fixture).flatMap(p => p.assets.map(a => a.id)))
  const { views, styles, flags, families } = study([...assets.values()], evidence, shows, named, fake)
  for (const [id, family] of families) assets.set(id, { ...assets.get(id)!, family })
  const known = { assets, questions: new Set(packs.flatMap(p => p.questions.map(q => q.id))), characters: new Set(named.character?.map(c => c.id)), anime: shows }
  for (const section of ['assets', 'questions', 'characters', 'anime'] as const) for (const id of Object.keys(evidence.curation[section])) if (!known[section].has(id)) issues.push({ level: 'warn', where: `curation ${section}.${id}`, message: 'No such ID; ignored' })
  const held: Held[] = [], swaps: Bundle['swaps'] = []
  const blocked = (id: string) => flags.get(id)?.some(f => f.level === 'block') ?? false
  for (const [id, f] of flags) if (blocked(id)) held.push({ id, animeId: assets.get(id)!.animeId, kind: 'picture', reasons: f.filter(x => x.level === 'block').map(x => `${x.code}: ${x.detail}`) })
  // Spare scenes of each show, best first, to stand in for a held-back picture in a set.
  const spares = new Map<string, string[]>()
  for (const p of packs) if (!p.fixture) for (const q of p.questions) if (q.category === 'scenes') for (const id of questionAssets(q)) if (available(id) && !blocked(id) && !id.endsWith('-c')) spares.set(q.animeId, [...spares.get(q.animeId) ?? [], id])
  const questions = packs.flatMap(p => p.questions
    .filter(q => (q.review.status === 'published' || (drafts && q.review.status === 'draft')) && !bad.has(q.id) && q.presentations.every(x => x.stages.every(s => s.assetIds.every(available))))
    .flatMap((source): LiveQuestion[] => {
      const note = p.fixture ? undefined : evidence.curation.questions[source.id], show = shows.get(source.animeId)!
      const hold = (reason: string) => { held.push({ id: source.id, animeId: source.animeId, kind: 'question', reasons: [reason] }); return [] }
      if (note?.exclude) return hold(`curated_exclusion: ${note.exclude}`)
      let presentations = source.presentations
      if (!p.fixture && !note?.approve) {
        const broken = questionAssets(source).filter(blocked)
        if (broken.length) {
          if (source.presentations.length !== 1 || questionAssets(source).length !== 3) return hold(`picture held back: ${broken.join(', ')}`)
          const inUse = new Set(questionAssets(source)), change = new Map<string, string>()
          for (const from of broken) {
            const to = (spares.get(source.animeId) ?? []).find(id => !inUse.has(id) && [...inUse].every(o => o === from || assets.get(o)!.family !== assets.get(id)!.family || !assets.get(id)!.family))
            if (!to) return hold(`no replacement for ${from}`)
            inUse.add(to); change.set(from, to); swaps.push({ question: source.id, from, to })
          }
          presentations = source.presentations.map(x => ({ ...x, stages: x.stages.map(s => ({ ...s, assetIds: s.assetIds.map(i => change.get(i) ?? i) })) }))
        }
        const three = [...new Set(presentations.flatMap(presentationAssets))], groups = new Set(three.map(i => assets.get(i)!.family ?? assets.get(i)!.frameId))
        if (three.length === 3 && groups.size < 3) return hold('two of its pictures are near-duplicates')
      }
      const q: LiveQuestion = {
        ...source, presentations, acceptedIds: source.target === 'anime' && !source.options && !source.exact ? [...new Set([...source.acceptedIds, ...source.acceptedIds.flatMap(id => equal.get(id) ?? [])])] : source.acceptedIds,
        fixture: !!p.fixture, draft: source.review.status !== 'published', genres: show.genres, franchise: show.franchise, year: evidence.shows.get(source.animeId)?.year || Number(/\d{4}/.exec(show.detail)?.[0] ?? 0),
        difficulty: { score: midpoint[source.tier], knowledge: midpoint[source.tier], picture: midpoint[source.tier], shift: 0, source: 'pack' },
        ...(note?.modes ? { modes: note.modes } : {}), ...(note?.clueOrder?.every(i => presentations.some(x => presentationAssets(x).includes(i))) ? { clueOrder: note.clueOrder } : {})
      }
      if (p.fixture) return [q]
      grade(q, evidence, assets, views, styles)
      // The planner tries every effect. If none gives a fair opening, the question waits for a person.
      if (!note?.approve && ['scenes', 'cast', 'show', 'dna'].includes(q.category)) {
        const view = (id: string) => views.get(id)!, plans = q.presentations.filter(x => x.kind !== 'still')
        const poor = (plans.length ? plans : q.presentations).map(x => faultsOf(cluesFor({ presentation: x, category: q.category, mode: 'rush', tier: q.tier, random: () => 0.5, view }).stages, view))
        if (poor.every(f => f.length)) return hold(`unusable clues: ${poor[0]!.join(', ')}`)
      }
      return [q]
    }))
    .sort((a, b) => a.id < b.id ? -1 : 1)
  rankFocus(questions)
  const catalogues: Bundle['catalogues'] = {}, members: Bundle['members'] = {}
  for (const [kind, rows] of [['anime', anime], ...Object.entries(named)] as [SearchKind, (Anime | Named)[]][]) {
    const entries = rows.map(({ id, label, aliases, detail }) => ({ id, label, aliases, ...(detail ? { detail } : {}) }))
    catalogues[kind] = { version: digest([kind, entries]), kind, entries }
    members[kind] = new Set(entries.map(e => e.id))
  }
  // Taken first, so new evidence never changes the version, and with it the daily deck, of everything else.
  const version = digest([questions, [...assets.values()].map(a => a.hash)]), mind = loadMind(root, fixtures, drafts, shows, evidence, equal)
  issues.push(...mind.issues)
  for (const [id, a] of mind.assets) assets.set(id, a)
  return { bundle: { version, anime: shows, questions, assets, catalogues, members, views, styles, flags, held, swaps, mind: mind.questions }, issues }
}

/** Tower, Daily and Adaptive set their own difficulty, so only `mixed` means anything there. */
const modeCounts = (b: Bundle): NonNullable<ContentStats['modes']> => Object.fromEntries((['rush', 'show', 'mixed', 'dna', 'connect', 'memory', 'survival', 'speedrun', 'tower', 'revenge', 'mastery', 'daily', 'adaptive', 'mindgames'] as Mode[]).map(mode => {
  const n = { easy: 0, medium: 0, hard: 0, mixed: 0 }
  for (const q of eligible(b, { ...duel, mode, difficulty: 'mixed' }, new Set())) { n[q.tier]++; n.mixed++ }
  return [mode, n]
}))
const parts = (id: string) => /-(e\d+|c)$/.exec(id)?.[1] ?? ''
/** Measurements, quality flags and near-duplicate families for every picture. */
const study = (all: BuiltAsset[], evidence: Evidence, shows: Map<string, Anime>, named: Partial<Record<SearchKind, Named[]>>, fake: Set<string>) => {
  const views = new Map<string, View>(), styles = new Map<string, Style>(), flags = new Map<string, Flag[]>(), families = new Map<string, string>()
  const people = new Map(named.character?.map(c => [c.id, c])), curated = evidence.curation.assets
  for (const a of all) {
    const seen = evidence.vision.get(a.id), note = curated[a.id], real = !fake.has(a.id)
    const view: View = { sight: real && a.look ? sightOf(a.look) : null, faces: (seen?.faces ?? []).map(f => afterTrim(f, a.trim)), focus: note?.focus ?? null, ...(note?.prominence !== undefined ? { prominence: note.prominence } : {}) }
    if (note?.focus) view.faces = [] // a person's focal point outranks the detector
    views.set(a.id, view)
    if (view.sight) styles.set(a.id, styleOf(view.sight))
    if (!real) continue
    const show = shows.get(a.animeId)!, person = people.get(a.subjectId)
    let found = inspect(a, view, seen, !!person, { titles: [show.label, ...show.aliases], subject: person ? [person.label, ...person.aliases, ...person.label.split(' ')] : [] })
    if (note?.approve) found = found.map(f => f.level === 'block' ? { ...f, level: 'review' as const, detail: `${f.detail} (approved by curator)` } : f)
    if (note?.exclude) found.push({ code: 'curated_exclusion', level: 'block', detail: note.exclude })
    if (found.length) flags.set(a.id, found)
  }
  // Same frame twice: the outline hash must match and so must brightness everywhere, or dark pictures would all look alike.
  const built = all.filter(a => views.get(a.id)?.sight), half = (h: string, at: number) => parseInt(h.slice(at, at + 8), 16) | 0
  const hi = Int32Array.from(built, a => half(a.dhash, 0)), lo = Int32Array.from(built, a => half(a.dhash, 8))
  const ones = (x: number) => { x -= x >>> 1 & 0x55555555; x = (x & 0x33333333) + (x >>> 2 & 0x33333333); return Math.imul(x + (x >>> 4) & 0x0f0f0f0f, 0x01010101) >>> 24 }
  for (let i = 0; i < built.length; i++) for (let j = i + 1; j < built.length; j++) {
    if (ones(hi[i]! ^ hi[j]!) + ones(lo[i]! ^ lo[j]!) > 10) continue
    const a = built[i]!, b = built[j]!, x = views.get(a.id)!.sight!, y = views.get(b.id)!.sight!
    let far = 0, colour = 0; for (let k = 0; k < 144; k++) far += Math.abs(x.light[k]! - y.light[k]!); for (let k = 0; k < 48; k++) colour += Math.abs(x.colour[k]! - y.colour[k]!)
    if (far / 144 > 9 || colour / 48 > 10) continue
    const family = families.get(a.id) ?? a.family ?? a.frameId
    families.set(a.id, family); families.set(b.id, family)
    flags.set(b.id, [...flags.get(b.id) ?? [], { code: 'duplicate', level: 'review', detail: `Nearly the same picture as ${a.id}; never used together` }])
  }
  return { views, styles, flags, families }
}

const uniqueness = new WeakMap<Map<string, Style>, { sample: { show: string; style: Style }[]; memo: Map<string, number> }>()
/** 0 when many other shows' pictures look like this one, 1 when none do. */
const uniqueOf = (id: string, assets: Map<string, BuiltAsset>, styles: Map<string, Style>) => {
  let u = uniqueness.get(styles)
  if (!u) { const scenes = [...styles.keys()].filter(i => /-e\d+$/.test(i)); const step = Math.max(1, Math.floor(scenes.length / 240)); uniqueness.set(styles, u = { memo: new Map(), sample: scenes.filter((_, i) => i % step === 0).map(i => ({ show: assets.get(i)!.animeId, style: styles.get(i)! })) }) }
  const had = u.memo.get(id); if (had !== undefined) return had
  const style = styles.get(id), show = assets.get(id)!.animeId
  const near = style ? u.sample.filter(s => s.show !== show).map(s => unlike(style, s.style)).sort((a, b) => a - b).slice(0, 6) : []
  const v = near.length ? Math.min(1, Math.max(0, (near.reduce((a, b) => a + b, 0) / near.length - 1.3) / 2)) : 0.5
  u.memo.set(id, v); return v
}
/** Sets the difficulty and tier of one question from evidence, then lets a curator overrule it. */
const grade = (q: LiveQuestion, evidence: Evidence, assets: Map<string, BuiltAsset>, views: Map<string, View>, styles: Map<string, Style>) => {
  const { curation } = evidence, authored = midpoint[q.tier], show = evidence.shows.get(q.animeId), familiar = curation.anime[q.animeId]?.familiarity
  const title = familiar !== undefined ? 100 - familiar : show ? showKnowledge(show.people) : authored
  let knowledge = title, star = true
  if (q.target === 'character') {
    const count = evidence.characters.get(q.subjectId), prominent = curation.characters[q.subjectId]?.prominence
    const person = prominent !== undefined ? 100 - prominent : count !== undefined ? characterKnowledge(count) : authored
    // Knowing a show is not knowing everyone in it: only its leads and famous faces can be as easy as the show itself.
    star = /leading character/.test(q.rationale) || (count ?? 0) >= famousCharacter || (prominent ?? 0) >= 70
    knowledge = Math.max(0.7 * person + 0.3 * title, star ? title : title + 12)
  }
  const pictures = questionAssets(q).map(id => {
    const note = curation.assets[id], view = views.get(id)!, part = parts(id)
    if (note?.difficulty !== undefined) return note.difficulty
    if (!view.sight) return authored
    const face = view.faces[0] ? view.faces[0][2] * view.faces[0][3] : 0
    const d = pictureDifficulty({ face, richness: richness(view.sight), unique: uniqueOf(id, assets, styles), keyArt: part === 'c', early: part === 'e1' }, q.category)
    return note?.prominence !== undefined ? (d + 100 - note.prominence) / 2 : d
  })
  // Several pictures: the easiest one matters most, because one recognised scene is enough.
  const picture = pictures.length === 1 ? pictures[0]! : Math.min(...pictures) * 0.6 + pictures.reduce((a, b) => a + b, 0) / pictures.length * 0.4
  const note = curation.questions[q.id]
  const floor = show || familiar !== undefined ? floorOf(title, star) : 0
  let score = Math.min(100, Math.max(floor, blend(q.category, knowledge, picture))), source: Difficulty['source'] = 'estimate'
  if (note?.difficulty !== undefined) { score = note.difficulty; source = 'curated' }
  else if (note?.tier && tierOf(score) !== note.tier) { score = midpoint[note.tier]; source = 'curated' }
  q.difficulty = { score: Math.round(score), knowledge: Math.round(knowledge), picture: Math.round(picture), shift: 0, source, ...(floor ? { floor } : {}) }
  q.tier = note?.tier ?? tierOf(q.difficulty.score)
  // Only a genuinely hard board can be the Final Boss.
  delete q.boss; if (q.category === 'connect' && q.tier === 'hard') q.boss = true
}
/** Best known third of a show's characters is Easy, least known third is Hard. Every show with three characters therefore has all three. */
const rankFocus = (questions: LiveQuestion[]) => {
  const casts = new Map<string, LiveQuestion[]>()
  for (const q of questions) if (q.target !== 'anime' && !q.fixture) casts.set(q.animeId, [...casts.get(q.animeId) ?? [], q])
  for (const cast of casts.values()) {
    cast.sort((a, b) => a.difficulty.score - b.difficulty.score || (a.id < b.id ? -1 : 1))
    cast.forEach((q, i) => { q.focusTier = i * 3 < cast.length ? 'easy' : i * 3 < cast.length * 2 ? 'medium' : 'hard' })
  }
}
/** New difficulty for some questions, from real matches. Returns a new bundle; running matches keep theirs. */
export const recalibrate = (bundle: Bundle, shifts: ReadonlyMap<string, number>): Bundle => {
  const base = bundle.baseline ?? bundle
  if (![...shifts.values()].some(v => Math.round(v))) return base
  const questions = base.questions.map((q): LiveQuestion => {
    const shift = Math.round(shifts.get(q.id) ?? 0)
    if (!shift || q.fixture || q.difficulty.source === 'curated') return { ...q }
    const score = Math.min(100, Math.max(q.difficulty.floor ?? 0, q.difficulty.score + shift)), tier = tierOf(score), next: LiveQuestion = { ...q, tier, difficulty: { ...q.difficulty, score, shift, source: 'measured' } }
    if (q.category === 'connect') { delete next.boss; if (tier === 'hard') next.boss = true }
    return next
  })
  rankFocus(questions)
  return { ...base, questions, baseline: base }
}

/** Current bundle plus every catalogue and image that a running match may still reference. */
export class ContentStore {
  readonly root: string
  readonly fixtures: boolean
  readonly drafts: boolean
  current: Bundle
  /** Counts per mode and difficulty, for showing limits before a match. Made once per content version. */
  private counted: { bundle: Bundle; value: Pick<ContentStats, 'modes'> } | null = null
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
  private shifts: ReadonlyMap<string, number> = new Map()
  reload() { ({ bundle: this.current, issues: this.issues } = this.load()); this.calibrate(this.shifts) }
  /** Applies what matches have taught. The next match uses it; running ones do not change. */
  calibrate(shifts: ReadonlyMap<string, number>) { this.shifts = shifts; this.current = recalibrate(this.current, shifts) }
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
    const focus: Record<string, Record<Tier, number>> = {}
    for (const q of b.questions) if (q.target !== 'anime' && (!q.modes || q.modes.includes('focus'))) (focus[q.animeId] ??= { easy: 0, medium: 0, hard: 0 })[q.focusTier ?? q.tier]++
    if (this.counted?.bundle !== b) this.counted = { bundle: b, value: { modes: modeCounts(b) } }
    return {
      version: b.version, fixturesEnabled: this.fixtures,
      playable: {
        questions: real.length, shows: new Set(real.map(q => q.animeId)).size,
        byCategory: tally(q => q.category), byTier: { easy: 0, medium: 0, hard: 0, ...tally(q => q.tier) } as Record<Tier, number>
      },
      fixtures: b.questions.filter(q => q.fixture).length, drafts: b.questions.filter(q => q.draft).length,
      draftPictures: new Set(b.questions.filter(q => q.draft).flatMap(questionAssets)).size,
      genres: [...new Set([...b.anime.values()].flatMap(a => a.genres))].sort(), categories: [...categories],
      modes: this.counted.value.modes,
      series: Object.entries(focus).map(([id, by]) => ({ id, label: b.anime.get(id)!.label, focusQuestions: by.easy + by.medium + by.hard, byDifficulty: by })).sort((a, z) => a.id < z.id ? -1 : 1)
    }
  }
}
