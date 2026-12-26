// Step 6: turns the reviewers' notes into evidence sets. Sets are chosen by rule from what a reviewer said about each picture.
// node content/tools/mind/compose.ts   -> content/packs/mind-evidence/evidence.json
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { evidenceCategories } from '../../../packages/contracts/aniq-mind-v1.ts'
import type { EvidenceCategory } from '../../../packages/contracts/aniq-mind-v1.ts'
import { hamming } from '../../../apps/server/src/content-schema.ts'
import type { AssetSource, PackSource, Rect } from '../../../apps/server/src/content-schema.ts'
import { contentRoot, loadCatalogueSources, loadPacks } from '../../../apps/server/src/content.ts'
import { seeded } from '../../../apps/server/src/deck.ts'
import { loadEvidence } from '../../../apps/server/src/evidence.ts'
import { checkMind } from '../../../apps/server/src/mind-content.ts'
import type { MindEvidence, MindSet, MindSource } from '../../../apps/server/src/mind-content.ts'
import { work } from './gather.ts'
import type { Measured } from './pictures.ts'
import type { Listed } from './sheets.ts'

type Note = { c?: string; s?: number; a?: string; p?: boolean; k?: number[]; x?: string }
/** Shows whose pictures are not wanted here at all. */
const unwanted = new Set(['keijo', 'kiss-x-sis', 'yosuga-no-sora'])
const short: Record<string, string> = { eq: 'equipment', cr: 'creature', cl: 'clothing', lo: 'location', ob: 'object', sy: 'symbol', te: 'technology', fo: 'food' }
export type Kept = Measured & { c: EvidenceCategory; s: number; a: string; p: boolean; cut?: Rect }
export const rules = { standard: 3, openingFrom: 12, openingTo: 55, /** Pictures of a lead before the decisive one. */ leads: 2, lastFrom: 62, growth: 22 }

/** Chooses the last picture and the ones before it. Returns null when no honest set of this size is left. */
const build = (pool: Kept[], size: number, random: () => number, hard: boolean): Kept[] | null => {
  let best: Kept[] | null = null, high = -Infinity
  const last = pool.filter(p => p.s >= rules.lastFrom), rest = pool
  if (!last.length || rest.length < size - 1) return null
  for (let n = 0; n < 1500; n++) {
    const end = last[Math.floor(random() * last.length)]!, chosen: Kept[] = []
    const from = rest.filter(p => p.s <= end.s && p.id !== end.id).map(p => [random(), p] as const).sort((a, b) => a[0] - b[0]).map(x => x[1])
    for (const p of from) { if (chosen.length === size - 1) break; if (p.c === 'main-character' && chosen.filter(c => c.c === 'main-character').length >= rules.leads) continue; if (![end, ...chosen].some(c => hamming(c.dhash, p.dhash) <= 12)) chosen.push(p) }
    if (chosen.length < size - 1) continue
    chosen.sort((a, b) => a.s - b.s)
    // The quietest picture without a lead opens the case. Pictures with a lead must then not be quieter than it.
    const first = chosen[0]!
    if (first.p || first.s < rules.openingFrom || first.s > rules.openingTo || end.s - first.s < rules.growth) continue
    const kinds = new Set(chosen.map(p => p.c)), wanted = hard ? 22 : 30
    const steps = chosen.slice(1).reduce((v, p, i) => v + (p.s > chosen[i]!.s ? 1 : 0), 0)
    const value = kinds.size * 14 + steps * 5 - Math.abs(first.s - wanted) * 0.8 + (end.c === 'main-character' ? 16 : 0) + end.s * 0.25 - chosen.filter(p => p.p).length * 5
      - (hard ? chosen.reduce((v, p) => v + p.s, 0) / chosen.length * 0.8 : 0) - (chosen.filter(p => p.c === 'supporting-character').length > 3 ? 12 : 0) + (first.c === 'supporting-character' ? -34 : 0)
      + new Set([end, ...chosen].map(p => p.season + p.episode)).size * 2
    if (value > high) { high = value; best = [...chosen, end] }
  }
  return best
}

if (import.meta.main) {
  const read = <T>(f: string) => JSON.parse(readFileSync(f, 'utf8')) as T
  const { anime } = loadCatalogueSources(), known = new Map(anime.map(a => [a.id, a])), evidence = loadEvidence(contentRoot)
  const measured = new Map(read<Measured[]>(join(work, 'measured.json')).map(m => [m.id, m])), listed = read<Record<string, { sheets: string[]; pictures: Listed[] }>>(join(work, 'review.json'))
  // The same frame in an older pack keeps its frame ID, so a player who just saw it there is not shown it again, and exclusions carry over.
  const older = new Map<string, { id: string; frameId: string }>(), looks = new Map<string, { id: string; frameId: string; dhash: string }[]>()
  for (const d of readdirSync(join(contentRoot, 'packs'))) { const f = join(contentRoot, 'packs', d, 'pack.json'); if (existsSync(f)) for (const a of read<PackSource>(f).assets) older.set(a.source, { id: a.id, frameId: a.family ?? a.frameId }) }
  for (const p of loadPacks()) for (const a of p.assets) looks.set(a.animeId ?? '', [...looks.get(a.animeId ?? '') ?? [], { id: a.id, frameId: a.family ?? a.frameId, dhash: a.dhash }])
  const out: MindSource = { pack: 'mind-evidence', version: 1, assets: [], sets: [] }, why: Record<string, number> = {}, tally = { shows: 0, seen: 0, kept: 0, problems: [] as string[] }
  const plans: { id: string; kept: Kept[]; people: number }[] = []
  // Corrections from the second look at finished sets win over the first notes.
  const secondFile = join(work, 'second/applied.json'), second: Record<string, Note> = existsSync(secondFile) ? read(secondFile) : {}, record: string[] = []
  for (const f of readdirSync(join(work, 'reviews')).filter(f => f.endsWith('.json')).sort()) {
    const id = f.slice(0, -5), list = listed[id]
    if (unwanted.has(id)) continue
    if (!list || !known.has(id)) { tally.problems.push(`${id}: no such show`); continue }
    let notes: Record<string, Note>
    try { notes = read(join(work, 'reviews', f)) } catch { tally.problems.push(`${id}: unreadable`); continue }
    const kept: Kept[] = [], drop = (w: string) => { why[w] = (why[w] ?? 0) + 1 }
    tally.shows++
    for (const l of list.pictures) {
      const m = measured.get(l.id)!, n = notes[l.cell] && { ...notes[l.cell], ...second[l.id] }
      tally.seen++
      if (!n) { tally.problems.push(`${id} ${l.cell}: not reviewed`); continue }
      record.push(JSON.stringify({ show: id, source: m.url, ...n }))
      if (n.x) { drop('rejected by the reviewer'); continue }
      // Some reviewers shortened the names. Every short form fits exactly one category.
      const full = typeof n.c === 'string' && n.c ? evidenceCategories.filter(c => c.startsWith(n.c!) || c.startsWith(short[n.c!] ?? '?')) : []
      if (full.length === 1) n.c = full[0]!
      if (!evidenceCategories.includes(n.c as EvidenceCategory) || typeof n.s !== 'number' || !n.a?.trim()) { tally.problems.push(`${id} ${l.cell}: incomplete note`); continue }
      const twin = older.get(m.url) ?? looks.get(id)?.find(a => hamming(a.dhash, m.dhash) <= 4)
      if (twin && evidence.curation.assets[twin.id]?.exclude) { drop('excluded earlier'); continue }
      if (n.s < rules.openingFrom) { drop('says too little'); continue }
      n.a = n.a.replace(new RegExp(`\\b${known.get(id)!.label.replace(/[^\w ]/g, '.')}\\b`, 'ig'), 'this show')
      // A crop is only honoured while enough picture remains. One meant to remove a watermark is not optional.
      const cut = n.k?.length === 4 && n.k.every(v => v >= 0 && v <= 1) && n.k[0]! + n.k[2]! <= 1.001 && n.k[1]! + n.k[3]! <= 1.001 && n.k[2]! * m.width >= 560 && n.k[3]! >= 0.5 ? n.k as unknown as Rect : undefined
      if (n.k && !cut) { drop('too small once cropped'); continue }
      kept.push({ ...m, ...(cut ? { cut } : {}), c: n.c === 'decisive' ? 'main-character' : n.c as EvidenceCategory, s: Math.round(n.s), a: n.a.trim().slice(0, 110), p: !!n.p || n.c === 'decisive' || n.c === 'main-character' })
    }
    tally.kept += kept.length
    plans.push({ id, kept, people: evidence.shows.get(id)?.people ?? 0 })
  }
  const outcome = { standard: 0, boss: 0, shows: new Set<string>(), three: 0, bossShows: 0 }
  for (const { id, kept } of plans) {
    const random = seeded(`mind ${id}`)
    const attempt = (boss: boolean, most: number) => {
      const left = new Map(kept.map(k => [k.id, k])), sets: { boss: boolean; list: Kept[] }[] = [], take = (size: number, hard: boolean) => { const s = build([...left.values()], size, random, hard); for (const p of s ?? []) left.delete(p.id); return s }
      const early = boss ? take(7, true) : null; if (early) sets.push({ boss: true, list: early })
      for (let n = 0; n < most; n++) { const s = take(6, false); if (!s) break; sets.push({ boss: false, list: s }) }
      return sets
    }
    // Three ordinary sets matter most. The Black Case only takes pictures when at least two ordinary sets remain.
    const plain = attempt(false, rules.standard), withCase = attempt(true, rules.standard), usual = (l: typeof plain) => l.filter(s => !s.boss).length
    const sets = usual(withCase) >= Math.min(2, usual(plain)) && withCase.some(s => s.boss) && usual(withCase) >= 2 ? withCase : plain
    let n = 0
    for (const s of sets.sort((a, b) => Number(a.boss) - Number(b.boss))) {
      const set: MindSet = { id: s.boss ? `me-${id}-case` : `me-${id}-${++n}`, animeId: id, ...(s.boss ? { boss: true as const } : {}), review: { by: 'ai' }, evidence: [] }
      set.evidence = s.list.map((p, i): MindEvidence => ({ asset: `me-${p.id}`, category: i === s.list.length - 1 ? 'decisive' : p.c, strength: p.s, about: p.a }))
      out.sets.push(set)
      for (const p of s.list) {
        const twin = older.get(p.url) ?? looks.get(id)?.find(a => hamming(a.dhash, p.dhash) <= 4)
        out.assets.push({ id: `me-${p.id}`, file: p.id.replace('~', '-'), frameId: twin?.frameId ?? `mind:${p.id}`, subjectId: `${id}:mind`, animeId: id, ...(p.cut ? { cut: p.cut } : {}), source: p.url, credit: `Image via ${p.site === 'kitsu' ? 'Kitsu' : 'Crunchyroll'} · © its rights holders` } as AssetSource)
      }
      outcome.shows.add(id); if (s.boss) outcome.boss++; else outcome.standard++
    }
    if (n === 3) outcome.three++
  }
  const wrong = checkMind([out], known)
  for (const w of wrong.slice(0, 20)) console.error(w.where, w.message)
  if (wrong.length) process.exit(1)
  const dir = join(contentRoot, 'packs/mind-evidence'); mkdirSync(dir, { recursive: true })
  const rows = (a: unknown[]) => '[\n' + a.map(x => JSON.stringify(x)).join(',\n') + '\n]'
  writeFileSync(join(dir, 'evidence.json'), `{"pack":"mind-evidence","version":1,\n"assets":${rows(out.assets)},\n"sets":${rows(out.sets)}}\n`)
  // Every judgement, kept so that adding pictures later does not mean looking at these again.
  writeFileSync(join(dir, 'reviewed.jsonl'), record.join('\n') + '\n')
  console.log({ ...tally, problems: tally.problems.length, dropped: why, shows: outcome.shows.size, threeSets: outcome.three, standard: outcome.standard, blackCases: outcome.boss, placements: outcome.standard * 6 + outcome.boss * 7 })
  for (const p of tally.problems.slice(0, 25)) console.log('  ', p)
}
