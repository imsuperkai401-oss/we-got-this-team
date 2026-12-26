// node content/tools/ingest.ts <pack directory> [--originals <dir>]
// Reads <dir>/pack.json, bakes masks, writes hashed WebP derivatives to content/build.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join, resolve, sep } from 'node:path'
import sharp from 'sharp'
import { contentRoot, loadCatalogueSources, loadPacks } from '../../apps/server/src/content.ts'
import { validatePacks } from '../../apps/server/src/content-schema.ts'
import { findBars, measure } from './look.ts'
import type { AssetSource, BuiltAsset, Pack, PackSource } from '../../apps/server/src/content-schema.ts'

const widths = [480, 768]
const fullWidth = 1200

/** Runs work with one task per CPU, keeping results in the caller's order through the index. */
export const parallel = async <T>(items: T[], work: (item: T, index: number) => Promise<unknown>) => {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(items.length, availableParallelism()) }, async () => {
    while (next < items.length) { const i = next++; await work(items[i]!, i) }
  }))
}

export const buildAsset = async (a: AssetSource, originals: string, out: string): Promise<BuiltAsset> => {
  const path = resolve(originals, a.file)
  if (!path.startsWith(resolve(originals) + sep)) throw new Error('File is outside the originals directory')
  const upright = await sharp(path, { failOn: 'warning' }).rotate().toBuffer({ resolveWithObject: true })
  if (a.cut) {
    const { width: w, height: h } = upright.info, [x, y, cw, ch] = a.cut, cut = await sharp(upright.data).extract({ left: Math.round(x * w), top: Math.round(y * h), width: Math.floor(cw * w), height: Math.floor(ch * h) }).toBuffer({ resolveWithObject: true })
    upright.data = cut.data; upright.info = cut.info
  }
  // Baked black bars give older shows away and waste a small screen. Hand-masked pictures keep their coordinates.
  const trim = a.masks?.length ? null : await findBars(upright.data)
  if (trim) {
    const { width: w, height: h } = upright.info, cut = await sharp(upright.data).extract({ left: Math.round(trim[0] * w), top: Math.round(trim[1] * h), width: Math.floor(trim[2] * w), height: Math.floor(trim[3] * h) }).toBuffer({ resolveWithObject: true })
    upright.data = cut.data; upright.info = cut.info
  }
  const { width, height } = upright.info
  // Masks are opaque pixels in every derivative, so no later effect can uncover a title.
  const masks = (a.masks ?? []).map(([x, y, w, h]) =>
    `<rect x="${Math.floor(x * width)}" y="${Math.floor(y * height)}" width="${Math.ceil(w * width)}" height="${Math.ceil(h * height)}" fill="#15151d"/>`).join('')
  const masked = masks
    ? await sharp(upright.data).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${masks}</svg>`) }]).png().toBuffer()
    : upright.data
  const full = await sharp(masked).resize({ width: fullWidth, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true })
  const hash = createHash('sha256').update(full.data).digest('hex').slice(0, 32)
  const dir = join(out, 'assets', hash)
  mkdirSync(dir, { recursive: true })
  const put = (name: string, data: Buffer) => { writeFileSync(join(dir, name + '.tmp'), data); renameSync(join(dir, name + '.tmp'), join(dir, name)) }
  put('full.webp', full.data)
  const variants = widths.filter(w => w < full.info.width)
  for (const w of variants) put(`${w}.webp`, await sharp(masked).resize({ width: w }).webp({ quality: 80 }).toBuffer())
  const px = await sharp(masked).greyscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer()
  let bits = 0n
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits = bits << 1n | (px[y * 9 + x]! > px[y * 9 + x + 1]! ? 1n : 0n)
  return { ...a, hash, width: full.info.width, height: full.info.height, bytes: full.data.length, variants, dhash: bits.toString(16).padStart(16, '0'), look: await measure(full.data), ...(trim ? { trim: trim.map(v => Math.round(v * 1e4) / 1e4) as [number, number, number, number] } : {}) }
}

export const ingest = async (source: PackSource, originals: string, root = contentRoot): Promise<Pack> => {
  const out = join(root, 'build'), assets: BuiltAsset[] = [], failures: string[] = []
  await parallel(source.assets, async (a, i) => {
    try { assets[i] = await buildAsset(a, originals, out) } catch (e) { failures.push(`${a.id}: ${(e as Error).message}`) }
  })
  if (failures.length) throw new Error(`Missing or corrupt images:\n${failures.join('\n')}`)
  const pack: Pack = { ...source, assets }
  const { anime, named } = loadCatalogueSources(root)
  const others = loadPacks(root, !!source.fixture).filter(p => p.pack !== pack.pack && !!p.fixture === !!pack.fixture)
  const issues = validatePacks([...others, pack], anime, named)
  for (const i of issues.filter(i => i.level === 'warn')) if (!pack.fixture) console.warn(`warn  ${i.where}: ${i.message}`)
  const errors = issues.filter(i => i.level === 'error')
  if (errors.length) throw new Error(errors.map(i => `${i.where}: ${i.message}`).join('\n'))
  mkdirSync(join(out, pack.pack), { recursive: true })
  writeFileSync(join(out, pack.pack, 'pack.json'), JSON.stringify(pack))
  return pack
}

if (import.meta.main) {
  const dir = process.argv[2], flag = process.argv.indexOf('--originals')
  if (!dir || !existsSync(join(dir, 'pack.json'))) { console.error('Usage: npm run content:ingest -- <pack directory> [--originals <dir>]'); process.exit(2) }
  try {
    const pack = await ingest(JSON.parse(readFileSync(join(dir, 'pack.json'), 'utf8')), flag > 0 ? process.argv[flag + 1]! : join(dir, 'originals'))
    const live = pack.questions.filter(q => q.review.status === 'published').length
    console.log(`Built ${pack.pack}: ${pack.assets.length} images, ${pack.questions.length} questions (${live} published)`)
  } catch (e) { console.error((e as Error).message); process.exit(1) }
}
