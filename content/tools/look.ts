// Measures a picture once, at import. The server later works out from these numbers what any crop or effect really shows.
import sharp from 'sharp'
import type { Look, Rect } from '../../apps/server/src/content-schema.ts'

const n = 12
/** Black bars baked into the file. Only matching pairs count, so a dark scene is never mistaken for a border. */
export const findBars = async (image: Buffer): Promise<Rect | null> => {
  const { data, info: { width: w, height: h } } = await sharp(image).greyscale().resize({ width: 240, height: 240, fit: 'inside', withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true })
  const black = (at: (i: number) => number, count: number) => { let sum = 0, max = 0; for (let i = 0; i < count; i++) { const v = data[at(i)]!; sum += v; if (v > max) max = v } return sum / count < 14 && max < 40 }
  const row = (y: number) => black(i => y * w + i, w), col = (x: number) => black(i => i * w + x, h)
  const run = (line: (i: number) => boolean, size: number, back: boolean) => { let k = 0; while (k < size / 3 && line(back ? size - 1 - k : k)) k++; return k }
  const pair = (a: number, b: number, size: number) => Math.min(a, b) >= 2 && Math.abs(a - b) <= Math.max(3, size * 0.04) && a < size / 3 && b < size / 3 ? [a + 1, b + 1] as const : [0, 0] as const
  const [t, b] = pair(run(row, h, false), run(row, h, true), h), [l, r] = pair(run(col, w, false), run(col, w, true), w)
  return t || l ? [l / w, t / h, (w - l - r) / w, (h - t - b) / h] : null
}

export const measure = async (image: Buffer): Promise<Look> => {
  const size = n * 16, base = sharp(image).removeAlpha().toColourspace('srgb')
  const px = await base.clone().resize(size, size, { fit: 'fill' }).raw().toBuffer()
  const light = new Uint8Array(n * n), detail = new Uint8Array(n * n), colour = new Uint8Array(48), hues = new Float64Array(12)
  const luma = (i: number) => 0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]!
  let vivid = 0
  for (let cy = 0; cy < n; cy++) for (let cx = 0; cx < n; cx++) {
    let sum = 0, sq = 0
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { const v = luma(((cy * 16 + y) * size + cx * 16 + x) * 3); sum += v; sq += v * v }
    light[cy * n + cx] = sum / 256; detail[cy * n + cx] = Math.min(255, 2 * Math.sqrt(Math.max(0, sq / 256 - (sum / 256) ** 2)))
  }
  const block = size / 4
  for (let i = 0; i < 16; i++) { const sum = [0, 0, 0]
    for (let y = 0; y < block; y++) for (let x = 0; x < block; x++) { const at = ((Math.floor(i / 4) * block + y) * size + i % 4 * block + x) * 3; for (let c = 0; c < 3; c++) sum[c]! += px[at + c]! }
    for (let c = 0; c < 3; c++) colour[i * 3 + c] = sum[c]! / block ** 2 }
  for (let i = 0; i < px.length; i += 12) { // every fourth pixel is plenty for a histogram
    const r = px[i]!, g = px[i + 1]!, b = px[i + 2]!, max = Math.max(r, g, b), d = max - Math.min(r, g, b); if (d < 12) continue
    const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    hues[Math.floor(h * 2) % 12]! += d; vivid += d
  }
  // Sharpness at a fixed width, so a large soft picture and a small crisp one compare fairly.
  const g = await base.clone().greyscale().resize({ width: 400 }).raw().toBuffer({ resolveWithObject: true }), w = g.info.width, step = g.info.channels, edges: number[] = []
  for (let y = 2; y < g.info.height - 2; y += 2) for (let x = 2; x < w - 2; x += 2) {
    const v = (dx: number, dy: number) => g.data[((y + dy) * w + x + dx) * step]!
    edges.push(Math.abs(4 * v(0, 0) - v(-1, 0) - v(1, 0) - v(0, -1) - v(0, 1)))
  }
  edges.sort((a, b) => a - b)
  const b64 = (a: Uint8Array) => Buffer.from(a).toString('base64')
  return { light: b64(light), detail: b64(detail), colour: b64(colour), hues: b64(Uint8Array.from(hues, v => vivid ? v / vivid * 255 : 0)), vivid: Math.round(vivid / (px.length / 12)), sharp: Math.round(edges[Math.floor(edges.length * 0.98)]!) }
}
