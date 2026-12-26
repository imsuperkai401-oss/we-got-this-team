// Pictures that players download before they may see them. Each gets a random address and its own key;
// the key travels in a player's snapshot at the moment the picture opens for them.
import { createCipheriv, randomBytes } from 'node:crypto'
import type { Opened, Sealed } from '../../../packages/contracts/aniq-mind-v1.ts'

type Entry = { hash: string; key: Buffer; match: string; /** Seats that may fetch the sealed copy. */ players: ReadonlySet<string>; open: Set<string> }
/** Lengths are rounded up, so a size cannot be matched against a picture seen in an earlier game. */
const step = 16_384, head = 4, nonce = 12, tag = 16
export const sealedSize = (bytes: number) => nonce + Math.ceil((head + bytes) / step) * step + tag
/** 12-byte nonce, then AES-256-GCM of: picture length (4 bytes, big endian), picture, zeros. */
export const seal = (picture: Buffer, key: Buffer, id: string) => {
  const plain = Buffer.alloc(sealedSize(picture.length) - nonce - tag)
  plain.writeUInt32BE(picture.length); picture.copy(plain, head)
  // The nonce is the start of the random address. A key seals exactly one picture, so it is never reused with other content.
  const iv = Buffer.from(id, 'base64url').subarray(0, nonce), c = createCipheriv('aes-256-gcm', key, iv)
  return Buffer.concat([iv, c.update(plain), c.final(), c.getAuthTag()])
}

export class Vault {
  private readonly entries = new Map<string, Entry>()
  private readonly matches = new Map<string, string[]>()
  add(match: string, players: ReadonlySet<string>, a: { hash: string; width: number; height: number; bytes: number }): { sealed: Sealed; opened: Opened } {
    const id = randomBytes(18).toString('base64url'), key = randomBytes(32)
    this.entries.set(id, { hash: a.hash, key, match, players, open: new Set() })
    this.matches.set(match, [...this.matches.get(match) ?? [], id])
    return { sealed: { id, url: `/evidence/${id}`, bytes: sealedSize(a.bytes) }, opened: { id, url: `/evidence/${id}.webp`, width: a.width, height: a.height, key: key.toString('base64url') } }
  }
  /** Lets a player fetch the plain picture, for browsers that cannot decrypt. */
  open(id: string, player: string) { this.entries.get(id)?.open.add(player) }
  get(id: string, player: string, plain: boolean): { hash: string; key: Buffer } | null {
    const e = this.entries.get(id)
    return e?.players.has(player) && (!plain || e.open.has(player)) ? { hash: e.hash, key: e.key } : null
  }
  forget(match: string) { for (const id of this.matches.get(match) ?? []) this.entries.delete(id); this.matches.delete(match) }
  get size() { return this.entries.size }
}
