// Pack format shared by the import tools and the server. Pure: no file access.
import type { SearchKind, Stage, Tier } from '../../../packages/contracts/index.ts'

export const visualCategories = ['cast', 'eyes', 'places', 'food', 'details', 'scenes', 'posters'] as const
export const categories = [...visualCategories, 'show', 'dna', 'connect'] as const
export type Category = typeof categories[number]
export type Rect = [number, number, number, number]

export type AssetSource = {
  id: string
  /** Path relative to the pack's originals directory. Never exposed to players. */
  file: string
  /** Original frame. Different crops of one frame share it. */
  frameId: string
  /** Near-duplicate or crop family. Defaults to frameId. */
  family?: string
  subjectId: string
  animeId: string
  source: string
  credit: string
  /** Title/logo masks in normalized coordinates, baked into every derivative. */
  masks?: Rect[]
  /** The part of the original to use, for example without a watermark in its corner. */
  cut?: Rect
}
/** What a picture looks like, in numbers. Byte arrays are base64. Measured by content/tools/look.ts after masks and trimming. */
export type Look = {
  /** 12 by 12 grids, left to right and top to bottom: average brightness, and contrast inside each cell (twice the deviation). */
  light: string; detail: string
  /** 4 by 4 grid of average RGB. */
  colour: string
  /** Twelve hue shares, and how colourful the picture is overall. */
  hues: string; vivid: number
  /** Strength of the crispest edges at 400 px wide. Low means blurred. */
  sharp: number
}
export type BuiltAsset = AssetSource & {
  hash: string; width: number; height: number; bytes: number; variants: number[]; dhash: string
  look?: Look
  /** Part of the original that was kept, when black bars were cut off. */
  trim?: Rect
}
export type PresentationKind = 'still' | 'ladder' | 'dna' | 'connect' | 'zoom' | 'tiles' | 'pixel' | 'spotlight' | 'silhouette' | 'blur'
export type Presentation = {
  id: string
  version: number
  kind: PresentationKind
  tiers?: Tier[]
  stages: Omit<Stage, 'baseFactor'>[]
  /** What useful clue each stage adds. */
  notes: string[]
}
export type QuestionSource = {
  id: string
  category: Category
  target: SearchKind
  /** Present only for the exceptional fixed-choice questions. acceptedIds then name option ids. */
  options?: { id: string; label: string }[]
  acceptedIds: string[]
  /** The picture clearly shows one adaptation, so its remakes and originals are wrong. Default: either is right. */
  exact?: true
  answer: string
  explanation: string
  prompt?: string
  animeId: string
  subjectId: string
  tier: Tier
  rationale: string
  /** Closest plausible wrong answer and why the picture rules it out. */
  ruledOut?: string
  /** Shows whose exclusion must hide this question. Always includes animeId. */
  spoilerScope: string[]
  boss?: boolean
  presentations: Presentation[]
  review: { status: 'draft' | 'quarantined' | 'published'; inspectedBy?: string; blindTestedBy?: string; notes?: string }
}
export type PackSource = { pack: string; version: number; fixture?: boolean; assets: AssetSource[]; questions: QuestionSource[] }
export type Pack = Omit<PackSource, 'assets'> & { assets: BuiltAsset[] }
export type Anime = { id: string; label: string; detail: string; franchise: string; genres: string[]; aliases: string[] }
export type Named = { id: string; label: string; detail: string; animeId: string; aliases: string[] }
export type Issue = { level: 'error' | 'warn'; where: string; message: string }

export const questionAssets = (q: QuestionSource): string[] =>
  [...new Set(q.presentations.flatMap(p => p.stages.flatMap(s => s.assetIds)))]
export const presentationAssets = (p: Presentation): string[] => [...new Set(p.stages.flatMap(s => s.assetIds))]

const inUnit = (r: readonly number[]) => r.length === 4 && r.every(Number.isFinite) &&
  r[0]! >= 0 && r[1]! >= 0 && r[2]! > 0 && r[3]! > 0 && r[0]! + r[2]! <= 1.0001 && r[1]! + r[3]! <= 1.0001
export const hamming = (a: string, b: string): number => {
  return bits(half(a, 0), half(a, 8), half(b, 0), half(b, 8))
}
const half = (h: string, at: number) => parseInt(h.slice(at, at + 8), 16) | 0
const ones = (x: number) => { x -= x >>> 1 & 0x55555555; x = (x & 0x33333333) + (x >>> 2 & 0x33333333); return Math.imul(x + (x >>> 4) & 0x0f0f0f0f, 0x01010101) >>> 24 }
const bits = (a1: number, a2: number, b1: number, b2: number) => ones(a1 ^ b1) + ones(a2 ^ b2)

/** Checks every pack together, because duplicates matter across the whole catalogue. */
export const validatePacks = (packs: (PackSource | Pack)[], anime: Anime[], named: Partial<Record<SearchKind, Named[]>>): Issue[] => {
  const issues: Issue[] = []
  const error = (where: string, message: string) => issues.push({ level: 'error', where, message })
  const warn = (where: string, message: string) => issues.push({ level: 'warn', where, message })
  const shows = new Map(anime.map(a => [a.id, a]))
  const members: Partial<Record<SearchKind, Set<string>>> = { anime: new Set(shows.keys()) }
  for (const [k, list] of Object.entries(named)) members[k as SearchKind] = new Set(list.map(n => n.id))
  const assets = new Map<string, AssetSource | BuiltAsset>()
  const ids = new Set<string>()

  for (const pack of packs) for (const a of pack.assets) {
    if (assets.has(a.id)) error(a.id, 'Duplicate asset ID')
    assets.set(a.id, a)
    if (!shows.has(a.animeId)) error(a.id, `Unknown anime ${a.animeId}`)
    if (!a.source || !a.credit) error(a.id, 'Missing source or credit')
    if (a.masks?.some(m => !inUnit(m))) error(a.id, 'Mask outside the image')
    if (!pack.fixture && 'width' in a && a.width < 960) warn(a.id, `Only ${a.width}px wide; tight crops may look soft`)
    if (!pack.fixture && 'bytes' in a && a.bytes > 180_000) warn(a.id, `${Math.round(a.bytes / 1000)} KB exceeds the 180 KB phone target`)
  }
  const built = [...assets.values()].filter((a): a is BuiltAsset => 'dhash' in a)
  // Every pair is compared, so the hashes are parsed once.
  const high = Int32Array.from(built, a => half(a.dhash, 0)), low = Int32Array.from(built, a => half(a.dhash, 8))
  for (let i = 0; i < built.length; i++) for (let j = i + 1; j < built.length; j++) {
    const a = built[i]!, b = built[j]!
    const near = bits(high[i]!, low[i]!, high[j]!, low[j]!) <= 5
    if (!near && a.hash !== b.hash) continue
    const same = (a.family ?? a.frameId) === (b.family ?? b.frameId)
    if (a.hash === b.hash && a.frameId !== b.frameId) error(b.id, `Identical image to ${a.id} under another frame ID`)
    else if (!same && near) warn(b.id, `Possible near-duplicate of ${a.id}; give them one family`)
  }

  for (const pack of packs) for (const q of pack.questions) {
    const at = q.id
    if (ids.has(at)) error(at, 'Duplicate question ID')
    ids.add(at)
    if (!categories.includes(q.category)) error(at, `Unknown category ${q.category}`)
    if (!shows.has(q.animeId)) error(at, `Unknown anime ${q.animeId}`)
    if (!q.answer?.trim() || !q.acceptedIds?.length) error(at, 'Empty answer')
    if (!q.rationale?.trim()) error(at, 'Missing difficulty rationale')
    if (!q.spoilerScope?.includes(q.animeId)) error(at, 'spoilerScope must include the question\'s own anime')
    if (q.options) {
      const options = new Set(q.options.map(o => o.id))
      if (q.options.length < 2 || options.size !== q.options.length || new Set(q.options.map(o => o.label.toLowerCase())).size !== q.options.length) error(at, 'Options must be distinct')
      if (!q.acceptedIds.every(i => options.has(i))) error(at, 'Accepted option does not exist')
      if (q.target === 'anime') error(at, 'Anime titles must use search, not fixed choices')
      if (q.acceptedIds.length !== 1) error(at, 'A choice question needs exactly one accepted option')
    } else for (const i of q.acceptedIds) if (!members[q.target]?.has(i)) error(at, `Accepted ID ${i} is not in the ${q.target} catalogue`)
    if (!q.presentations?.length) error(at, 'No presentation')

    for (const p of q.presentations ?? []) {
      const w = `${at}/${p.id}`
      if (p.stages[0]?.atMs !== 0) error(w, 'The first stage must start at 0')
      p.stages.forEach((s, i) => {
        if (i && s.atMs <= p.stages[i - 1]!.atMs) error(w, 'Stage times must increase')
        if (!s.assetIds.length) error(w, `Stage ${i} has no image`)
        for (const id of s.assetIds) {
          const a = assets.get(id)
          if (!a) error(w, `Missing image ${id}`)
          else if (a.animeId !== q.animeId) error(w, `Image ${id} is from a different show or adaptation`)
        }
        if (s.crop && !inUnit(s.crop)) error(w, `Stage ${i} crop is outside the image`)
        if (s.tiles && (new Set(s.tiles).size !== s.tiles.length || s.tiles.some(t => t < 0 || t > 15))) error(w, `Stage ${i} has invalid tiles`)
        if (i && JSON.stringify({ ...s, atMs: 0 }) === JSON.stringify({ ...p.stages[i - 1], atMs: 0 })) error(w, `Stage ${i} repeats the previous reveal`)
      })
      if (p.notes.length !== p.stages.length) error(w, 'Write one clue note per stage')
      const used = presentationAssets(p)
      if (['ladder', 'dna', 'connect'].includes(p.kind)) {
        const families = new Set(used.map(i => { const a = assets.get(i); return a?.family ?? a?.frameId }))
        if (used.length !== 3 || families.size !== 3) error(w, 'Needs three separate source frames')
        if (p.stages.length !== (p.kind === 'connect' ? 1 : 3)) error(w, 'Wrong number of stages')
      } else if (used.length !== 1) error(w, 'A single-picture presentation must use one source image')
      if (['zoom', 'tiles', 'pixel', 'spotlight', 'blur', 'silhouette'].includes(p.kind) && p.stages.length !== 3) error(w, 'A staged reveal needs three stages')
      if (p.kind === 'silhouette' && !p.stages.some(s => s.maskId)) error(w, 'Silhouette needs a reviewed mask')
    }
    const wants = { dna: 'dna', connect: 'connect', show: 'ladder' }[q.category as string]
    if (wants && !q.presentations.some(p => p.kind === wants)) error(at, `Category ${q.category} needs a ${wants} presentation`)
    if (q.category === 'posters' && questionAssets(q).some(i => !assets.get(i)?.masks?.length)) error(at, 'Posters need baked title masks')
    if (q.review.status === 'published' && !q.review.inspectedBy) error(at, 'Published without a named visual inspection')
    if (!pack.fixture && q.review.status === 'published' && !q.review.blindTestedBy) warn(at, 'Published without a blind test')
  }
  return issues
}
