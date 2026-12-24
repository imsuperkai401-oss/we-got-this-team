// Validates every built pack, or with --stats prints honest playable counts.
import { ContentStore, loadCatalogueSources, loadPacks } from '../../apps/server/src/content.ts'
import { validatePacks } from '../../apps/server/src/content-schema.ts'
import { normalize } from '../../packages/search/index.ts'

const packs = loadPacks(undefined, true).filter(p => !p.fixture)
const { anime, named } = loadCatalogueSources()
const store = new ContentStore()
if (process.argv.includes('--stats')) {
  const all = packs.flatMap(p => p.questions)
  console.log(JSON.stringify({
    fileValidated: all.length,
    visuallyInspected: all.filter(q => q.review.inspectedBy).length,
    blindTested: all.filter(q => q.review.blindTestedBy).length,
    quarantined: all.filter(q => q.review.status === 'quarantined').length,
    published: store.current.questions.length,
    catalogueTitles: anime.length,
    playable: store.stats().playable
  }, null, 2))
} else {
  const issues = validatePacks(packs, anime, named)
  const seen = new Map<string, string>()
  for (const a of anime) {
    if (!a.id || !a.label || !a.franchise || !a.genres.length) issues.push({ level: 'error', where: a.id, message: 'Incomplete catalogue row' })
    if (seen.has(a.id)) issues.push({ level: 'error', where: a.id, message: 'Duplicate catalogue ID' })
    seen.set(a.id, a.franchise)
  }
  const names = new Map<string, Set<string>>()
  for (const a of anime) for (const n of [a.label, ...a.aliases]) { const k = normalize(n); names.set(k, (names.get(k) ?? new Set()).add(a.id)) }
  for (const [n, ids] of names) if (ids.size > 1) issues.push({ level: 'warn', where: n, message: `Shared by ${[...ids].join(', ')}; the row detail must tell them apart` })
  for (const [kind, rows] of Object.entries(named)) for (const r of rows) if (!seen.has(r.animeId)) issues.push({ level: 'error', where: `${kind}/${r.id}`, message: `Unknown anime ${r.animeId}` })
  for (const i of issues) console.log(`${i.level.padEnd(5)} ${i.where}: ${i.message}`)
  const errors = issues.filter(i => i.level === 'error').length
  console.log(`${anime.length} titles, ${packs.length} real packs, ${store.current.questions.length} playable questions, ${errors} errors, ${issues.length - errors} warnings`)
  if (errors) process.exit(1)
}
