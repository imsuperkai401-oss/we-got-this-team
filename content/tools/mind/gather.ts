// Step 1 of the Mind Games pipeline: lists every still the permitted sources offer for each show, with where it came from.
// node content/tools/mind/gather.ts [shows]      Writes data/mind/candidates.json. Safe to run again: finished shows are kept.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { contentRoot, loadCatalogueSources } from '../../../apps/server/src/content.ts'

export const work = resolve(contentRoot, '../data/mind')
export type Candidate = { id: string; animeId: string; url: string; episode: number; season: string; title: string; site: 'kitsu' | 'crunchyroll' }
const want = Number(process.argv[2] ?? 300), most = 48, out = join(work, 'candidates.json')
const nap = (ms: number) => new Promise(ok => setTimeout(ok, ms))
const ask = async (url: string, body?: unknown): Promise<any> => {
  for (let n = 0; ; n++) {
    const r = await fetch(url, { signal: AbortSignal.timeout(30_000), ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), headers: body ? { 'content-type': 'application/json' } : { accept: 'application/vnd.api+json' } }).catch(() => null)
    if (r?.ok) return r.json()
    if (r?.status === 404) return null
    if (n > 5) throw new Error(`${url.slice(0, 80)}: ${r?.status ?? 'no answer'}`)
    await nap(Number(r?.headers.get('retry-after') ?? 2 ** n) * 1000 + 500)
  }
}
/** Even picks from the whole run, so a set is not all from the first three episodes. */
export const spread = <T>(xs: T[], n: number) => xs.length <= n ? xs : Array.from({ length: n }, (_, i) => xs[Math.floor(i * xs.length / n)]!)

if (import.meta.main) {
  mkdirSync(work, { recursive: true })
  const { anime } = loadCatalogueSources(), known = new Set(anime.map(a => a.id))
  const rows = readFileSync(join(contentRoot, 'catalogue/anilist.tsv'), 'utf8').split('\n').filter(l => l && !l.startsWith('#')).map(l => l.split('\t'))
  const owner = new Map(rows.map(r => [Number(r[1]), r[0]!])), pack = JSON.parse(readFileSync(join(contentRoot, 'packs/anime-wide/pack.json'), 'utf8'))
  const kitsu = new Map<string, Set<string>>()
  for (const a of pack.assets) { const id = /^aw-(\d+)-/.exec(a.id)?.[1]; if (id) kitsu.set(a.animeId, (kitsu.get(a.animeId) ?? new Set()).add(id)) }
  const chosen = rows.filter(r => known.has(r[0]!)).sort((a, b) => Number(b[2]) - Number(a[2]))
  const fields = 'id isAdult format episodes title{romaji english} streamingEpisodes{title thumbnail} relations{edges{relationType node{id type format}}}'
  const media = new Map<number, any>()
  const load = async (ids: number[]) => { for (let i = 0; i < ids.length; i += 25) { const r = await ask('https://graphql.anilist.co', { query: `query($ids:[Int]){Page(perPage:50){media(id_in:$ids,type:ANIME){${fields}}}}`, variables: { ids: ids.slice(i, i + 25) } }); for (const m of r.data.Page.media) media.set(m.id, m); await nap(900) } }
  const all: Record<string, Candidate[]> = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {}
  await load(chosen.map(r => Number(r[1])).filter(i => i))
  // Later seasons count as the same show unless the catalogue lists them as a title of their own.
  const family = new Map<string, number[]>(chosen.map(r => [r[0]!, [Number(r[1])]]))
  for (let step = 0; step < 3; step++) {
    const more: number[] = []
    for (const [id, list] of family) for (const m of [...list]) for (const e of media.get(m)?.relations.edges ?? []) {
      if (!['SEQUEL', 'PREQUEL'].includes(e.relationType) || !['TV', 'TV_SHORT', 'ONA'].includes(e.node.format) || list.includes(e.node.id) || (owner.has(e.node.id) && owner.get(e.node.id) !== id)) continue
      list.push(e.node.id); if (!media.has(e.node.id)) more.push(e.node.id)
    }
    await load([...new Set(more)])
  }
  console.log(`${media.size} seasons of ${family.size} shows`)
  const episodes = async (k: string): Promise<{ n: number; url: string; title: string }[]> => {
    const first = await ask(`https://kitsu.app/api/edge/anime/${k}/episodes?page[limit]=20&page[offset]=0`), found = [...first?.data ?? []], total = first?.meta?.count ?? 0
    for (const at of spread(Array.from({ length: Math.ceil(total / 20) - 1 }, (_, i) => (i + 1) * 20), 4)) found.push(...(await ask(`https://kitsu.app/api/edge/anime/${k}/episodes?page[limit]=20&page[offset]=${at}`))?.data ?? [])
    return found.flatMap((e: any) => e.attributes.thumbnail?.original ? [{ n: e.attributes.number, url: String(e.attributes.thumbnail.original).split('?')[0]!, title: e.attributes.canonicalTitle ?? '' }] : [])
  }
  const ready = () => Object.values(all).filter(c => c.length >= 24).length
  const queue = chosen.filter(r => !all[r[0]!])
  const one = async () => {
    for (let r; ready() < want && (r = queue.shift());) {
      const id = r[0]!, list: Candidate[] = [], seen = new Set<string>(), seasons = family.get(id)!.filter(m => media.get(m) && !media.get(m).isAdult)
      const add = (c: Omit<Candidate, 'id' | 'animeId'>) => { if (seen.has(c.url) || !/^https:\/\/(media\.kitsu\.app|img1\.ak\.crunchyroll\.com)\//.test(c.url)) return; seen.add(c.url); list.push({ id: `${id}~${list.length}`, animeId: id, ...c }) }
      const ks = new Set(kitsu.get(id) ?? [])
      for (const m of seasons.slice(0, 5)) for (const x of (await ask(`https://kitsu.app/api/edge/mappings?filter[externalSite]=anilist/anime&filter[externalId]=${m}&include=item&fields[anime]=id`))?.included ?? []) if (x.type === 'anime') ks.add(x.id)
      for (const k of ks) for (const e of await episodes(k)) add({ url: e.url, episode: e.n, season: `kitsu:${k}`, title: e.title, site: 'kitsu' })
      for (const m of seasons) for (const e of media.get(m).streamingEpisodes) if (e.thumbnail) add({ url: e.thumbnail.replace(/^http:/, 'https:'), episode: Number(/Episode (\d+)/i.exec(e.title)?.[1] ?? 0), season: `anilist:${m}`, title: e.title, site: 'crunchyroll' })
      all[id] = spread(list, most)
      if (Object.keys(all).length % 20 === 0) { writeFileSync(out, JSON.stringify(all)); console.log(Object.keys(all).length, 'shows read,', ready(), 'with 24 or more stills') }
    }
  }
  await Promise.all([one(), one(), one(), one()])
  writeFileSync(out, JSON.stringify(all)); console.log('done', Object.keys(all).length, 'shows,', ready(), 'with 24 or more,', Object.values(all).flat().length, 'stills')
}
