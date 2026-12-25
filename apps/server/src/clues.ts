// Works out what a stage really shows, and plans stages that each add something. Pure: uses the measurements made at import.
import type { Mode, Tier } from '../../../packages/contracts/index.ts'
import type { Look, Presentation, Rect } from './content-schema.ts'

export type Sight = { light: Uint8Array; detail: Uint8Array; colour: Uint8Array; hues: Uint8Array; vivid: number; sharp: number }
/** Everything known about one picture. `faces` and `focus` come from the vision scan or the curation manifest. */
export type View = { sight: Sight | null; faces: Rect[]; focus: [number, number] | null; /** 0 to 100 when a curator said how much the subject dominates. */ prominence?: number }
type Stage = Presentation['stages'][number]
/** `seen`: share of the picture on screen. `clue`: share of the picture's own detail that can be made out. `light`: average brightness of what is on screen. */
export type Shown = { seen: number; clue: number; light: number }

const n = 12
export const sightOf = (l: Look): Sight => {
  const bytes = (s: string) => new Uint8Array(Buffer.from(s, 'base64'))
  return { light: bytes(l.light), detail: bytes(l.detail), colour: bytes(l.colour), hues: bytes(l.hues), vivid: l.vivid, sharp: l.sharp }
}
/** How much a cell can tell a player. Flat or black cells tell nothing. */
const worth = (s: Sight, i: number) => s.light[i]! < 14 ? 0 : Math.min(1, s.detail[i]! / 60) * Math.min(1, s.light[i]! / 45)
export const richness = (s: Sight) => { let sum = 0; for (let i = 0; i < n * n; i++) sum += worth(s, i); return sum / (n * n) }

/** What one stage shows of one picture. */
export const shown = (s: Sight, stage: Pick<Stage, 'effect' | 'crop' | 'tiles' | 'pixelWidth' | 'blurFraction'>): Shown => {
  const [x, y, w, h] = stage.crop ?? [0, 0, 1, 1], tiles = stage.tiles ? new Set(stage.tiles) : null
  let area = 0, got = 0, all = 0, light = 0
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const i = r * n + c, value = worth(s, i); all += value
    if (tiles && !tiles.has(Math.floor(r / 3) * 4 + Math.floor(c / 3))) continue
    const part = Math.max(0, Math.min(x + w, (c + 1) / n) - Math.max(x, c / n)) * Math.max(0, Math.min(y + h, (r + 1) / n) - Math.max(y, r / n)) * n * n
    area += part; got += value * part; light += s.light[i]! * part
  }
  // Coarse pixels and blur keep large shapes and lose fine ones.
  const keeps = stage.effect === 'pixel' && stage.pixelWidth ? Math.min(1, stage.pixelWidth / 60) : stage.effect === 'blur' && stage.blurFraction ? Math.min(1, 0.0035 / stage.blurFraction) : 1
  return { seen: area / (n * n), clue: all ? got / all * keeps : 0, light: area ? light / area : 0 }
}
/** The absolute amount to look at, so a small share of a rich picture can beat a large share of an empty one. */
const usable = (s: Sight, x: Shown) => x.clue * richness(s)

export const overlap = (a: readonly number[], b: readonly number[]) => Math.max(0, Math.min(a[0]! + a[2]!, b[0]! + b[2]!) - Math.max(a[0]!, b[0]!)) * Math.max(0, Math.min(a[1]! + a[3]!, b[1]! + b[3]!) - Math.max(a[1]!, b[1]!))
/** The part that would give the answer away: the largest face, or where one normally is in a portrait. */
const secret = (v: View, portrait: boolean): Rect | null => v.faces[0] ?? (v.focus ? [Math.max(0, v.focus[0] - 0.12), Math.max(0, v.focus[1] - 0.12), 0.24, 0.24] : portrait ? [0.28, 0.12, 0.44, 0.34] : null)

/** Least a player must be able to make out at the start, and the most, by difficulty. */
export const opening = { light: 34, clue: 0.16, usable: 0.05, seen: 0.7 } as const
/** Every later clue must add at least this share of the whole. */
export const gain = 0.08
/** Reasons a set of stages would be unfair or pointless. Empty means it is fine. */
export const faultsOf = (stages: Presentation['stages'], view: (id: string) => View): string[] => {
  const out: string[] = []
  let before: Shown | null = null, last = ''
  stages.forEach((stage, i) => {
    const id = stage.assetIds.at(-1)!, s = view(id).sight
    if (!s) return
    const x = shown(s, stage)
    if (i === 0) {
      if (x.light < opening.light) out.push('opening_dark')
      if (x.clue < opening.clue || usable(s, x) < opening.usable) out.push('opening_empty')
      if (stages.length > 1 && stage.effect !== 'flash' && x.clue > 0.9) out.push('opening_reveals_all')
    } else if (id === last && stage.effect !== 'flash' && x.clue < before!.clue + gain) out.push('stage_adds_nothing')
    if (i && stage.effect === 'still' && x.light < 16) out.push('final_dark')
    before = x; last = id
  })
  return [...new Set(out)]
}

const sizes = { zoom: [0.56, 0.5, 0.44], tiles: [9, 7, 6], tiles2: [13, 12, 11], pixel: [18, 15, 12], pixel2: [48, 42, 36], blur: [0.02, 0.024, 0.028], blur2: [0.009, 0.01, 0.012] } as const
const square = (cx: number, cy: number, size: number): Rect => {
  const place = (c: number) => Math.min(1 - size, Math.max(0, c - size / 2))
  return [Math.round(place(cx) * 1e4) / 1e4, Math.round(place(cy) * 1e4) / 1e4, size, size]
}
/** A window with something to look at, away from the give-away when the question is meant to be hard. */
const window = (v: View, size: number, level: number, portrait: boolean, random: () => number): Rect => {
  const s = v.sight, hide = secret(v, portrait), at = [0, 0.25, 0.5, 0.75, 1]
  const spots = at.flatMap(y => at.map(x => square(size / 2 + x * (1 - size), size / 2 + y * (1 - size), size)))
  if (!s) return spots[Math.floor(random() * spots.length)]!
  const rich = richness(s)
  return spots.map(crop => {
    const x = shown(s, { effect: 'zoom', crop }), face = hide ? overlap(crop, hide) / (hide[2] * hide[3]) : 0
    // Hard questions want a modest clue; easy ones the best there is.
    const aim = [0.55, 0.42, 0.32][level]!, poor = x.light < opening.light + 6 || x.clue < opening.clue + 0.04 || x.clue * rich < opening.usable * 1.15
    return { crop, cost: (poor ? 5 - x.clue - x.light / 255 : 0) + Math.abs(x.clue - aim) + face * [0.15, 0.7, 1.1][level]! + random() * 0.12 }
  }).reduce((a, b) => b.cost < a.cost ? b : a).crop
}
const around = (r: Rect, size: number) => square(r[0] + r[2] / 2, r[1] + r[3] / 2, size)
const tilePair = (v: View, level: number, portrait: boolean, random: () => number): [number[], number[]] => {
  const s = v.sight, hide = secret(v, portrait)
  const order = Array.from({ length: 16 }, (_, t) => {
    const box: Rect = [t % 4 / 4, Math.floor(t / 4) / 4, 0.25, 0.25]
    const face = hide ? overlap(box, hide) * 16 : 0, x = s ? shown(s, { effect: 'tiles', tiles: [t] }) : { clue: 1 / 16, light: 128, seen: 0 }
    return { t, cost: face * [0.6, 1.4, 2][level]! - Math.min(0.12, x.clue) * 6 + (x.light < 24 ? 0.6 : 0) + random() * 0.5 }
  }).sort((a, b) => a.cost - b.cost).map(x => x.t)
  let first: number = sizes.tiles[level]!
  // Open one more tile until there is enough to go on, without ever showing most of the picture.
  if (s) while (first < 10) { const x = shown(s, { effect: 'tiles', tiles: order.slice(0, first) }); if (x.clue >= opening.clue && usable(s, x) >= opening.usable && x.light >= opening.light) break; first++ }
  return [order.slice(0, first), order.slice(0, Math.max(first + 3, sizes.tiles2[level]!))]
}

export type ClueInput = { presentation: Presentation; category: string; mode: Mode; tier: Tier; boss?: boolean; random: () => number; view: (id: string) => View; clueOrder?: string[] }
/** How much a picture tells on its own, for putting the hardest picture of a set first. */
export const giveaway = (v: View) => v.prominence !== undefined ? v.prominence / 100 : (v.faces[0] ? 0.3 + Math.min(0.5, v.faces[0][2] * v.faces[0][3] * 4) : 0) + (v.sight ? richness(v.sight) * 0.3 : 0.15)

export const cluesFor = (c: ClueInput): Presentation => {
  const p = c.presentation, memory = c.mode === 'memory', set = ['ladder', 'connect', 'dna'].includes(p.kind), single = c.category === 'scenes' || c.category === 'cast'
  if (!memory && !set && !single) return p
  let ids = [...new Set(p.stages.flatMap(s => s.assetIds))]
  if (set && ids.length !== 3) return p
  const level = c.mode === 'mastery' || c.boss ? 2 : c.tier === 'easy' ? 0 : c.tier === 'medium' ? 1 : 2, portrait = c.category === 'cast'
  if (set) {
    const order = c.clueOrder
    if (order && order.length === 3 && order.every(i => ids.includes(i))) ids = [...order]
    else { const end = p.kind === 'dna' ? ids.pop() : undefined; ids.sort((a, b) => giveaway(c.view(a)) - giveaway(c.view(b))); if (end) ids.push(end) }
  }
  const times = c.mode === 'speedrun' ? [0, 3_000, 6_500] : [0, 7_000, 14_000]
  const shows = (i: number) => set ? p.kind === 'dna' ? ids.slice(0, i + 1) : [ids[i]!] : [ids[0]!]
  const last: Stage = { atMs: times[2]!, assetIds: shows(2), effect: 'still' }
  const make = (kind: 'zoom' | 'tiles' | 'pixel' | 'blur'): Stage[] => {
    const a = c.view(shows(0).at(-1)!), b = c.view(shows(1).at(-1)!)
    if (kind === 'tiles') {
      const [one, two] = tilePair(a, level, portrait, c.random)
      return [{ atMs: times[0]!, assetIds: shows(0), effect: 'tiles', tiles: one }, { atMs: times[1]!, assetIds: shows(1), effect: 'tiles', tiles: set ? tilePair(b, level, portrait, c.random)[1] : two }, last]
    }
    if (kind === 'zoom') {
      const one = window(a, sizes.zoom[level]!, level, portrait, c.random), wide = 0.86 - 0.06 * level
      return [{ atMs: times[0]!, assetIds: shows(0), effect: 'zoom', crop: one }, { atMs: times[1]!, assetIds: shows(1), effect: 'zoom', crop: set ? window(b, wide, 0, portrait, c.random) : around(one, wide) }, last]
    }
    const of = (i: 0 | 1): Stage => kind === 'pixel'
      ? { atMs: times[i]!, assetIds: shows(i), effect: 'pixel', pixelWidth: (i ? sizes.pixel2 : sizes.pixel)[level]! }
      : { atMs: times[i]!, assetIds: shows(i), effect: 'blur', blurFraction: (i ? sizes.blur2 : sizes.blur)[level]! }
    return [of(0), of(1), last]
  }
  if (memory) {
    const tries = [0, 1, 2].map(() => tilePair(c.view(ids[0]!), level, portrait, c.random)[0])
    const flash = (atMs: number, visibleMs: number, tiles?: number[]): Stage => ({ atMs, assetIds: [ids[0]!], effect: 'flash', visibleMs, ...(tiles ? { tiles } : {}) })
    return { ...p, stages: [flash(0, 1000, tries[0]), flash(times[1]!, 2000), { ...last, assetIds: [ids[0]!] }] }
  }
  const wanted = p.kind === 'ladder' ? 'zoom' : p.kind === 'dna' ? 'tiles' : p.kind === 'connect' ? 'pixel' : p.kind === 'zoom' || p.kind === 'pixel' || p.kind === 'blur' ? p.kind : 'tiles'
  // A dark or flat picture can make one effect useless. Try the others before accepting it.
  let best: { stages: Stage[]; faults: number; kind: typeof wanted } | undefined
  for (const kind of [wanted, 'zoom', 'tiles', 'zoom'] as const) {
    const stages = make(kind), faults = faultsOf(stages, c.view).length
    if (!best || faults < best.faults) best = { stages, faults, kind }
    if (!faults) break
  }
  return { ...p, ...(set ? {} : { id: best!.kind, kind: best!.kind }), stages: best!.stages, notes: ['Detail', 'More context', 'Full frame'] }
}
