// What is known about content besides the pictures themselves: public popularity, the vision scan, and people's curation.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Mode, Tier } from '../../../packages/contracts/index.ts'
import type { Issue, Rect } from './content-schema.ts'

export type Vision = { faces?: Rect[]; text?: [number, number, number, number, number, string][]; error?: string }
export type AssetNote = { focus?: [number, number]; prominence?: number; difficulty?: number; approve?: boolean; exclude?: string; note?: string }
export type QuestionNote = { tier?: Tier; difficulty?: number; modes?: Mode[]; clueOrder?: string[]; approve?: boolean; exclude?: string; note?: string }
export type Curation = {
  assets: Record<string, AssetNote>; questions: Record<string, QuestionNote>
  characters: Record<string, { prominence?: number; note?: string }>; anime: Record<string, { familiarity?: number; note?: string }>
}
export type Evidence = { shows: Map<string, { people: number; year: number }>; characters: Map<string, number>; vision: Map<string, Vision>; curation: Curation; issues: Issue[] }

const allModes: Mode[] = ['versus', 'mixed', 'rush', 'show', 'dna', 'connect', 'memory', 'survival', 'speedrun', 'tower', 'mastery', 'daily', 'focus', 'revenge', 'adaptive', 'mindgames'] as Mode[]
const percent = (v: unknown) => typeof v === 'number' && v >= 0 && v <= 100
const text = (v: unknown) => typeof v === 'string' && !!v.trim() && v.length <= 300
const fields: Record<keyof Curation, Record<string, (v: any) => boolean>> = {
  assets: { focus: v => Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'number' && x >= 0 && x <= 1), prominence: percent, difficulty: percent, approve: v => v === true, exclude: text, note: text },
  questions: { tier: v => ['easy', 'medium', 'hard'].includes(v), difficulty: percent, modes: v => Array.isArray(v) && v.length > 0 && v.every(m => allModes.includes(m)), clueOrder: v => Array.isArray(v) && v.length === 3 && new Set(v).size === 3 && v.every(x => typeof x === 'string'), approve: v => v === true, exclude: text, note: text },
  characters: { prominence: percent, note: text }, anime: { familiarity: percent, note: text }
}
export const emptyCuration = (): Curation => ({ assets: {}, questions: {}, characters: {}, anime: {} })

/** Reads one manifest. A wrong entry is reported and skipped; it never stops the game or the other entries. */
export const readCuration = (raw: unknown, where: string, into = emptyCuration()): { curation: Curation; issues: Issue[] } => {
  const issues: Issue[] = [], bad = (at: string, message: string) => { issues.push({ level: 'warn', where: `${where}: ${at}`, message }) }
  const doc = raw as Record<string, unknown>
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || doc.version !== 1) { bad('version', 'Not a version 1 curation manifest; ignored'); return { curation: into, issues } }
  for (const k of Object.keys(doc)) if (!(k in fields) && !['version', 'author', 'updated', 'note', '$schema'].includes(k)) bad(k, 'Unknown section; ignored')
  for (const section of Object.keys(fields) as (keyof Curation)[]) {
    const rows = doc[section]
    if (rows === undefined) continue
    if (!rows || typeof rows !== 'object' || Array.isArray(rows)) { bad(section, 'Must be an object keyed by ID; ignored'); continue }
    for (const [id, row] of Object.entries(rows as Record<string, unknown>)) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) { bad(`${section}.${id}`, 'Must be an object; ignored'); continue }
      const kept: Record<string, unknown> = Object.hasOwn(into[section], id) ? { ...into[section][id] } : {}
      for (const [k, v] of Object.entries(row)) if (!Object.hasOwn(fields[section], k)) bad(`${section}.${id}.${k}`, 'Unknown field; ignored'); else if (!fields[section][k]!(v)) bad(`${section}.${id}.${k}`, 'Invalid value; ignored'); else kept[k] = v
      Object.defineProperty(into[section], id, { value: kept, enumerable: true, writable: true, configurable: true })
    }
  }
  return { curation: into, issues }
}

export const loadEvidence = (root: string): Evidence => {
  const e: Evidence = { shows: new Map(), characters: new Map(), vision: new Map(), curation: emptyCuration(), issues: [] }
  const popularity = join(root, 'catalogue/prominence.tsv'), current = join(root, 'catalogue/anilist.tsv'), vision = join(root, 'quality/vision.json'), dir = join(root, 'curation')
  if (existsSync(popularity)) for (const l of readFileSync(popularity, 'utf8').split('\n')) {
    if (!l || l.startsWith('#')) continue
    const [kind, id, people, year] = l.split('\t')
    if (kind === 'anime') e.shows.set(id!, { people: Number(people), year: Number(year) || 0 }); else e.characters.set(id!, Number(people))
  }
  // The AniList counts are newer and kinder to recent shows, so they replace the older ones.
  if (existsSync(current)) for (const l of readFileSync(current, 'utf8').split('\n')) {
    if (!l || l.startsWith('#')) continue
    const [id, , people, year] = l.split('\t')
    e.shows.set(id!, { people: Number(people), year: Number(year) || e.shows.get(id!)?.year || 0 })
  }
  if (existsSync(vision)) e.vision = new Map(Object.entries(JSON.parse(readFileSync(vision, 'utf8')) as Record<string, Vision>))
  // Files apply in name order, so a later one can refine an earlier one.
  if (existsSync(dir)) for (const f of readdirSync(dir).filter(f => f.endsWith('.json') && !f.endsWith('.schema.json')).sort()) {
    let raw: unknown
    try { raw = JSON.parse(readFileSync(join(dir, f), 'utf8')) } catch { e.issues.push({ level: 'warn', where: f, message: 'Not valid JSON; ignored' }); continue }
    e.issues.push(...readCuration(raw, f, e.curation).issues)
  }
  return e
}
