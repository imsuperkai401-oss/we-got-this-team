// Usernames, passwords and recovery. An account is a guest player with a name and a password, so nothing is copied when one is made.
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto'
import type { Account, Privacy } from '../../../packages/contracts/index.ts'
import type { Count, Profile } from '../../../packages/rules/progression.ts'
import { mergeMind } from './mind-stats.ts'
import type { Row, Store } from './store.ts'

// ---- passwords ----
/** 32 MB per check. Stored with each hash, so raising it later keeps old passwords working. */
const cost = { N: 2 ** 15, r: 8, p: 3 }
let busy = 0
const queue: (() => void)[] = []
/** Two at a time, so a burst of sign-ins cannot use up a small server's memory or starve a live match. */
const turn = async <T>(job: () => Promise<T>): Promise<T> => {
  if (busy >= 2) await new Promise<void>(ok => queue.push(ok)); else busy++
  try { return await job() } finally { const next = queue.shift(); if (next) next(); else busy-- }
}
const derive = (password: string, salt: Buffer, c: typeof cost) => turn(() => new Promise<Buffer>((ok, bad) =>
  scrypt(password.normalize('NFKC'), salt, 32, { ...c, maxmem: 256 * c.N * c.r }, (e, key) => e ? bad(e) : ok(key))))
export const hashPassword = async (password: string) => {
  const salt = randomBytes(16), key = await derive(password, salt, cost)
  return `scrypt:${cost.N}:${cost.r}:${cost.p}:${salt.toString('base64url')}:${key.toString('base64url')}`
}
let decoy: Promise<string> | undefined
/** Takes as long for a username that does not exist, so timing cannot tell which names do. */
export const checkPassword = async (password: string, stored: string | null) => {
  const [, N, r, p, salt, key] = (stored ?? await (decoy ??= hashPassword(randomBytes(12).toString('hex')))).split(':'), real = Buffer.from(key!, 'base64url')
  const same = timingSafeEqual(await derive(password, Buffer.from(salt!, 'base64url'), { N: Number(N), r: Number(r), p: Number(p) }), real)
  return same && stored !== null
}
const common = new Set(['password', 'password1', 'password123', '12345678', '123456789', '1234567890', 'qwertyuiop', 'qwerty123', 'iloveyou', 'sunshine', 'princess', 'football', '11111111', '00000000', 'abc12345', 'animequiz', 'aniqaniq'])
/** Null when fine, otherwise a sentence for the player. */
export const passwordProblem = (password: unknown, username: string): string | null => {
  if (typeof password !== 'string' || [...password].length < 8) return 'Use at least 8 characters'
  if (password.length > 200) return 'That password is too long'
  const plain = password.toLowerCase()
  return common.has(plain) || /^(.)\1*$/u.test(plain) || plain.includes(username) && plain.length < username.length + 4 ? 'That password is too easy to guess' : null
}
const reserved = new Set(['admin', 'administrator', 'aniq', 'moderator', 'mod', 'support', 'system', 'staff', 'official', 'bot', 'guest', 'deleted', 'null', 'undefined', 'root', 'everyone'])
/** Lower case, so Ada and ada are the same person. The display name can use any letters. */
export const cleanUsername = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : ''
  return /^[a-z0-9](?:[a-z0-9_]{1,18})[a-z0-9]$/.test(s) && !s.includes('__') && !reserved.has(s) ? s : null
}
const letters = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'
/** 98 random bits, so a fast hash is enough. */
export const newRecoveryCode = () => Array.from({ length: 5 }, () => Array.from({ length: 4 }, () => letters[randomInt(letters.length)]).join('')).join('-')
export const hashRecovery = (code: unknown) => createHash('sha256').update('aniq recovery ' + String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex')
export const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

// ---- settings ----
export const defaultPrivacy: Privacy = { profile: 'friends', presence: 'friends', invites: 'played', requests: 'everyone', search: true }
const choices: Record<keyof Privacy, unknown[]> = { profile: ['everyone', 'friends', 'nobody'], presence: ['friends', 'nobody'], invites: ['played', 'friends', 'nobody'], requests: ['everyone', 'played', 'nobody'], search: [true, false] }
export const isPrivacy = (v: unknown): v is Partial<Privacy> => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.entries(v).every(([k, x]) => Object.hasOwn(choices, k) && choices[k as keyof Privacy].includes(x))

// ---- joining two players into one ----
const addCount = (a: Count | undefined, b: Count): Count => ({ answered: (a?.answered ?? 0) + b.answered, correct: (a?.correct ?? 0) + b.correct, ms: (a?.ms ?? 0) + b.ms })
/** Totals add up, bests keep the better one, and nothing earned on either side is lost. */
export const mergeProfiles = (to: Profile, from: Profile): Profile => {
  const p = structuredClone(to)
  for (const k of ['xp', 'played', 'wins', 'losses', 'draws', 'botWins', 'hardBotWins', 'answered', 'correct', 'unaided', 'hard', 'characters', 'msTotal', 'flawless', 'comebacks', 'dailies', 'weeklies'] as const) p[k] += from[k]
  p.bestRun = Math.max(p.bestRun, from.bestRun); p.tower = Math.max(p.tower, from.tower)
  p.fastest = p.fastest === null ? from.fastest : from.fastest === null ? p.fastest : Math.min(p.fastest, from.fastest)
  for (const k of ['genres', 'formats'] as const) for (const [id, c] of Object.entries(from[k])) p[k][id] = addCount(p[k][id], c)
  for (const [id, m] of Object.entries(from.modes)) p.modes[id] = { played: (p.modes[id]?.played ?? 0) + m.played, wins: (p.modes[id]?.wins ?? 0) + m.wins }
  for (const [id, at] of Object.entries(from.achievements)) p.achievements[id] = Math.min(p.achievements[id] ?? Infinity, at)
  if (from.mind) p.mind = p.mind ? { people: mergeMind(p.mind.people, from.mind.people), bots: mergeMind(p.mind.bots, from.mind.bots) } : structuredClone(from.mind)
  p.met = [...new Set([...p.met, ...from.met])].slice(0, 100)
  p.days = { ...(from.days.last > p.days.last ? from.days : p.days), best: Math.max(p.days.best, from.days.best) }
  const most = (a: Record<string, number>, b: Record<string, number>) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(k => [k, Math.max(a[k] ?? 0, b[k] ?? 0)]))
  // The larger of the two, not the sum: today's limits and challenges must not reset by switching players.
  if (from.today.date > p.today.date) p.today = from.today
  else if (from.today.date === p.today.date) p.today = { date: p.today.date, matches: Math.max(p.today.matches, from.today.matches), rivals: most(p.today.rivals, from.today.rivals), challenges: most(p.today.challenges, from.today.challenges) }
  if (from.week.id > p.week.id) p.week = from.week
  else if (from.week.id === p.week.id) p.week = { id: p.week.id, challenges: most(p.week.challenges, from.week.challenges) }
  return p
}

export class Accounts {
  private readonly store: Store
  constructor(store: Store) { this.store = store }
  row(player: string) { return this.store.one('SELECT * FROM accounts WHERE player=?', player) }
  named(username: string) { return this.store.one('SELECT * FROM accounts WHERE username=?', username) }
  privacy(player: string): Privacy { const r = this.row(player); return r ? { ...defaultPrivacy, ...JSON.parse(r.settings) } : defaultPrivacy }
  view(player: string): Account | null {
    const r = this.store.one('SELECT a.username, a.created, p.name, p.avatar FROM accounts a JOIN players p ON p.id=a.player WHERE a.player=?', player)
    return r ? { playerId: player, username: r.username, name: r.name, avatarId: r.avatar, createdAt: r.created, privacy: this.privacy(player) } : null
  }
  create(player: string, username: string, password: string, recovery: string) {
    this.store.run('INSERT INTO accounts(player, username, password, recovery, settings, created) VALUES(?,?,?,?,?,?)', player, username, password, recovery, '{}', Date.now())
  }
  /** Takes back a sign-up that could not be made permanent. The player stays a guest with everything they had. */
  uncreate(player: string) { this.store.run('DELETE FROM accounts WHERE player=?', player) }
  set(player: string, change: { username?: string; password?: string; recovery?: string; privacy?: Partial<Privacy> }) {
    if (change.username) this.store.run('UPDATE accounts SET username=? WHERE player=?', change.username, player)
    if (change.password) this.store.run('UPDATE accounts SET password=? WHERE player=?', change.password, player)
    if (change.recovery) this.store.run('UPDATE accounts SET recovery=? WHERE player=?', change.recovery, player)
    if (change.privacy) this.store.run('UPDATE accounts SET settings=? WHERE player=?', JSON.stringify({ ...this.privacy(player), ...change.privacy }), player)
  }

  // ---- devices ----
  sessions(player: string) { return this.store.all('SELECT token, device, created, seen FROM sessions WHERE player=? ORDER BY seen DESC, created DESC', player) }
  endSession(player: string, key: string) { return this.store.run('DELETE FROM sessions WHERE player=? AND token=?', player, key).changes > 0 }
  endSessions(player: string, except = '') { this.store.run('DELETE FROM sessions WHERE player=? AND token<>?', player, except) }

  // ---- merging and leaving ----
  /** Moves a guest's record into an account, once. Both lose nothing; matches the two played against each other are dropped as self-play. */
  merge(guest: string, account: string): { matches: number; xp: number } {
    const s = this.store
    return s.transaction(() => {
      const from = s.profile(guest), matches = s.one('SELECT COUNT(*) n FROM facts WHERE player=?', guest)!.n as number
      const both = "match IN (SELECT match FROM match_players WHERE player=?)"
      for (const t of ['facts', 'history', 'attempts']) s.run(`DELETE FROM ${t} WHERE player=? AND ${both}`, guest, account)
      s.run('DELETE FROM facts WHERE player=? AND rival=?', account, guest)
      s.run('DELETE FROM match_players WHERE player=? AND match IN (SELECT match FROM match_players WHERE player=?)', guest, account)
      for (const t of ['attempts', 'history', 'facts', 'match_players', 'misses', 'daily', 'exclusions', 'presets']) {
        s.run(`UPDATE OR IGNORE ${t} SET player=? WHERE player=?`, account, guest)
        s.run(`DELETE FROM ${t} WHERE player=?`, guest)
      }
      s.run('UPDATE facts SET rival=? WHERE rival=?', account, guest)
      s.run("UPDATE history SET entry=json_set(entry,'$.rival.id',?) WHERE json_extract(entry,'$.rival.id')=?", account, guest)
      s.run('UPDATE players SET tower=MAX(tower, (SELECT tower FROM players WHERE id=?)) WHERE id=?', guest, account)
      const merged = mergeProfiles(s.profile(account), from)
      merged.shows = Math.max(merged.shows, s.showsSolved(account))
      s.saveProfile(account, merged)
      this.remove(guest)
      s.run('INSERT INTO gone(id, into_player, at) VALUES(?,?,?)', guest, account, Date.now())
      return { matches, xp: from.xp }
    })
  }
  private remove(player: string) {
    const s = this.store
    for (const t of ['sessions', 'links', 'accounts', 'profiles', 'attempts', 'history', 'facts', 'match_players', 'misses', 'daily', 'exclusions', 'presets', 'reports', 'presentations', 'blocks', 'ratings', 'rating_history']) s.run(`DELETE FROM ${t} WHERE player=?`, player)
    s.run('DELETE FROM friends WHERE a=? OR b=?', player, player)
    s.run('DELETE FROM friend_requests WHERE sender=? OR target=?', player, player)
    s.run('DELETE FROM blocks WHERE target=?', player)
    s.run('DELETE FROM players WHERE id=?', player)
  }
  /** Matches whose stored review still names this player, for loading before `erase`. */
  matchesOf(player: string) { return this.store.all('SELECT match FROM match_players WHERE player=?', player).map(r => r.match as string) }
  /** Deletes a player for good. Rivals keep their own results against an unnamed "Deleted player". */
  erase(player: string) {
    const s = this.store, nobody = `deleted:${randomBytes(9).toString('base64url')}`, name = 'Deleted player'
    s.transaction(() => {
      for (const m of this.matchesOf(player)) {
        const others = s.one('SELECT 1 FROM match_players WHERE match=? AND player<>?', m, player), r = s.one('SELECT review FROM matches WHERE id=?', m)
        if (!others) { s.run('DELETE FROM matches WHERE id=?', m); s.onForgotten(m); continue }
        if (!r) continue
        const review = JSON.parse((r.review as string).replaceAll(player, nobody)) as { players: Row[] }
        for (const p of review.players) if (p.id === nobody) p.name = name
        s.run('UPDATE matches SET review=? WHERE id=?', JSON.stringify(review), m)
      }
      s.run('UPDATE facts SET rival=?, rival_name=? WHERE rival=?', nobody, name, player)
      s.run("UPDATE history SET entry=json_set(entry,'$.rival.id',?,'$.rival.name',?) WHERE json_extract(entry,'$.rival.id')=?", nobody, name, player)
      this.remove(player)
      // Only a fingerprint stays, so an old copy in some browser cannot bring the player back.
      s.run('INSERT OR IGNORE INTO gone(id, into_player, at) VALUES(?,NULL,?)', createHash('sha256').update(player).digest('hex'), Date.now())
    })
  }
}
