// Step 2: downloads the candidate stills and measures them. node content/tools/mind/pictures.ts
// Writes 960 px working copies to data/mind/stills and data/mind/measured.json. Safe to run again.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { findBars, measure } from '../look.ts'
import { work } from './gather.ts'
import type { Candidate } from './gather.ts'

export type Measured = Candidate & { width: number; height: number; sharp: number; bright: number; dhash: string; hash: string; trim?: [number, number, number, number]; error?: string }
if (import.meta.main) {
  const all = Object.values(JSON.parse(readFileSync(join(work, 'candidates.json'), 'utf8')) as Record<string, Candidate[]>).filter(l => l.length >= 10).flat()
  const stills = join(work, 'stills'), out = join(work, 'measured.json'), done = new Map((existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) as Measured[] : []).map(m => [m.url, m]))
  mkdirSync(stills, { recursive: true })
  const todo = all.filter(c => !done.has(c.url)); let n = 0
  const save = () => writeFileSync(out, JSON.stringify(all.flatMap(c => { const m = done.get(c.url); return m ? [{ ...m, ...c }] : [] })))
  const one = async (c: Candidate) => {
    let data: Buffer | null = null
    for (let k = 0; k < 4 && !data; k++) { const r = await fetch(c.url, { signal: AbortSignal.timeout(30_000) }).catch(() => null); if (r?.ok && Number(r.headers.get('content-length') ?? 0) < 12e6) data = Buffer.from(await r.arrayBuffer()); else if (r && r.status < 500 && r.status !== 429) break; else await new Promise(ok => setTimeout(ok, 800 * 2 ** k)) }
    try {
      if (!data) throw new Error('not downloaded')
      const bars = await findBars(data), info = await sharp(data).metadata(), W = info.width!, H = info.height!
      let img = sharp(data); if (bars) img = sharp(await img.extract({ left: Math.round(bars[0] * W), top: Math.round(bars[1] * H), width: Math.floor(bars[2] * W), height: Math.floor(bars[3] * H) }).png().toBuffer())
      const small = await img.resize({ width: 960, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true }), look = await measure(small.data), light = [...Buffer.from(look.light, 'base64')]
      const px = await sharp(small.data).greyscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer(); let bits = 0n
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits = bits << 1n | (px[y * 9 + x]! > px[y * 9 + x + 1]! ? 1n : 0n)
      writeFileSync(join(stills, `${c.id}.webp`), small.data)
      done.set(c.url, { ...c, width: bars ? Math.floor(bars[2] * W) : W, height: bars ? Math.floor(bars[3] * H) : H, sharp: look.sharp, bright: Math.round(light.reduce((a, b) => a + b, 0) / light.length), dhash: bits.toString(16).padStart(16, '0'), hash: createHash('sha256').update(data).digest('hex').slice(0, 16), ...(bars ? { trim: bars } : {}) })
    } catch (e) { done.set(c.url, { ...c, width: 0, height: 0, sharp: 0, bright: 0, dhash: '', hash: '', error: String((e as Error).message).slice(0, 80) }) }
    if (++n % 500 === 0) { save(); console.log(n, 'of', todo.length) }
  }
  let i = 0; await Promise.all(Array.from({ length: 10 }, async () => { while (i < todo.length) await one(todo[i++]!) }))
  save(); const all2 = [...done.values()]; console.log('done', all2.filter(m => !m.error).length, 'usable,', all2.filter(m => m.error).length, 'failed')
}
