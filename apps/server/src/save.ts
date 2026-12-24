// Signed player saves. A free host wipes its disk on every deploy, so each browser keeps its own player and hands it back.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { deflateRawSync, inflateRawSync } from 'node:zlib'

export const maxSaveBytes = 1_500_000
/** With no key of its own, a private server signs with a key derived from its password, which is the same after every deploy. */
export const saveKeyFrom = (key: string | null, password: string | null) => key || (password ? createHmac('sha256', password).update('aniq save key v1').digest('hex') : null)
export const createSaves = (key: string) => {
  const sign = (body: string) => createHmac('sha256', key).update(body).digest('base64url')
  return {
    pack(data: unknown) { const body = `1.${deflateRawSync(JSON.stringify(data)).toString('base64url')}`; return `${body}.${sign(body)}` },
    /** null for anything this server did not write itself. */
    open(text: unknown): any {
      if (typeof text !== 'string' || text.length > maxSaveBytes) return null
      const cut = text.lastIndexOf('.'), body = text.slice(0, cut), given = Buffer.from(text.slice(cut + 1)), real = Buffer.from(sign(body))
      if (cut < 3 || !body.startsWith('1.') || given.length !== real.length || !timingSafeEqual(given, real)) return null
      try { return JSON.parse(inflateRawSync(Buffer.from(body.slice(2), 'base64url'), { maxOutputLength: 20_000_000 }).toString('utf8')) } catch { return null }
    }
  }
}
