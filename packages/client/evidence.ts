// Pictures for Mind Games: fetched sealed, opened with the key that arrives in the player's snapshot. No React here.
// docs/MIND-GAMES-HANDOFF.md, "Pictures", describes the format.
import type { Opened, Sealed } from '../contracts/aniq-mind-v1.ts'

const bytes = (s: string) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))
/** Undoes the seal: 12-byte nonce, then AES-256-GCM of length (4 bytes), picture and padding. */
export const unseal = async (box: ArrayBuffer, key: string): Promise<Blob> => {
  const k = await crypto.subtle.importKey('raw', bytes(key), 'AES-GCM', false, ['decrypt'])
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(box, 0, 12) }, k, new Uint8Array(box, 12))
  return new Blob([new Uint8Array(plain, 4, new DataView(plain).getUint32(0))], { type: 'image/webp' })
}
export type EvidenceLoader = ReturnType<typeof createEvidence>
/** Keeps what it fetched for this question and the next. Call `keep` with the IDs still needed. */
export const createEvidence = (fetcher: typeof fetch = globalThis.fetch.bind(globalThis)) => {
  const boxes = new Map<string, Promise<ArrayBuffer>>(), shown = new Map<string, Promise<string>>()
  // Pages without HTTPS cannot decrypt, so they fetch a plain copy once it is open to them.
  const can = !!globalThis.crypto?.subtle
  const wait = (ms: number) => new Promise(ok => setTimeout(ok, ms))
  const download = async (s: Sealed, tries: number): Promise<ArrayBuffer> => {
    for (let n = 1; ; n++) {
      const stop = new AbortController(), t = setTimeout(() => stop.abort(), 9_000)
      try { const r = await fetcher(s.url, { signal: stop.signal, credentials: 'same-origin' }); if (!r.ok) throw new Error(`Evidence ${r.status}`); return await r.arrayBuffer() } catch (e) { if (n >= tries) throw e; await wait(300 * 2 ** n) } finally { clearTimeout(t) }
    }
  }
  /** Fetches a sealed picture once. Safe to call for every clue at any time. */
  const load = (s: Sealed, tries = 3) => {
    let p = boxes.get(s.id)
    if (!p) { p = download(s, tries); p.catch(() => boxes.delete(s.id)); boxes.set(s.id, p) }
    return p
  }
  return {
    load,
    /** An address for an <img>, once the snapshot carries the key. */
    show(s: Sealed, o: Opened): Promise<string> {
      let p = shown.get(o.id)
      if (!p) { p = can ? load(s).then(b => unseal(b, o.key)).then(b => URL.createObjectURL(b)) : Promise.resolve(o.url); p.catch(() => shown.delete(o.id)); shown.set(o.id, p) }
      return p
    },
    /** Opening first, then the other clues, then the next question; one at a time, so the picture in play is never held up. */
    async ahead(list: Sealed[], wanted: () => boolean) { for (const s of list) { if (!wanted()) return; await load(s, 2).catch(() => {}) } },
    keep(ids: Iterable<string>) {
      const need = new Set(ids)
      for (const id of boxes.keys()) if (!need.has(id)) boxes.delete(id)
      for (const [id, p] of shown) if (!need.has(id)) { shown.delete(id); void p.then(u => { if (u.startsWith('blob:')) URL.revokeObjectURL(u) }).catch(() => {}) }
    }
  }
}
