// Step 7: one row per finished evidence set, for checking by eye, plus the list a curator fills in.
// node content/tools/mind/set-sheets.ts [out directory]   -> data/mind/sets/*.jpg and curation-manifest.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import type { OverlayOptions } from 'sharp'
import { contentRoot, loadCatalogueSources } from '../../../apps/server/src/content.ts'
import type { MindPack } from '../../../apps/server/src/mind-content.ts'
import { ContentStore } from '../../../apps/server/src/content.ts'
import { parallel } from '../ingest.ts'
import { work } from './gather.ts'

const out = process.argv[2] ?? join(work, 'sets'), perPage = 8, W = 268, H = 151, side = 0, top = 26, foot = 30, row = top + H + foot
const pack = JSON.parse(readFileSync(join(contentRoot, 'build/mind-evidence/evidence.json'), 'utf8')) as MindPack
const names = new Map(loadCatalogueSources().anime.map(a => [a.id, a.label])), assets = new Map(pack.assets.map(a => [a.id, a])), rated = new Map((new ContentStore({ drafts: true }).current.mind ?? []).map(q => [q.id, q]))
const xml = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)
mkdirSync(out, { recursive: true })
const sets = [...pack.sets].sort((a, b) => names.get(a.animeId)!.localeCompare(names.get(b.animeId)!) || a.id.localeCompare(b.id)), pages: (typeof sets)[] = []
for (let i = 0; i < sets.length; i += perPage) pages.push(sets.slice(i, i + perPage))
const pageOf = new Map(pages.flatMap((p, n) => p.map((s, i) => [s.id, { sheet: `sets-${String(n + 1).padStart(3, '0')}.jpg`, row: i + 1 }] as const)))
await parallel(pages, async (page, n) => {
  const width = side + 7 * W, height = page.length * row, tiles: OverlayOptions[] = [], text: string[] = []
  for (const [r, s] of page.entries()) {
    const q = rated.get(s.id)
    text.push(`<text x="6" y="${r * row + 19}" font-size="16" fill="#ff0" font-weight="bold">${xml(`${names.get(s.animeId)}  ·  ${s.id}${s.boss ? '  ·  THE BLACK CASE' : ''}${q ? `  ·  ${q.tier} ${q.difficulty.score}` : ''}`)}</text>`)
    for (const [i, e] of s.evidence.entries()) {
      tiles.push({ input: await sharp(join(contentRoot, 'build/assets', assets.get(e.asset)!.hash, 'full.webp')).resize(W - 4, H, { fit: 'contain', background: '#000' }).toBuffer(), left: side + i * W + 2, top: r * row + top })
      const say = e.about.length > 42 ? [e.about.slice(0, e.about.lastIndexOf(' ', 42)), e.about.slice(e.about.lastIndexOf(' ', 42) + 1).slice(0, 44)] : [e.about]
      text.push(`<text x="${i * W + 5}" y="${r * row + top + H + 11}" font-size="10.5" fill="#fff"><tspan fill="#8ef">${i ? i : 'OPEN'} ${e.category} ${e.strength}</tspan></text><text x="${i * W + 5}" y="${r * row + top + H + 22}" font-size="9.5" fill="#ccc">${xml(say.join(' ').slice(0, 58))}</text>`)
    }
  }
  await sharp({ create: { width, height, channels: 3, background: '#161616' } }).composite([...tiles, { input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="sans-serif">${text.join('')}</svg>`) }]).jpeg({ quality: 78 }).toFile(join(out, `sets-${String(n + 1).padStart(3, '0')}.jpg`))
})
const manifest = {
  version: 1, note: 'Pictures were filtered automatically, then described by AI reviewers from contact sheets, and arranged into sets by rule. No person has looked at them yet. Every "decision" is empty for that reason.',
  howTo: 'To correct something, add a file to content/curation: {"version":1,"author":"…","questions":{"<set id>":{"exclude":"why"}},"assets":{"<picture id>":{"exclude":"why"}}}. "tier" and "difficulty" work on set IDs. Excluding a picture drops its set.',
  sets: sets.map(s => ({ id: s.id, anime: names.get(s.animeId), animeId: s.animeId, ...pageOf.get(s.id)!, blackCase: !!s.boss, tier: rated.get(s.id)?.tier ?? null, difficulty: rated.get(s.id)?.difficulty.score ?? null, reviewedBy: s.review.by, decision: null, pictures: s.evidence.map((e, i) => ({ slot: i, id: e.asset, category: e.category, strength: e.strength, about: e.about, width: assets.get(e.asset)!.width, source: assets.get(e.asset)!.source, decision: null })) }))
}
writeFileSync(join(out, 'curation-manifest.json'), JSON.stringify(manifest, null, 1))
console.log(`${sets.length} sets on ${pages.length} sheets in ${out}`)
