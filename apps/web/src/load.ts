// Loading that expects bad connections. Everything a question needs goes through here before the player reports ready.
import type { Asset, SearchCatalogue, SearchKind } from '../../../packages/contracts/index.ts'
import { prepare } from '../../../packages/search/index.ts'
import { client } from './live.ts'

const wait = (ms: number) => new Promise(ok => setTimeout(ok, ms))
const within = <T,>(ms: number, p: Promise<T>) => { let t: ReturnType<typeof setTimeout>; return Promise.race([p, new Promise<never>((_, bad) => { t = setTimeout(() => bad(new Error('Too slow')), ms) })]).finally(() => clearTimeout(t)) }

/** Decodes into the element that will be shown. A retry asks for the smaller version, which is quicker and skips a damaged cached copy. */
export const decodeInto = async (img: HTMLImageElement, asset: Asset, wanted: () => boolean) => {
  for (let n = 0; ; n++) {
    try {
      if (n && img.closest('.link-grid')) img.src = asset.url
      else if (n) img.src = `${asset.url.replace(/\.webp$/, '/480.webp')}?try=${n}`
      await within(n ? 4_000 : 6_000, img.decode())
      if (!img.naturalWidth) throw new Error('Empty picture')
      return
    } catch (e) { if (n >= 2 || !wanted()) throw e; await wait(250 * 3 ** n) }
  }
}

/** The next pictures, decoded and held so the browser cannot drop them. Never more than `keep` at once. */
const keep = 12, held = new Map<string, HTMLImageElement>()
let looking = 0
export const lookAhead = async () => {
  const mine = ++looking
  const { assets } = await client.upcoming()
  for (const a of assets) { // one at a time and at low priority, so the picture being played always comes first
    if (mine !== looking) return
    if (held.has(a.url)) continue // the server names the size the next question will show
    const i = new Image()
    i.fetchPriority = 'low'; i.src = a.url
    held.set(a.url, i)
    while (held.size > keep) held.delete(held.keys().next().value!)
    await within(10_000, i.decode()).catch(() => { held.delete(a.url) })
  }
}

/** Fetches, checks and indexes one search list. Keeps trying while the question still needs it. */
export const searchReady = async (kind: SearchKind, version: string, wanted: () => boolean): Promise<SearchCatalogue> => {
  for (let n = 0; ; n++) {
    try { const c = await within(8_000, client.catalogue(kind, version)); prepare(c); return c } catch (e) {
      if (!wanted()) throw e
      if (n) client.forgetCatalogue(kind, version) // a request that never answers must not be waited on again
      await wait(Math.min(2_000, 300 * 2 ** n))
    }
  }
}
/** Loads the search lists before a match, so the first question does not wait for them. */
export const warmSearch = async () => {
  const lists = await client.manifest()
  for (const kind of ['anime', 'character'] as const) if (lists[kind]) await searchReady(kind, lists[kind], () => false)
}
