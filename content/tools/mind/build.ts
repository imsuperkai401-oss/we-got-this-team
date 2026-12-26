// Fetches and builds the evidence pictures at deploy time. A few missing pictures only cost the sets that use them.
// node content/tools/mind/build.ts [pack directory]   -> content/build/<pack>/evidence.json
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { contentRoot, loadCatalogueSources } from '../../../apps/server/src/content.ts'
import type { BuiltAsset } from '../../../apps/server/src/content-schema.ts'
import { checkMind } from '../../../apps/server/src/mind-content.ts'
import type { MindPack, MindSource } from '../../../apps/server/src/mind-content.ts'
import { download } from '../fetch.ts'
import { buildAsset, parallel } from '../ingest.ts'

const dir = process.argv[2] ?? join(contentRoot, 'packs/mind-evidence'), source = JSON.parse(readFileSync(join(dir, 'evidence.json'), 'utf8')) as MindSource
const missing = new Set(download(dir, source.assets).map(a => a.id)), built = new Map<string, BuiltAsset>(), out = join(contentRoot, 'build')
// A picture that has not changed since the last build is taken over as it is.
const last = join(out, source.pack, 'evidence.json'), same = (a: object, b: object) => Object.entries(a).every(([k, v]) => JSON.stringify((b as Record<string, unknown>)[k]) === JSON.stringify(v)) && !('cut' in b && !('cut' in a))
if (existsSync(last)) { const before = new Map((JSON.parse(readFileSync(last, 'utf8')) as MindPack).assets.map(a => [a.id, a])); for (const a of source.assets) { const b = before.get(a.id); if (b && same(a, b) && existsSync(join(out, 'assets', b.hash, 'full.webp'))) built.set(a.id, b) } }
await parallel(source.assets, async a => {
  if (built.has(a.id)) return
  if (missing.has(a.id)) return
  try { built.set(a.id, await buildAsset(a, join(dir, 'originals'), out)) } catch (e) { missing.add(a.id); console.warn(`${a.id}: ${(e as Error).message}`) }
})
const sets = source.sets.filter(s => s.evidence.every(e => built.has(e.asset))), used = new Set(sets.flatMap(s => s.evidence.map(e => e.asset)))
const pack: MindPack = { ...source, assets: source.assets.flatMap(a => used.has(a.id) ? [built.get(a.id)!] : []), sets }
const wrong = checkMind([pack], new Map(loadCatalogueSources().anime.map(a => [a.id, a])))
if (wrong.length) throw new Error(wrong.map(w => `${w.where}: ${w.message}`).join('\n'))
// More than this and something is wrong with the sources rather than with a picture.
if (sets.length < source.sets.length * 0.9) throw new Error(`Only ${sets.length} of ${source.sets.length} evidence sets could be built`)
mkdirSync(join(out, source.pack), { recursive: true }); writeFileSync(join(out, source.pack, 'evidence.json'), JSON.stringify(pack))
console.log(`Built ${source.pack}: ${sets.length} of ${source.sets.length} sets, ${pack.assets.length} pictures`)
