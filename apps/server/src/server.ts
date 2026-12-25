// HTTP and WebSocket front door.
import { isBotLevel } from './bot.ts'
import { createReadStream, readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { WebSocketServer } from 'ws'
import { duel, isRules, protocol, searchKinds } from '../../../packages/contracts/index.ts'
import type { CatalogueManifest, Presentation, Report } from '../../../packages/contracts/index.ts'
import { systemClock } from './clock.ts'
import type { Config } from './config.ts'
import { ContentStore } from './content.ts'
import { Hub, maxMessageBytes } from './hub.ts'
import { createGate, gatePage, sameSecret } from './gate.ts'
import { difficultyReport, reportPage } from './report.ts'
import { CommandError, checkRules } from './room.ts'
import type { Guest } from './room.ts'
import { equip, inventoryView, progressView } from './progress.ts'
import { createSaves, maxSaveBytes } from './save.ts'
import { Store } from './store.ts'

class HttpError extends Error {
  status: number; code: string
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code }
}
const cookieName = 'aniq_session'
/** Replies to browsers that accept gzip. Pictures are already compressed. */
const zipped = new WeakSet<ServerResponse>()
const textual = new Set(['.html', '.js', '.css', '.svg', '.json'])
const packed = new Map<string, Buffer>()
const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }

const tokenOf = (req: IncomingMessage) => req.headers.cookie?.split(';').map(c => c.trim()).find(c => c.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
const readJson = async (req: IncomingMessage, max = 65_536): Promise<any> => {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'json_required', 'Send application/json')
  const parts: Buffer[] = []
  let size = 0
  for await (const p of req) { size += (p as Buffer).length; if (size > max) throw new HttpError(413, 'too_large', 'Request is too large'); parts.push(p as Buffer) }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')) } catch { throw new HttpError(400, 'bad_json', 'Invalid JSON') }
}
const cleanName = (v: unknown) => {
  const s = typeof v === 'string' ? v.normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim() : ''
  if (!s || [...s].length > 20) throw new HttpError(400, 'bad_name', 'Names need 1 to 20 characters')
  return s
}

export const startServer = async (config: Config, content = new ContentStore({ fixtures: config.fixtures, drafts: config.drafts })) => {
  const store = new Store(config.database)
  const hub = new Hub({ clock: systemClock, timing: config.timing, store, content, maxRooms: config.maxRooms })
  const saves = config.saveKey ? createSaves(config.saveKey) : null
  const gate = config.password ? createGate(config.password, config.production) : null
  const arrivals = new Map<string, { count: number; reset: number }>()
  const address = (req: IncomingMessage) => (config.trustProxy && String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim()) || req.socket.remoteAddress || ''
  const throttle = (req: IncomingMessage, kind: string, max: number) => {
    const key = `${kind}:${address(req)}`, now = Date.now(), a = arrivals.get(key)
    if (!a || a.reset < now) { if (arrivals.size > 10_000) arrivals.clear(); arrivals.set(key, { count: 1, reset: now + 60_000 }) }
    else if (++a.count > max) throw new HttpError(429, 'rate_limited', 'Too many requests. Try again in a minute.')
  }
  const sameOrigin = (req: IncomingMessage) => {
    const o = req.headers.origin
    if (!o) return true // non-browser client; browsers always send Origin on sockets and writes
    if (config.origins.includes(o)) return true
    try { return new URL(o).host === req.headers.host } catch { return false }
  }
  const guestOf = (req: IncomingMessage) => { const t = tokenOf(req); return t ? store.guestByToken(t) : null }
  const need = (req: IncomingMessage): Guest => guestOf(req) ?? (() => { throw new HttpError(401, 'guest_required', 'Create a guest first') })()
  const reply = (res: ServerResponse, body: unknown, headers: Record<string, string> = {}, status = 200) => {
    const text = Buffer.from(JSON.stringify(body)), small = text.length < 1_400 || !zipped.has(res)
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers, ...(small ? {} : { 'content-encoding': 'gzip', vary: 'accept-encoding' }) })
    res.end(small ? text : gzipSync(text, { level: 5 }))
  }
  const cookie = (token: string) => ({ 'set-cookie': `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${config.production ? '; Secure' : ''}` })
  const file = async (req: IncomingMessage, res: ServerResponse, path: string, cache: string) => {
    const info = await stat(path).catch(() => null)
    if (!info?.isFile()) return false
    const etag = `"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { etag, 'cache-control': cache }).end(); return true }
    if (zipped.has(res) && textual.has(extname(path)) && info.size > 1_400) {
      const key = path + etag, body = packed.get(key) ?? gzipSync(readFileSync(path))
      packed.set(key, body)
      res.writeHead(200, { 'content-type': types[extname(path)]!, 'content-length': body.length, 'content-encoding': 'gzip', vary: 'accept-encoding', 'cache-control': cache, etag })
      res.end(req.method === 'HEAD' ? undefined : body); return true
    }
    res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream', 'content-length': info.size, 'cache-control': cache, etag })
    if (req.method === 'HEAD') res.end(); else createReadStream(path).on('error', () => res.destroy()).pipe(res)
    return true
  }

  const route = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://aniq'), path = url.pathname
    const method = req.method === 'HEAD' ? 'GET' : req.method ?? 'GET', on = `${method} ${path}`
    if (method !== 'GET' && !sameOrigin(req)) throw new HttpError(403, 'bad_origin', 'Cross-site request refused')

    const brandIcon = method === 'GET' && ['/aniq-q.svg', '/aniq-q-32.png', '/aniq-q-180.png'].includes(path)
    if (gate && on !== 'GET /api/v1/health' && !brandIcon && !gate.allowed(req)) {
      if (on === 'POST /api/v1/enter') {
        throttle(req, 'enter', 10)
        const attempt = await readJson(req) as { password?: unknown }
        if (!gate.matches(attempt?.password)) throw new HttpError(403, 'wrong_password', 'That password is not right')
        return reply(res, { status: 'ok' }, { 'set-cookie': gate.cookie })
      }
      if (method === 'GET' && !extname(path) && !path.startsWith('/api/')) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        res.end(req.method === 'HEAD' ? undefined : gatePage); return
      }
      throw new HttpError(401, 'password_required', 'This is a private game')
    }
    const image = /^\/assets\/([0-9a-f]{32})(?:\/(\d{2,4}))?\.webp$/.exec(path)
    if (image && method === 'GET') {
      const at = content.file(image[1]!, image[2] ? Number(image[2]) : undefined)
      if (at && await file(req, res, at, gate ? 'private, max-age=31536000, immutable' : 'public, max-age=31536000, immutable')) return
      throw new HttpError(404, 'not_found', 'No such image')
    }
    if (!path.startsWith('/api/')) {
      if (config.webRoot && method === 'GET') {
        const root = resolve(config.webRoot), at = resolve(root, '.' + decodeURIComponent(path))
        if (at === root || at.startsWith(root + sep)) {
          if (await file(req, res, at, 'no-cache')) return
          if (!extname(path) && await file(req, res, join(root, 'index.html'), 'no-cache')) return
        }
      }
      throw new HttpError(404, 'not_found', 'Not found')
    }
    if (on === 'GET /api/v1/health') return reply(res, { status: 'ok', protocol })
    if (on === 'GET /api/v1/content') return reply(res, content.stats())
    if (on === 'GET /api/v1/catalogues/manifest') {
      const manifest: CatalogueManifest = {}
      for (const k of searchKinds) { const c = content.current.catalogues[k]; if (c) manifest[k] = c.version }
      return reply(res, manifest, { 'cache-control': 'no-cache' })
    }
    const catalogue = /^\/api\/v1\/catalogues\/([a-z]+)\/([0-9a-f]+)$/.exec(path)
    if (catalogue && method === 'GET') {
      const c = content.catalogue(catalogue[1]!, catalogue[2]!)
      if (!c) throw new HttpError(404, 'catalogue_changed', 'Reload the catalogue manifest')
      return reply(res, c, { 'cache-control': 'public, max-age=31536000, immutable' })
    }
    if (on === 'POST /api/v1/guest') {
      const known = guestOf(req)
      if (!known) throttle(req, 'guest', config.production ? 30 : 10_000)
      const body = await readJson(req, known ? undefined : maxSaveBytes + 1_000), name = cleanName(body?.name), avatarId = body?.avatarId
      if (typeof avatarId !== 'string' || !/^[\w-]{1,40}$/.test(avatarId)) throw new HttpError(400, 'bad_avatar', 'Invalid avatar')
      if (known) {
        store.rename(known.id, name, avatarId)
        hub.guestChanged({ id: known.id, name, avatarId })
        return reply(res, { playerId: known.id, name, avatarId })
      }
      const kept = saves?.open(body?.save)
      if (kept) {
        const back = store.importPlayer(kept)
        store.rename(back.guest.id, name, avatarId)
        return reply(res, { playerId: back.guest.id, name, avatarId }, cookie(back.token))
      }
      const { guest, token } = store.createGuest(name, avatarId)
      return reply(res, { playerId: guest.id, name, avatarId }, cookie(token))
    }
    if (on === 'POST /api/v1/guest/link') {
      throttle(req, 'link', 10)
      const token = store.redeemLink(String((await readJson(req))?.code ?? ''))
      if (!token) throw new HttpError(404, 'bad_link', 'That code is wrong or has expired')
      const g = store.guestByToken(token)!
      return reply(res, { playerId: g.id, name: g.name, avatarId: g.avatarId }, cookie(token))
    }

    if (path === '/api/v1/admin/report' && method === 'GET') {
      // Lists every answer, so it needs its own key even inside a private game. Any user name works.
      if (!config.adminKey) throw new HttpError(404, 'not_found', 'Not found')
      const given = Buffer.from(/^Basic (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '', 'base64').toString('utf8')
      if (!given) { res.writeHead(401, { 'www-authenticate': 'Basic realm="AniQ report", charset="UTF-8"', 'cache-control': 'no-store' }).end('Key needed'); return }
      throttle(req, 'admin', 20)
      if (!sameSecret(given.slice(given.indexOf(':') + 1), config.adminKey)) { res.writeHead(401, { 'www-authenticate': 'Basic realm="AniQ report", charset="UTF-8"', 'cache-control': 'no-store' }).end('Wrong key'); return }
      const report = difficultyReport(store, content.current, content.stats().modes)
      if (url.searchParams.get('format') === 'json') return reply(res, report)
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" })
      res.end(req.method === 'HEAD' ? undefined : reportPage(report)); return
    }

    // Also for first-time visitors, who have no identity until they start a match.
    if (on === 'POST /api/v1/availability') {
      const rules = (await readJson(req))?.rules
      if (!isRules(rules)) throw new HttpError(400, 'bad_rules', 'Invalid rules')
      throttle(req, 'availability', 120)
      return reply(res, hub.available(guestOf(req)?.id ?? null, rules))
    }

    const me = need(req)
    if (on === 'POST /api/v1/me/link') return reply(res, store.createLink(me.id))
    if (on === 'GET /api/v1/me/collection') return reply(res, store.collection(me.id, content.current))
    if (on === 'GET /api/v1/me/progress') return reply(res, progressView(me.id, store.profile(me.id), Date.now()))
    if (on === 'GET /api/v1/me/inventory') return reply(res, inventoryView(store.profile(me.id)))
    if (on === 'PUT /api/v1/me/equipped') {
      const change = await readJson(req), profile = store.profile(me.id)
      const wrong = typeof change === 'object' && change && !Array.isArray(change) ? equip(profile, change) : 'Send the slots to change'
      if (wrong) throw new HttpError(400, 'bad_equip', wrong)
      store.saveProfile(me.id, profile)
      return reply(res, inventoryView(profile))
    }
    if (on === 'GET /api/v1/me/history') {
      const limit = Number(url.searchParams.get('limit') ?? 20), before = Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER)
      if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(before)) throw new HttpError(400, 'bad_page', 'Ask for 1 to 100 matches')
      return reply(res, { matches: store.history(me.id, limit, before) })
    }
    if (on === 'GET /api/v1/me/save') {
      throttle(req, 'save', 120)
      return reply(res, { save: saves?.pack(store.exportPlayer(me.id)) ?? null, savedAt: Date.now() })
    }
    if (on === 'GET /api/v1/match/live') return reply(res, hub.liveMatch(me.id))
    const earned = /^\/api\/v1\/matches\/([0-9a-f-]{36})\/rewards$/.exec(path)
    if (earned && method === 'GET') {
      const r = store.rewards(me.id, earned[1]!)
      if (!r) throw new HttpError(404, 'not_found', 'No rewards of yours for that match')
      return reply(res, r)
    }
    if (on === 'GET /api/v1/me/spoilers') return reply(res, { excluded: store.excluded(me.id) })
    if (on === 'PUT /api/v1/me/spoilers') {
      const items = (await readJson(req))?.excluded, known = new Set([...content.current.anime.values()].flatMap(a => [a.id, a.franchise]))
      if (!Array.isArray(items) || items.length > 5000 || !items.every(i => typeof i === 'string' && known.has(i))) throw new HttpError(400, 'bad_spoilers', 'Unknown show in the spoiler list')
      store.setExcluded(me.id, items)
      hub.exclusionsChanged(me.id)
      return reply(res, { excluded: store.excluded(me.id) })
    }
    if (on === 'GET /api/v1/me/presets') return reply(res, { presets: store.presets(me.id) })
    const preset = /^\/api\/v1\/me\/presets\/([^/]{1,120})$/.exec(path)
    if (preset && (method === 'PUT' || method === 'DELETE')) {
      const name = cleanName(decodeURIComponent(preset[1]!))
      if (method === 'DELETE') store.deletePreset(me.id, name)
      else {
        const rules = await readJson(req)
        if (!isRules(rules)) throw new HttpError(400, 'bad_rules', 'Invalid rules')
        checkRules(rules, content.current)
        if (store.presets(me.id).length >= 50) throw new HttpError(409, 'too_many', 'Delete a preset first')
        store.savePreset(me.id, name, rules)
      }
      return reply(res, { presets: store.presets(me.id) })
    }
    if (path === '/api/v1/queue') {
      if (method === 'GET') return reply(res, hub.queueStatus(me.id))
      if (method === 'DELETE') { hub.dequeue(me.id); return reply(res, { status: 'idle' }) }
      if (method === 'POST') {
        const rules = (await readJson(req))?.rules
        if (!isRules(rules)) throw new HttpError(400, 'bad_rules', 'Invalid rules')
        return reply(res, hub.enqueue(me, rules))
      }
    }
    if (on === 'POST /api/v1/practice') {
      const body = await readJson(req), level = body?.level, rules = body?.rules ?? duel
      if (!isBotLevel(level)) throw new HttpError(400, 'bad_level', 'Choose easy, normal or hard')
      if (!isRules(rules)) throw new HttpError(400, 'bad_rules', 'Invalid rules')
      return reply(res, hub.practice(me, level, rules))
    }
    if (on === 'GET /api/v1/upcoming') {
      const room = hub.roomOf(me.id)
      return reply(res, room?.upcoming() ?? { matchId: null, assets: [] })
    }
    const review = /^\/api\/v1\/matches\/([0-9a-f-]{36})\/review$/.exec(path)
    if (review && method === 'GET') {
      const r = store.review(review[1]!, me.id)
      if (!r) throw new HttpError(404, 'not_found', 'No finished match of yours has that ID')
      return reply(res, r)
    }
    if (on === 'POST /api/v1/reports') {
      const r = await readJson(req) as Report
      if (!['crop', 'answer', 'spoiler', 'title-leak', 'other'].includes(r?.reason) || (r.note !== undefined && (typeof r.note !== 'string' || r.note.length > 500))) throw new HttpError(400, 'bad_report', 'Invalid report')
      const question = hub.roomOf(me.id)?.questionId(String(r.matchId), String(r.instanceId))
      if (!question) throw new HttpError(404, 'not_found', 'Report a question after its reveal, before the next match')
      throttle(req, 'report', 30)
      store.report(me.id, question, r)
      return reply(res, { status: 'ok' })
    }
    if (on === 'POST /api/v1/telemetry/presentation') {
      const { matchId, instanceId, stage, skewMs, decodeMs, prepareMs, cacheHit, dropped } = await readJson(req) as Presentation
      if (typeof matchId !== 'string' || matchId.length > 64 || typeof instanceId !== 'string' || instanceId.length > 64 || !Number.isInteger(stage) || !Number.isFinite(skewMs) ||
        ![decodeMs, prepareMs].every(v => v === undefined || Number.isFinite(v))) throw new HttpError(400, 'bad_telemetry', 'Invalid measurement')
      throttle(req, 'telemetry', 600)
      store.presentation(me.id, { matchId, instanceId, stage, skewMs, ...(decodeMs !== undefined ? { decodeMs } : {}), ...(prepareMs !== undefined ? { prepareMs } : {}), cacheHit: !!cacheHit, dropped: !!dropped })
      return reply(res, { status: 'ok' })
    }
    throw new HttpError(404, 'not_found', 'Not found')
  }

  const server = createServer((req, res) => {
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('referrer-policy', 'same-origin')
    if (/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) zipped.add(res)
    route(req, res).catch(e => {
      const known = e instanceof HttpError, rule = e instanceof CommandError, uri = e instanceof URIError
      if (!known && !rule && !uri) console.error('Request failed', req.method, e)
      if (res.headersSent) return res.destroy()
      reply(res, { code: known || rule ? e.code : uri ? 'bad_url' : 'internal', message: known || rule ? e.message : uri ? 'Invalid address' : 'Something went wrong' }, {}, known ? e.status : rule || uri ? 400 : 500)
    })
  })
  const sockets = new WebSocketServer({ noServer: true, maxPayload: maxMessageBytes, handleProtocols: p => p.has(protocol) ? protocol : false })
  server.on('upgrade', (req, socket, head) => {
    const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
    socket.on('error', () => {})
    if (new URL(req.url ?? '/', 'http://aniq').pathname !== '/ws') return refuse('404 Not Found')
    if (!sameOrigin(req)) return refuse('403 Forbidden')
    if (gate && !gate.allowed(req)) return refuse('401 Unauthorized')
    if (!req.headers['sec-websocket-protocol']?.split(',').some(p => p.trim() === protocol)) return refuse('400 Bad Request')
    const guest = guestOf(req)
    if (!guest) return refuse('401 Unauthorized')
    sockets.handleUpgrade(req, socket, head, ws => hub.attach(ws, guest))
  })
  await new Promise<void>((ok, bad) => { server.once('error', bad); server.listen(config.port, config.host, ok) })
  const { port } = server.address() as { port: number }
  return {
    port, hub, store, content, server,
    async stop() {
      hub.close()
      sockets.close()
      server.closeAllConnections()
      await new Promise(ok => server.close(ok))
      for (const c of sockets.clients) c.terminate()
      await new Promise(ok => setTimeout(ok, 20))
      store.close()
    }
  }
}
