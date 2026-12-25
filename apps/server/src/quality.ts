// Decides which pictures are fit to play, from their measurements and the vision scan. Nothing is deleted: a held-back picture stays in its pack and is listed for review.
import { normalize } from '../../../packages/search/index.ts'
import { overlap, richness } from './clues.ts'
import type { View } from './clues.ts'
import type { BuiltAsset, Rect } from './content-schema.ts'
import type { Vision } from './evidence.ts'

export type FlagCode = 'near_black' | 'too_bright' | 'empty' | 'blurred' | 'low_resolution' | 'title_visible' | 'name_visible' | 'text' | 'cut_off_subject' | 'black_bars' | 'duplicate' | 'curated_exclusion'
/** `block`: not played unless a person approves it. `review`: played, but worth a look. `fixed`: repaired automatically. */
export type Flag = { code: FlagCode; level: 'block' | 'review' | 'fixed'; detail: string }

const squash = (s: string) => normalize(s).replace(/[^\p{L}\p{N}]/gu, '')
const pairs = (s: string) => { const m = new Map<string, number>(); for (let i = 0; i < s.length - 1; i++) { const k = s.slice(i, i + 2); m.set(k, (m.get(k) ?? 0) + 1) } return m }
/** Text recognition misreads letters, so compare letter pairs: 1 is identical. */
const alike = (a: string, b: string) => {
  const x = pairs(a), y = pairs(b); let same = 0
  for (const [k, n] of x) same += Math.min(n, y.get(k) ?? 0)
  return 2 * same / Math.max(1, a.length + b.length - 2)
}
/** Is one of these names readable in the text? Short names must match exactly, because misreadings are full of them. */
export const spells = (found: string[], names: string[]): string | null => {
  const words = found.map(squash).filter(Boolean), all = words.join('')
  for (const name of names) {
    const n = squash(name)
    // Two or three Latin letters prove nothing; two kanji can already be a name.
    if (n.length < (/^[\p{Script=Latin}\p{N}]+$/u.test(n) ? 4 : 2)) continue
    if (n.length >= 6 ? all.includes(n) || words.some(w => w.length >= 5 && alike(w, n) >= 0.72) : words.includes(n)) return name
  }
  return null
}

export const inspect = (a: BuiltAsset, v: View, seen: Vision | undefined, portrait: boolean, names: { titles: string[]; subject: string[] }): Flag[] => {
  const out: Flag[] = [], add = (code: FlagCode, level: Flag['level'], detail: string) => out.push({ code, level, detail })
  if (a.trim) add('black_bars', 'fixed', `Kept ${Math.round(a.trim[2] * 100)}% by ${Math.round(a.trim[3] * 100)}% of the original`)
  const s = v.sight
  if (s) {
    const light = s.light.reduce((x, y) => x + y, 0) / s.light.length, lit = s.light.filter(x => x >= 30).length / s.light.length, rich = richness(s), white = s.light.filter(x => x > 244).length / s.light.length
    if (light < 24 || lit < 0.22) add('near_black', 'block', `Average brightness ${Math.round(light)} of 255; ${Math.round(lit * 100)}% of it is lit`)
    else if (light < 36) add('near_black', 'review', `Average brightness ${Math.round(light)} of 255`)
    if (!portrait && (light > 238 || white > 0.8)) add('too_bright', 'block', `Average brightness ${Math.round(light)} of 255`)
    else if (!portrait && light > 222) add('too_bright', 'review', `Average brightness ${Math.round(light)} of 255`)
    if (rich < (portrait ? 0.1 : 0.12)) add('empty', 'block', `Only ${Math.round(rich * 100)}% of it has visible detail`)
    else if (rich < 0.2) add('empty', 'review', `Only ${Math.round(rich * 100)}% of it has visible detail`)
    // Portraits are small files, enlarged before measuring, so their edges read softer than they look.
    if (s.sharp < (portrait ? 11 : 17)) add('blurred', 'block', `Edge strength ${s.sharp}`)
    else if (s.sharp < (portrait ? 18 : 27)) add('blurred', 'review', `Edge strength ${s.sharp}`)
  }
  if (a.width * a.height < (portrait ? 40_000 : 60_000)) add('low_resolution', a.width * a.height < 25_000 ? 'block' : 'review', `${a.width} by ${a.height}`)
  // The scan read the original file, so words under a baked mask are already hidden.
  const texts = (seen?.text ?? []).filter(t => t[4] >= 0.6 && !a.masks?.some(m => overlap(m, [t[0], t[1], t[2], t[3]]) > t[2] * t[3] * 0.6)), words = texts.map(t => t[5])
  if (texts.length) {
    const title = spells(words, names.titles), subject = portrait ? spells(words, names.subject) : null, area = texts.reduce((n, t) => n + t[2] * t[3], 0), read = words.join(' ').slice(0, 60)
    if (title) add('title_visible', 'block', `Reads "${read}", like "${title}"`)
    else if (subject) add('name_visible', 'block', `Reads "${read}", like "${subject}"`)
    else if (area > (portrait ? 0.03 : 0.05)) add('text', 'review', `Text covers ${Math.round(area * 100)}%: "${read}"`)
  }
  const f = v.faces[0]
  if (f && portrait && (f[1] < 0.004 || f[0] < 0.004 || f[0] + f[2] > 0.996)) add('cut_off_subject', 'review', 'The face touches the edge')
  return out
}

/** The scan ran on the original file; the game shows what is left after trimming. */
export const afterTrim = <T extends readonly number[]>(box: T, trim?: Rect): T => {
  if (!trim) return box
  const [x, y, w, h, ...rest] = box as unknown as number[], x0 = Math.max(0, (x! - trim[0]) / trim[2]), y0 = Math.max(0, (y! - trim[1]) / trim[3])
  return [x0, y0, Math.min(1 - x0, w! / trim[2]), Math.min(1 - y0, h! / trim[3]), ...rest] as unknown as T
}
