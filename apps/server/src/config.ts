import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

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
  wagerMs: number; seatHoldMs: number; questionMs: number; speedrunMs: number; minWindowMs: number
}
export const defaultTiming: Timing = {
  prepareMs: 12_000, leadMs: 1_500, revealMs: 5_000, graceMs: 15_000, graceBudgetMs: 45_000,
  wagerMs: 12_000, seatHoldMs: 30_000, questionMs: 20_000, speedrunMs: 60_000, minWindowMs: 1_000
}
export const loadConfig = () => {
  const production = process.env.NODE_ENV === 'production'
  const fixtures = process.env.ANIQ_FIXTURES === '1'
  const drafts = process.env.ANIQ_DRAFTS === '1'
  if (production && fixtures) throw new Error('Test fixtures cannot be enabled in production')
  if (production && drafts) throw new Error('Unapproved draft pictures cannot be enabled in production')
  const web = resolve(import.meta.dirname, '../../web/public')
  return {
    host: process.env.HOST || '0.0.0.0',
    port: n('PORT', 8787),
    database: process.env.ANIQ_DB || 'data/aniq.sqlite',
    production, fixtures, drafts,
    /** Extra browser origins allowed to open the socket, comma separated. Same-origin is always allowed. */
    origins: (process.env.ANIQ_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean),
    trustProxy: process.env.ANIQ_TRUST_PROXY === '1',
    maxRooms: n('ANIQ_MAX_ROOMS', 2_000),
    /** Built frontend served from the same origin. Defaults to apps/web/public once built. */
    webRoot: process.env.ANIQ_WEB_ROOT || (existsSync(join(web, 'app.js')) ? web : null),
    timing: defaultTiming
  }
}
export type Config = ReturnType<typeof loadConfig>
