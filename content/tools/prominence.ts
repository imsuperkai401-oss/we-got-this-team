// npm run content:prominence: how well known each show and character is, from public Kitsu counts. Writes content/catalogue/prominence.tsv.
// Show popularity from AniList (content/catalogue/anilist.tsv) takes precedence; `--all` also refreshes those counts.
// These are outside popularity figures, never gameplay results. Existing rows are kept; --all fetches everything again.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { contentRoot } from '../../apps/server/src/content.ts'
import type { PackSource } from '../../apps/server/src/content-schema.ts'

const out = join(contentRoot, 'catalogue/prominence.tsv'), api = 'https://kitsu.app/api/edge'
const pack = (name: string) => JSON.parse(readFileSync(join(contentRoot, 'packs', name, 'pack.json'), 'utf8')) as PackSource
const rows = new Map<string, string[]>()
if (existsSync(out) && !process.argv.includes('--all')) for (const l of readFileSync(out, 'utf8').split('\n')) if (l && !l.startsWith('#')) { const c = l.split('\t'); rows.set(`${c[0]}/${c[1]}`, c) }
const get = async (path: string) => {
  for (let n = 0; ; n++) {
    try {
      const r = await fetch(api + path, { headers: { accept: 'application/vnd.api+json' }, signal: AbortSignal.timeout(20_000) })
      if (r.ok) return await r.json() as any
      throw new Error(`HTTP ${r.status}`)
    } catch (e) { if (n >= 4) throw e; await new Promise(ok => setTimeout(ok, 1500 * 2 ** n)) }
  }
}
const jobs: (() => Promise<void>)[] = []
const shows = new Map<string, string>()
for (const a of pack('anime-wide').assets) if (/^\d+$/.test(a.id.split('-')[1]!)) shows.set(a.animeId, a.id.split('-')[1]!)
for (const [id, kitsu] of shows) if (!rows.has(`anime/${id}`)) jobs.push(async () => {
  const x = (await get(`/anime/${kitsu}?fields[anime]=userCount,favoritesCount,startDate`)).data.attributes
  rows.set(`anime/${id}`, ['anime', id, String(x.userCount), String(x.startDate ?? '').slice(0, 4)])
})
for (const a of pack('anime-cast').assets) if (!rows.has(`character/${a.subjectId}`)) jobs.push(async () => {
  const x = await get(`/favorites?filter[itemType]=Character&filter[itemId]=${a.id.split('-')[1]}&page[limit]=1`)
  rows.set(`character/${a.subjectId}`, ['character', a.subjectId, String(x.meta.count), ''])
})
const save = () => writeFileSync(out, `# kind\tid\tpeople (shows: Kitsu library entries, characters: Kitsu favourites)\tyear\n${[...rows].sort((a, b) => a[0] < b[0] ? -1 : 1).map(r => r[1].join('\t')).join('\n')}\n`)
let failed = 0, done = 0
await Promise.all(Array.from({ length: 4 }, async () => { for (let j; j = jobs.shift();) { await j().catch(e => { failed++; console.error((e as Error).message) }); if (++done % 200 === 0) { save(); console.log(done) } } }))
save()
if (process.argv.includes('--all')) {
  const at = join(contentRoot, 'catalogue/anilist.tsv'), lines = readFileSync(at, 'utf8').split('\n'), now = new Map<string, number>()
  const ids = [...new Set(lines.filter(l => l && !l.startsWith('#')).map(l => l.split('\t')[1]!))]
  for (let i = 0; i < ids.length; i += 50) {
    const r = await fetch('https://graphql.anilist.co', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: `{Page(perPage:50){media(id_in:[${ids.slice(i, i + 50)}]){id popularity}}}` }) })
    if (!r.ok) throw new Error(`AniList: HTTP ${r.status}`)
    for (const m of (await r.json() as any).data.Page.media) now.set(String(m.id), m.popularity)
    await new Promise(ok => setTimeout(ok, 2200)) // AniList allows about 30 requests a minute
  }
  writeFileSync(at, lines.map(l => { const c = l.split('\t'), n = now.get(c[1]!); if (n) c[2] = String(n); return c.join('\t') }).join('\n'))
}
console.log(`${rows.size} rows, ${failed} failed`)
