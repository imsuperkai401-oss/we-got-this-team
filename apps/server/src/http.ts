// Small helpers shared by the routes.
import type { IncomingMessage } from 'node:http'

export class HttpError extends Error {
  status: number; code: string
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code }
}
export const readJson = async (req: IncomingMessage, max = 65_536): Promise<any> => {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'json_required', 'Send application/json')
  const parts: Buffer[] = []
  let size = 0
  for await (const p of req) { size += (p as Buffer).length; if (size > max) throw new HttpError(413, 'too_large', 'Request is too large'); parts.push(p as Buffer) }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')) } catch { throw new HttpError(400, 'bad_json', 'Invalid JSON') }
}
export const cleanName = (v: unknown) => {
  const s = typeof v === 'string' ? v.normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim() : ''
  if (!s || [...s].length > 20) throw new HttpError(400, 'bad_name', 'Names need 1 to 20 characters')
  return s
}
/** "iPhone · Safari". Only for the player's own list of devices. */
export const deviceOf = (req: IncomingMessage) => {
  const ua = String(req.headers['user-agent'] ?? ''), first = (list: [RegExp, string][]) => list.find(([r]) => r.test(ua))?.[1]
  const kind = first([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Macintosh/, 'Mac'], [/Windows/, 'Windows'], [/Linux/, 'Linux']]), app = first([[/Edg\//, 'Edge'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']])
  return [kind ?? 'Unknown device', app].filter(Boolean).join(' · ')
}
/** Allows `max` per window for each key. In memory: a restart forgives everyone. */
export const createLimiter = () => {
  const seen = new Map<string, { count: number; reset: number }>()
  return (key: string, max: number, windowMs = 60_000) => {
    const now = Date.now(), a = seen.get(key)
    if (!a || a.reset < now) { if (seen.size > 10_000) for (const [k, v] of seen) if (v.reset < now || seen.size > 20_000) seen.delete(k); seen.set(key, { count: 1, reset: now + windowMs }); return }
    if (++a.count > max) throw new HttpError(429, 'rate_limited', windowMs > 120_000 ? 'Too many tries. Wait a while, then try again.' : 'Too many requests. Try again in a minute.')
  }
}
export type Limiter = ReturnType<typeof createLimiter>
