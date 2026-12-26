import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { MirrorOptions } from './mirror.ts'
import { saveKeyFrom } from './save.ts'

const n = (name: string, fallback: number) => {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const v = Number(raw)
  if (!Number.isFinite(v) || v < 0) throw new Error(`${name} must be a non-negative number`)
  return v
}
/** Room timing. Tests may override any value. */
export type Timing = {
  prepareMs: number; leadMs: number; revealMs: number; graceMs: number; graceBudgetMs: number
  wagerMs: number; seatHoldMs: number; questionMs: number; /** Three picks and a title take longer than one name. Provisional: see the report's Connecting Images section. */ connectMs: number; speedrunMs: number; minWindowMs: number
  /** A Mind Games question. The Black Case lasts seven sixths of it. */
  mindMs: number
}
export const defaultTiming: Timing = {
  prepareMs: 12_000, leadMs: 1_500, revealMs: 5_000, graceMs: 15_000, graceBudgetMs: 45_000,
  wagerMs: 12_000, seatHoldMs: 30_000, questionMs: 20_000, connectMs: 25_000, speedrunMs: 60_000, minWindowMs: 1_000, mindMs: 30_000
}
export const loadConfig = () => {
  const production = process.env.NODE_ENV === 'production'
  const fixtures = process.env.ANIQ_FIXTURES === '1'
  const drafts = process.env.ANIQ_DRAFTS === '1'
  /** Shared password for a private game among friends. Everything except the health check needs it. */
  const password = process.env.ANIQ_PASSWORD || null
  if (password && password.length < 6) throw new Error('ANIQ_PASSWORD must have at least 6 characters')
  /** Opens the difficulty report, which lists answers. Without it the report does not exist. */
  const adminKey = process.env.ANIQ_ADMIN_KEY || null
  if (adminKey && adminKey.length < 12) throw new Error('ANIQ_ADMIN_KEY must have at least 12 characters')
  if (production && fixtures) throw new Error('Test fixtures cannot be enabled in production')
  if (production && drafts && !password) throw new Error('Unapproved draft pictures cannot be enabled in production without ANIQ_PASSWORD')
  /** Postgres that keeps accounts and progress for good. Its address holds a password, so it is never printed. */
  const permanent = process.env.DATABASE_URL || null
  if (permanent && !/^postgres(ql)?:\/\/[^/]+\/./.test(permanent)) throw new Error('DATABASE_URL must be a full Postgres address starting with postgres://')
  const web = resolve(import.meta.dirname, '../../web/public')
  return {
    host: process.env.HOST || '0.0.0.0',
    port: n('PORT', 8787),
    database: process.env.ANIQ_DB || 'data/aniq.sqlite',
    production, fixtures, drafts, password, adminKey, permanent,
    /** On a server with a disk of its own, accounts may live in the SQLite file. Never set this on a free host, which wipes its disk. */
    localAccounts: !production || process.env.ANIQ_LOCAL_ACCOUNTS === '1',
    /** Signs the saves that carry progress across a wiped disk. Must stay the same between deploys. */
    saveKey: saveKeyFrom(process.env.ANIQ_SAVE_KEY || null, password),
    /** Extra browser origins allowed to open the socket, comma separated. Same-origin is always allowed. */
    origins: (process.env.ANIQ_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean),
    trustProxy: process.env.ANIQ_TRUST_PROXY === '1',
    maxRooms: n('ANIQ_MAX_ROOMS', 2_000),
    /** Built frontend served from the same origin. Defaults to apps/web/public once built. */
    webRoot: process.env.ANIQ_WEB_ROOT || (existsSync(join(web, 'app.js')) ? web : null),
    timing: defaultTiming
  }
}
export type Config = Omit<ReturnType<typeof loadConfig>, 'saveKey' | 'adminKey' | 'permanent' | 'localAccounts'> & { saveKey?: string | null; adminKey?: string | null; permanent?: string | null; localAccounts?: boolean; mirror?: MirrorOptions }
