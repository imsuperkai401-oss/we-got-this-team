// Starts one real server and connects independent clients through the shipped adapter.
import { WebSocket } from 'ws'
import { createAniqClient } from '../../packages/client/index.ts'
import type { AniqClient } from '../../packages/client/index.ts'
import type { Room, Rules, ServerMessage } from '../../packages/contracts/index.ts'
import { search } from '../../packages/search/index.ts'
import { defaultTiming } from '../../apps/server/src/config.ts'
import type { Config, Timing } from '../../apps/server/src/config.ts'
import { startServer } from '../../apps/server/src/server.ts'
import { fixtures, questionOf, wrongFor } from './world.ts'

export type Live = Awaited<ReturnType<typeof serve>>
export const serve = async (timing: Partial<Timing> = {}, config: Partial<Config> = {}) => {
  const app = await startServer({
    host: '127.0.0.1', port: 0, database: ':memory:', production: false, fixtures: true, drafts: false, password: null, origins: [], trustProxy: false, maxRooms: 100, webRoot: null,
    timing: { ...defaultTiming, leadMs: 100, revealMs: 60, ...timing }, ...config
  }, fixtures())
  return { ...app, url: `http://127.0.0.1:${app.port}`, stop: () => { for (const b of Bot.all) b.client.close(); return app.stop() } }
}
export class Bot {
  static all = new Set<Bot>()
  client: AniqClient
  name: string
  cookie = ''
  log: ServerMessage[] = []
  sockets: WebSocket[] = []
  url: string
  constructor(url: string, name: string) {
    this.url = url; this.name = name
    Bot.all.add(this)
    this.client = createAniqClient(url, {
      fetch: async (input, init) => {
        const res = await fetch(input, { ...init, headers: { ...init?.headers as Record<string, string>, ...(this.cookie ? { cookie: this.cookie } : {}) } })
        const set = res.headers.get('set-cookie')
        if (set) this.cookie = set.split(';')[0]!
        return res
      },
      socket: (u, p) => { const s = new WebSocket(u, p, { headers: { cookie: this.cookie } }); this.sockets.push(s); return s as any }
    })
    this.client.subscribe(m => this.log.push(m))
  }
  async enter() { await this.client.guest(this.name, 'fox'); await this.client.connect(); return this }
  get room(): Room { return this.client.room! }
  until(test: (r: Room) => boolean, ms = 15_000): Promise<Room> {
    return new Promise((ok, bad) => {
      const check = () => { const r = this.client.room; if (r && test(r)) { clearTimeout(t); off(); ok(r) } }
      const t = setTimeout(() => { off(); bad(new Error(`${this.name} timed out in ${this.client.room?.phase} (${this.client.room?.reason})`)) }, ms)
      const off = this.client.subscribe(check)
      check()
    })
  }
  get target() { return { matchId: this.room.matchId!, instanceId: this.room.question!.instanceId } }
  /** Downloads every image of the question, as a browser would, then reports readiness. */
  async prepare() {
    const q = this.room.question!
    const sizes = await Promise.all(q.assets.map(async a => (await (await fetch(this.url + a.url)).arrayBuffer()).byteLength))
    if (sizes.some(n => !n)) throw new Error('Empty image')
    return this.client.send({ type: 'prepared', hashes: q.assets.map(a => a.hash), ...this.target })
  }
  oracle() { return questionOf(fixtures().current, this.room.question!.assets.map(a => a.hash)) }
  /** Types a query and presses Enter: the highlighted local result is sent by ID. */
  async type(query: string) {
    const input = this.room.question!.input
    if (input.kind !== 'search') throw new Error('Not a search question')
    const picked = search(await this.client.catalogue(input.target, input.catalogueVersion), query)[0]
    if (!picked) return { picked: null, status: null }
    const r = await this.client.send({ type: 'guess', selectedId: picked.id, ...this.target })
    return { picked, status: r.type === 'ack' ? r.status : null }
  }
  async guess(right: boolean) {
    const q = this.oracle(), r = await this.client.send({ type: 'guess', selectedId: right ? q.acceptedIds[0]! : wrongFor(fixtures().current, q), ...this.target })
    return r.type === 'ack' ? r.status : null
  }
}
export const lobby = async (url: string, names: string[], rules: Rules) => {
  const bots = await Promise.all(names.map(n => new Bot(url, n).enter()))
  await bots[0]!.client.send({ type: 'create', rules })
  for (const b of bots.slice(1)) await b.client.send({ type: 'join', code: bots[0]!.room.code })
  await Promise.all(bots.map(b => b.until(r => r.players.length === names.length)))
  return bots
}
export const begin = async (bots: Bot[]) => {
  await Promise.all(bots.map(b => b.client.send({ type: 'ready', ready: true, revision: b.room.revision })))
  await bots[0]!.until(r => r.players.every(p => p.ready))
  await bots[0]!.client.send({ type: 'start', revision: bots[0]!.room.revision })
}
/** Everyone prepares, then all wait for the same scheduled start. */
export const openQuestion = async (bots: Bot[], after?: string) => {
  await Promise.all(bots.map(b => b.until(r => r.phase === 'preparing' && r.question!.instanceId !== after)))
  await Promise.all(bots.map(b => b.prepare()))
  await Promise.all(bots.map(b => b.until(r => r.phase === 'active')))
}
