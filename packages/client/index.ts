// Framework-independent AniQ client. No DOM or React dependency.
import { isSearchCatalogue, isServerMessage } from '../contracts/validate.ts'
import { protocol } from '../contracts/aniq-contract-v1.ts'
import type { SearchCatalogue, SearchKind } from '../contracts/aniq-contract-v1.ts'
import type { ClientMessage, Command, Room, Rules, ServerMessage } from '../contracts/types.ts'
import type { AvailabilityReply, CatalogueManifest, GuestReply, Upcoming } from '../contracts/aniq-extensions-v1.ts'

type SocketLike = {
  readyState: number
  send(data: string): void
  close(code?: number, reason?: string): void
  onopen: ((e: any) => void) | null
  onclose: ((e: any) => void) | null
  onerror: ((e: any) => void) | null
  onmessage: ((e: any) => void) | null
}
export type ClientOptions = {
  /** Injection points for Node tests. Browsers use the globals and the session cookie. */
  fetch?: typeof fetch
  socket?: (url: string, protocol: string) => SocketLike
  now?: () => number
  reconnect?: boolean
}
export type Status = 'offline' | 'connecting' | 'online' | 'replaced'
export type Reply = Extract<ServerMessage, { type: 'ack' | 'synced' }>
export class AniqError extends Error {
  code: string
  retryable: boolean
  requestId: string | undefined
  constructor(code: string, message: string, retryable: boolean, requestId?: string) {
    super(message); this.code = code; this.retryable = retryable; this.requestId = requestId
  }
}
export type AniqClient = ReturnType<typeof createAniqClient>

// randomUUID only exists on HTTPS pages and localhost; phones on a home network use plain HTTP.
const newId = () => [...globalThis.crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('')
const syncSamples = 5
/** A stalled phone connection never answers and never fails, so everything short gets a limit. */
const patience = 12_000

export const createAniqClient = (baseUrl: string, options: ClientOptions = {}) => {
  const http = options.fetch ?? globalThis.fetch.bind(globalThis)
  const openSocket = options.socket ?? ((url: string, p: string) => new WebSocket(url, p) as unknown as SocketLike)
  // Monotonic-derived local clock, so a device clock change mid-match cannot move the timeline.
  const origin = Date.now() - performance.now()
  const now = options.now ?? (() => origin + performance.now())
  const base = new URL(baseUrl, (globalThis as { location?: { href: string } }).location?.href)
  const listeners = new Set<(m: ServerMessage) => void>()
  const statusListeners = new Set<(s: Status) => void>()
  const pending = new Map<string, { message: ClientMessage; sent: boolean; resolve: (r: Reply) => void; reject: (e: AniqError) => void }>()
  const catalogues = new Map<string, Promise<SearchCatalogue>>()
  let socket: SocketLike | null = null
  let status: Status = 'offline'
  let closed = false
  let room: Room | null = null
  let selfId: string | null = null
  let offset = 0
  let rtt = Infinity
  let attempts = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let opening: Promise<void> | null = null
  let entering: (() => void) | null = null

  const setStatus = (s: Status) => {
    if (s === status) return
    status = s
    for (const l of [...statusListeners]) l(s)
  }
  const json = async <T>(path: string, init?: RequestInit, limit = patience): Promise<T> => {
    const stop = new AbortController(), timer = limit ? setTimeout(() => stop.abort(), limit) : undefined
    try { return await ask<T>(path, { ...init, signal: stop.signal }) } catch (e) {
      throw stop.signal.aborted ? new AniqError('timeout', 'The server did not answer in time', true) : e
    } finally { clearTimeout(timer) }
  }
  const ask = async <T>(path: string, init: RequestInit): Promise<T> => {
    const res = await http(new URL(path, base), {
      credentials: 'same-origin', ...init,
      headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers }
    })
    const body = await res.json().catch(e => { if (init.signal?.aborted) throw e; return null }) as { code?: string; message?: string } | null
    if (!res.ok) throw new AniqError(body?.code ?? `http_${res.status}`, body?.message ?? res.statusText, res.status >= 500 || res.status === 429)
    return body as T
  }
  const post = <T>(path: string, body: unknown, method = 'POST', limit?: number) => json<T>(path, { method, body: JSON.stringify(body) }, limit)

  const receive = (data: unknown) => {
    let m: unknown
    try { m = JSON.parse(String(data)) } catch { return }
    if (!isServerMessage(m)) return
    let entered: (() => void) | null = null
    if (m.type === 'snapshot') {
      entered = entering; entering = null
      if (room?.code === m.room.code && m.room.revision <= room.revision) return entered?.() // stale or duplicate
      room = m.room
      selfId = m.selfId
    } else if (m.requestId && pending.has(m.requestId)) {
      const p = pending.get(m.requestId)!, { requestId } = m
      const enters = m.type === 'ack' && (p.message.type === 'create' || p.message.type === 'join')
      if (!enters) pending.delete(requestId)
      if (m.type === 'error') p.reject(new AniqError(m.code, m.message, m.retryable, m.requestId))
      else {
        if (p.message.type === 'leave') room = null
        // After create or join, wait for the snapshot that follows so `room` is already current.
        // Until then the command stays pending, so a drop in between simply repeats it safely.
        if (enters) entering = () => { pending.delete(requestId); p.resolve(m) }
        else p.resolve(m)
      }
    }
    for (const l of [...listeners]) l(m)
    entered?.()
  }

  const transmit = (message: ClientMessage) => new Promise<Reply>((resolve, reject) => {
    const entry = { message, sent: false, resolve, reject }
    pending.set(message.requestId, entry)
    if (socket?.readyState === 1 && status === 'online' || (socket?.readyState === 1 && (message.type === 'sync' || message.type === 'resume'))) {
      entry.sent = true
      socket.send(JSON.stringify(message))
    }
  })

  /** Estimates server clock offset. Keeps the sample with the shortest round trip. */
  const sync = async (samples = syncSamples) => {
    let best = Infinity, estimate = offset
    for (let i = 0; i < samples; i++) {
      const sentAt = now()
      const reply = await transmit({ type: 'sync', sentAt, requestId: newId() })
      const doneAt = now(), trip = doneAt - sentAt
      if (reply.type === 'synced' && trip < best) {
        best = trip
        estimate = ((reply.receivedAt - sentAt) + (reply.serverAt - doneAt)) / 2
      }
    }
    offset = estimate; rtt = best
    return { offset, rtt }
  }

  const open = (): Promise<void> => new Promise((resolve, reject) => {
    setStatus('connecting')
    const url = new URL('/ws', base)
    url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:'
    const s = openSocket(url.href, protocol)
    socket = s
    let ready = false
    const slow = setTimeout(() => { s.close(); s.onclose?.({}) }, patience) // a stalled socket may not even report that it closed
    s.onmessage = e => { if (socket === s) receive(e.data) }
    s.onerror = () => {}
    s.onopen = async () => {
      try {
        await sync()
        if (room) {
          await transmit({ type: 'resume', code: room.code, lastRevision: room.revision, requestId: newId() })
            .catch((e: AniqError) => { if (e.code === 'room_not_found' || e.code === 'not_member') room = null; else throw e })
        }
        ready = true; attempts = 0; clearTimeout(slow)
        setStatus('online')
        // Unanswered commands keep their requestId, so the server can deduplicate them.
        for (const p of pending.values()) { p.sent = true; s.send(JSON.stringify(p.message)) }
        resolve()
      } catch (e) { s.close(); reject(e) }
    }
    s.onclose = e => {
      clearTimeout(slow)
      if (socket !== s) return
      socket = null
      for (const [id, p] of pending) {
        if (p.message.type === 'sync' || p.message.type === 'resume') {
          pending.delete(id); p.reject(new AniqError('disconnected', 'Connection closed', true, id))
        }
      }
      if (e?.code === 4001) { closed = true; setStatus('replaced') } else {
        if (e?.code === 4003) closed = true // signed out, so trying again would only be refused
        setStatus('offline')
      }
      if (closed || options.reconnect === false) {
        for (const [id, p] of pending) { pending.delete(id); p.reject(new AniqError('disconnected', 'Connection closed', true, id)) }
      } else if (ready || attempts > 0) retry()
      if (!ready) reject(new AniqError('disconnected', 'Could not connect. Create a guest first.', true))
    }
  })
  const retry = () => {
    clearTimeout(timer)
    const wait = Math.min(5_000, 250 * 2 ** attempts++) * (0.75 + Math.random() / 2)
    timer = setTimeout(() => { if (!closed && !socket) { opening = open(); opening.catch(() => {}) } }, wait)
  }

  return {
    /** Create or refresh the guest session. Call before connect(). `save` brings back a player this server no longer knows. An account keeps its own name and avatar unless `edit` is set. */
    guest: (name: string, avatarId: string, save?: string, limit?: number, edit = false) => post<GuestReply>('/api/v1/guest', { name, avatarId, ...(save ? { save } : {}), ...(edit ? { edit } : {}) }, 'POST', limit),
    connect(): Promise<void> {
      if (status === 'online') return Promise.resolve()
      if (status === 'connecting' && opening) return opening
      closed = false
      clearTimeout(timer)
      return opening = open()
    },
    /** Resolves with the private ack. Rejects with AniqError. Snapshots arrive through subscribe(). */
    send: (command: Command, requestId: string = newId()): Promise<Reply> => transmit({ ...command, requestId } as ClientMessage),
    subscribe(listener: (m: ServerMessage) => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    onStatus(listener: (s: Status) => void) { statusListeners.add(listener); return () => { statusListeners.delete(listener) } },
    close() { closed = true; clearTimeout(timer); socket?.close(1000); if (!socket) setStatus('offline') },
    sync,
    /** Current server epoch time, for timers and countdowns. */
    serverNow: () => now() + offset,
    get clock() { return { offset, rtt } },
    get status() { return status },
    get room() { return room },
    get selfId() { return selfId },
    manifest: () => json<CatalogueManifest>('/api/v1/catalogues/manifest', { cache: 'no-cache' }),
    /** Fetch and validate one pinned catalogue. Cached per version. */
    catalogue(kind: SearchKind, version: string): Promise<SearchCatalogue> {
      const key = `${kind}/${version}`
      let hit = catalogues.get(key)
      if (!hit) {
        hit = json<unknown>(`/api/v1/catalogues/${key}`, undefined, 0).then(c => {
          if (!isSearchCatalogue(c) || c.version !== version || c.kind !== kind) throw new AniqError('bad_catalogue', 'Catalogue mismatch', true)
          return c
        })
        hit.catch(() => catalogues.delete(key))
        catalogues.set(key, hit)
      }
      return hit
    },
    /** Drops one cached catalogue request, so the next call fetches it again. */
    forgetCatalogue(kind: SearchKind, version: string) { catalogues.delete(`${kind}/${version}`) },
    /** Leaves the room behind without telling the server, for when it cannot be reached. */
    forgetRoom() { room = null },
    /** Images for the next questions, for lookahead. Extension endpoint. */
    upcoming: () => json<Upcoming>('/api/v1/upcoming'),
    /** What a match under these rules would offer, before anyone commits to it. */
    availability: (rules: Rules) => json<AvailabilityReply>('/api/v1/availability', { method: 'POST', body: JSON.stringify({ rules }) }),
    /** Same-origin JSON helper for the extension endpoints. */
    get: <T>(path: string) => json<T>(path),
    post
  }
}
