// A browser that talks to the plain HTTP API: it keeps its cookie and can listen to the event stream.
import type { SocialEvent } from '../../packages/contracts/index.ts'

export class Browser {
  cookie = ''; events: SocialEvent[] = []; url: string
  private readonly stops: AbortController[] = []
  constructor(url: string, cookie = '') { this.url = url; this.cookie = cookie }
  async call(on: string, body?: unknown): Promise<{ status: number; body: any }> {
    const [method, path] = on.split(' ') as [string, string]
    const r = await fetch(`${this.url}/api/v1${path}`, { method, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), set = r.headers.get('set-cookie')
    if (set) this.cookie = /Max-Age=0/.test(set) ? '' : set.split(';')[0]!
    return { status: r.status, body: await r.json().catch(() => null) }
  }
  /** Calls and expects success. */
  async ok(on: string, body?: unknown) { const r = await this.call(on, body); if (r.status !== 200) throw new Error(`${on}: ${r.status} ${JSON.stringify(r.body)}`); return r.body }
  /** Calls and returns the error code. */
  async fails(on: string, body?: unknown): Promise<string> { const r = await this.call(on, body); if (r.status === 200) throw new Error(`${on} should fail, got ${JSON.stringify(r.body)}`); return `${r.status} ${r.body?.error?.code ?? r.body?.code}` }
  async guest(name: string) { return (await this.ok('POST /guest', { name, avatarId: 'fox' })).playerId as string }
  async join(username: string, password = `${username} loves pocky`, name = username) { const r = await this.ok('POST /account/register', { username, password, name }); return { id: r.account.playerId as string, code: r.recoveryCode as string, password } }
  async listen() {
    const stop = new AbortController(), r = await fetch(`${this.url}/api/v1/social/events`, { headers: { cookie: this.cookie }, signal: stop.signal }); this.stops.push(stop)
    if (r.status !== 200) throw new Error(`events: ${r.status}`)
    void (async () => { let text = ''; try { for await (const part of r.body!.pipeThrough(new TextDecoderStream() as any) as any) { text += part; for (let i; (i = text.indexOf('\n\n')) >= 0; text = text.slice(i + 2)) { const d = /^data: (.*)$/m.exec(text.slice(0, i)); if (d) this.events.push(JSON.parse(d[1]!)) } } } catch { /* closed */ } })()
    await this.event('hello')
  }
  async event<T extends SocialEvent['type']>(type: T, test: (e: Extract<SocialEvent, { type: T }>) => boolean = () => true, ms = 14_000): Promise<Extract<SocialEvent, { type: T }>> {
    for (const until = Date.now() + ms; Date.now() < until; await new Promise(ok => setTimeout(ok, 20))) { const e = this.events.find(e => e.type === type && test(e as never)); if (e) return e as never }
    throw new Error(`No ${type} event. Seen: ${JSON.stringify(this.events)}`)
  }
  close() { for (const s of this.stops) s.abort(); this.stops.length = 0 }
}
export const befriend = async (a: Browser, aId: string, b: Browser, bId: string) => { await a.ok('POST /friends/requests', { playerId: bId }); await b.ok(`POST /friends/requests/${aId}/accept`) }
