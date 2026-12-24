// npm run content:counts: how far every picture has got. Each stage is counted separately and never rounded up.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ContentStore, contentRoot, loadCatalogueSources, loadPacks } from '../../apps/server/src/content.ts'
import { validatePacks } from '../../apps/server/src/content-schema.ts'
import type { PackSource } from '../../apps/server/src/content-schema.ts'

const { anime, named } = loadCatalogueSources(), built = new Map(loadPacks(undefined, true).filter(p => !p.fixture).map(p => [p.pack, p]))
const bad = new Set(validatePacks([...built.values()], anime, named).filter(i => i.level === 'error').map(i => i.where.split('/').pop()))
const total = { candidate: 0, downloaded: 0, verified: 0, 'playable (private, drafts on)': 0, approved: 0 }, rows: Record<string, typeof total> = {}
for (const d of readdirSync(join(contentRoot, 'packs'))) {
  const dir = join(contentRoot, 'packs', d); if (!existsSync(join(dir, 'pack.json'))) continue
  const p = JSON.parse(readFileSync(join(dir, 'pack.json'), 'utf8')) as PackSource, b = built.get(p.pack); if (p.fixture) continue
  // Verified: downloaded, decoded, converted and free of errors. Playable: questions whose every picture is verified.
  const good = new Set((b?.assets ?? []).filter(a => !bad.has(a.id) && existsSync(join(contentRoot, 'build/assets', a.hash, 'full.webp'))).map(a => a.id))
  const plays = (b?.questions ?? []).filter(q => q.review.status !== 'quarantined' && !bad.has(q.id) && q.presentations.some(x => x.stages.every(s => s.assetIds.every(i => good.has(i)))))
  rows[p.pack] = {
    candidate: p.assets.length, downloaded: p.assets.filter(a => { const f = join(dir, 'originals', a.file); return existsSync(f) && statSync(f).size > 0 }).length, verified: good.size,
    'playable (private, drafts on)': plays.length, approved: plays.filter(q => q.review.status === 'published').length
  }
  for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += rows[p.pack]![k]
}
console.table({ ...rows, total })
console.log('candidate, downloaded and verified count pictures; playable and approved count questions, which can reuse a picture.')
const drafts = new ContentStore({ drafts: true }).current
console.log(`${new Set(drafts.questions.map(q => q.animeId)).size} shows, ${drafts.questions.filter(q => q.category === 'cast').length} characters, ${drafts.questions.length} questions with drafts on; ${new ContentStore().current.questions.length} approved for a public game.`)
