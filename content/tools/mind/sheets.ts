// Step 4: drops pictures that cannot be used and lays the rest out for review, one or two sheets per show.
// node content/tools/mind/sheets.ts [only shows not laid out yet]   -> data/mind/sheets/<show>-<n>.jpg and data/mind/review.json
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { hamming } from '../../../apps/server/src/content-schema.ts'
import { loadCatalogueSources } from '../../../apps/server/src/content.ts'
import { loadEvidence } from '../../../apps/server/src/evidence.ts'
import { contentRoot } from '../../../apps/server/src/content.ts'
import { parallel } from '../ingest.ts'
import { work } from './gather.ts'
import type { Measured } from './pictures.ts'

type Seen = { faces?: number[][]; text?: [number, number, number, number, number, string][]; error?: string }
export type Listed = { id: string; cell: number; flags: string[] }
export const perSheet = 20, most = 40
const read = <T>(f: string) => JSON.parse(readFileSync(join(work, f), 'utf8')) as T

if (import.meta.main) {
  const { anime } = loadCatalogueSources(), names = new Map(anime.map(a => [a.id, a])), people = loadEvidence(contentRoot).shows
  const measured = read<Measured[]>('measured.json'), scan = read<Record<string, Seen>>('scan.json'), file = join(work, 'review.json')
  const review: Record<string, { sheets: string[]; pictures: Listed[] }> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  const dropped: Record<string, number> = {}, drop = (why: string) => { dropped[why] = (dropped[why] ?? 0) + 1; return false }
  const words = (m: Measured) => (scan[m.id]?.text ?? []).filter(t => t[4] > 0.6 && t[5].trim().length > 1)
  const usable = measured.filter(m => {
    if (m.error) return drop('not downloaded')
    if (m.width < 600) return drop('too small')
    if (m.sharp < 22) return drop('blurred')
    if (m.bright < 28 || m.bright > 225) return drop('too dark or too bright')
    if (!scan[m.id]) return drop('not scanned')
    if (m.width / m.height < 1.2 || m.width / m.height > 2.5) return drop('odd shape')
    const area = words(m).reduce((n, t) => n + t[2] * t[3], 0)
    if (area > 0.02 || words(m).some(t => t[1] > 0.72 && t[2] > 0.18)) return drop('writing on it')
    return true
  })
  const shows = new Map<string, Measured[]>()
  for (const m of usable) shows.set(m.animeId, [...shows.get(m.animeId) ?? [], m])
  mkdirSync(join(work, 'sheets'), { recursive: true })
  const todo = [...shows].filter(([id]) => !review[id]).map(([id, all]) => {
    const kept: Measured[] = []
    // Places and things matter more here than portraits, so large faces go to the back of the queue.
    const face = (m: Measured) => Math.max(0, ...(scan[m.id]!.faces ?? []).map(f => f[2]! * f[3]!))
    for (const m of [...all].sort((a, b) => Number(face(a) > 0.09) - Number(face(b) > 0.09) || Number(words(a).length > 0) - Number(words(b).length > 0) || a.episode - b.episode)) if (!kept.some(k => k.hash === m.hash || hamming(k.dhash, m.dhash) <= 9)) kept.push(m); else drop('nearly the same as another')
    return [id, kept.slice(0, most), face] as const
  }).filter(([, l]) => l.length >= 8).sort(([a], [b]) => (people.get(b)?.people ?? 0) - (people.get(a)?.people ?? 0))
  const W = 376, H = 212, cols = 4
  await parallel(todo as unknown as (typeof todo)[number][], async ([id, list, face]) => {
    const sheets: string[] = []
    for (let s = 0; s * perSheet < list.length; s++) {
      const part = list.slice(s * perSheet, (s + 1) * perSheet), rows = Math.ceil(part.length / cols), title = `${names.get(id)!.label}`.replace(/[<&>]/g, ' ')
      const tiles = await Promise.all(part.map(async (m, i) => ({ input: await sharp(join(work, 'stills', `${m.id}.webp`)).resize(W - 6, H - 6, { fit: 'contain', background: '#000' }).toBuffer(), left: i % cols * W + 3, top: 36 + Math.floor(i / cols) * H + 3 })))
      const labels = part.map((_, i) => `<rect x="${i % cols * W + 3}" y="${36 + Math.floor(i / cols) * H + 3}" width="42" height="28" fill="#ff0"/><text x="${i % cols * W + 24}" y="${36 + Math.floor(i / cols) * H + 24}" font-size="21" font-weight="bold" font-family="sans-serif" text-anchor="middle">${s * perSheet + i + 1}</text>`).join('')
      const height = 36 + rows * H, name = `${id}-${s + 1}.jpg`
      await sharp({ create: { width: W * cols, height, channels: 3, background: '#111' } }).composite([...tiles, { input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W * cols}" height="${height}">${labels}<text x="8" y="25" fill="#fff" font-size="21" font-family="sans-serif">${title} (${id})</text></svg>`), left: 0, top: 0 }]).jpeg({ quality: 84 }).toFile(join(work, 'sheets', name))
      sheets.push(name)
    }
    review[id] = { sheets, pictures: list.map((m, i) => ({ id: m.id, cell: i + 1, flags: [...(words(m).length ? ['some_text'] : []), ...(face(m) > 0.09 ? ['large_face'] : []), ...(m.width < 900 ? ['small_original'] : [])] })) }
  })
  writeFileSync(file, JSON.stringify(review))
  const v = Object.values(review); console.log(`${todo.length} shows laid out now; ${v.length} in all, ${v.reduce((n, r) => n + r.pictures.length, 0)} pictures, ${v.reduce((n, r) => n + r.sheets.length, 0)} sheets`); console.log('dropped', dropped)
}
