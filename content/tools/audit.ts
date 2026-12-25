// npm run content:audit: plans real decks, renders every clue the way a phone would show it, and checks the pixels.
// Prints a summary and writes content/quality/report.json. It measures the drawn result, not the planner's own numbers.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { duel } from '../../packages/contracts/index.ts'
import type { Mode, Stage, Tier } from '../../packages/contracts/index.ts'
import { ContentStore, contentRoot } from '../../apps/server/src/content.ts'
import { eligible, planDeck } from '../../apps/server/src/deck.ts'
import type { Card } from '../../apps/server/src/deck.ts'
import { disguise } from '../../apps/server/src/style.ts'
import { parallel } from './ingest.ts'

type Shot = Pick<Stage, 'effect' | 'crop' | 'tiles' | 'pixelWidth' | 'blurFraction'>
type Raw = { px: Buffer; w: number; h: number }
const cache = new Map<string, Raw>()
export const loadRaw = async (hash: string): Promise<Raw> => {
  const had = cache.get(hash); if (had) return had
  const { data, info } = await sharp(join(contentRoot, 'build/assets', hash, 'full.webp')).greyscale().resize({ width: 240 }).raw().toBuffer({ resolveWithObject: true })
  const raw = { px: info.channels === 1 ? data : Buffer.from(data.filter((_, i) => i % info.channels === 0)), w: info.width, h: info.height }
  cache.set(hash, raw); return raw
}
/** Draws one stage and reads it back: brightness on screen, and blocks with something to make out, counted against the clear picture. */
export const look = async (hash: string, s: Shot) => {
  const raw = await loadRaw(hash), { w, h } = raw; let px = raw.px
  if (s.effect === 'pixel' && s.pixelWidth) { const pw = s.pixelWidth, ph = Math.max(1, Math.round(pw * h / w)); px = await sharp(await sharp(px, { raw: { width: w, height: h, channels: 1 } }).resize(pw, ph, { fit: 'fill' }).toColourspace('b-w').raw().toBuffer(), { raw: { width: pw, height: ph, channels: 1 } }).resize(w, h, { fit: 'fill', kernel: 'nearest' }).toColourspace('b-w').raw().toBuffer() }
  if (s.effect === 'blur' && s.blurFraction) px = await sharp(px, { raw: { width: w, height: h, channels: 1 } }).blur(Math.max(0.3, s.blurFraction * w)).toColourspace('b-w').raw().toBuffer()
  const [x, y, cw, ch] = s.crop ?? [0, 0, 1, 1], tiles = s.tiles ? new Set(s.tiles) : null, b = 8
  let light = 0, on = 0, told = 0, exact = 0, blocks = 0, all = 0
  for (let by = 0; by + b <= h; by += b) for (let bx = 0; bx + b <= w; bx += b) {
    const read = (from: Buffer) => { let n = 0, q = 0; for (let j = 0; j < b; j++) for (let i = 0; i < b; i++) { const v = from[(by + j) * w + bx + i]!; n += v; q += v * v } const m = n / b ** 2; return [m, Math.sqrt(Math.max(0, q / b ** 2 - m * m))] as const }
    const worth = ([m, d]: readonly [number, number]) => m > 14 ? Math.min(1, d / 14) : 0
    const clear = read(raw.px); blocks++; all += worth(clear)
    const u = (bx + b / 2) / w, v = (by + b / 2) / h
    if (u < x || u > x + cw || v < y || v > y + ch || (tiles && !tiles.has(Math.min(3, Math.floor(v * 4)) * 4 + Math.min(3, Math.floor(u * 4))))) continue
    const r = read(px); on++; light += r[0]; told += worth(r)
    // Big pixels have contrast of their own, so what a clue gives is judged by how close it is to the clear picture.
    let off = 0; if (px !== raw.px) for (let j = 0; j < b; j++) for (let i = 0; i < b; i++) off += (px[(by + j) * w + bx + i]! - raw.px[(by + j) * w + bx + i]!) ** 2
    exact += worth(clear) * Math.max(0, 1 - Math.sqrt(off / b ** 2) / (clear[1] + 2))
  }
  return { light: on ? light / on : 0, seen: on / blocks, share: all ? exact / all : 0, rich: told / blocks }
}
export type Findings = Record<'cards' | 'dark opening' | 'nothing to see at first' | 'opening shows nearly all' | 'later clue adds little' | 'any problem', number>
export const auditCards = async (cards: { stages: Stage[]; hashOf(id: string): string }[]): Promise<{ findings: Findings; bad: number[] }> => {
  const f: Findings = { cards: 0, 'dark opening': 0, 'nothing to see at first': 0, 'opening shows nearly all': 0, 'later clue adds little': 0, 'any problem': 0 }, bad: number[] = []
  await parallel(cards, async ({ stages, hashOf }, at) => {
    if (stages.length < 3) return
    const seen = await Promise.all(stages.map(s => look(hashOf(s.assetIds.at(-1)!), s))), first = seen[0]!, why = new Set<keyof Findings>()
    if (first.light < 30) why.add('dark opening')
    if (first.rich < 0.03) why.add('nothing to see at first')
    if (stages[0]!.effect !== 'flash' && first.share > 0.85) why.add('opening shows nearly all')
    for (let i = 1; i < 3; i++) if (stages[i]!.assetIds.at(-1) === stages[i - 1]!.assetIds.at(-1) && stages[i]!.effect !== 'flash' && stages[i - 1]!.effect !== 'flash' && seen[i]!.share < seen[i - 1]!.share + 0.05) why.add('later clue adds little')
    f.cards++; for (const w of why) f[w]++
    if (why.size) { f['any problem']++; bad.push(at) }
  })
  return { findings: f, bad }
}

if (import.meta.main) {
  const store = new ContentStore({ drafts: true }), b = store.current, none = new Set<string>(), per = Number(process.argv[2] ?? 6)
  const cards: Card[] = [], hashOf = (id: string) => b.assets.get(id)!.hash, short: string[] = []
  for (const mode of ['rush', 'show', 'dna', 'memory', 'speedrun', 'mastery', 'mixed'] as Mode[]) for (const difficulty of ['easy', 'medium', 'hard'] as Tier[]) for (let i = 0; i < per; i++) {
    const d = planDeck({ bundle: b, rules: { ...duel, mode, difficulty }, excluded: none, seed: `audit:${mode}:${difficulty}:${i}` })
    cards.push(...d.cards); if (d.cards.length < duel.count) short.push(`${mode} ${difficulty}`)
  }
  const { findings } = await auditCards(cards.map(c => ({ stages: c.presentation.stages as Stage[], hashOf })))
  const boards = { boards: 0, notOneAnswer: 0, foundByShape: 0, foundByStyle: 0, foundAsOddOneOut: 0 }
  for (let i = 0; i < per * 12; i++) for (const c of (d => [...d.cards, ...d.reserves])(planDeck({ bundle: b, rules: { ...duel, mode: 'connect' }, excluded: none, seed: `audit:connect:${i}` }))) {
    const ids = c.presentation.stages[0]!.assetIds, rows = [0, 3, 6].map(s => ids.slice(s, s + 3)), shows = rows.map(r => r.map(x => b.assets.get(x)!.animeId)), shape = (x: string) => { const a = b.assets.get(x)!, r = a.width / a.height; return r > 1.95 ? 2 : r > 1.55 ? 1 : 0 }
    boards.boards++
    if (shows[0]!.filter(x => shows.every(r => r.includes(x))).join() !== c.question.animeId) boards.notOneAnswer++
    if (rows.every((r, k) => r.filter(x => shape(x) === shape(c.links![k]!)).length === 1)) boards.foundByShape++
    const hidden = disguise(rows.map(r => r.map(x => b.styles.get(x)!)), rows.map((r, k) => r.indexOf(c.links![k]!)))
    if (hidden === 0) boards.foundByStyle++; if (hidden === 1) boards.foundAsOddOneOut++
  }
  const tally = (xs: string[]) => xs.reduce<Record<string, number>>((n, k) => { n[k] = (n[k] ?? 0) + 1; return n }, {})
  const coverage: Record<string, Record<Tier, number>> = {}
  for (const q of eligible(b, { ...duel, mode: 'mixed' }, none)) for (const k of ['all', q.category, ...q.genres.map(g => `genre: ${g}`)]) (coverage[k] ??= { easy: 0, medium: 0, hard: 0 })[q.tier]++
  const focus = store.stats().series.filter(s => s.focusQuestions >= 8)
  const report = {
    pictures: b.assets.size, questions: b.questions.length, shows: new Set(b.questions.map(q => q.animeId)).size,
    clues: findings, connectingImages: boards, decksTooShort: tally(short), questionsByDifficulty: coverage, questionsByMode: store.stats().modes,
    seriesFocus: { showsWithAFullMatch: focus.length, showsWithAnEmptyDifficulty: focus.filter(s => Object.values(s.byDifficulty).some(n => !n)).length, byShow: Object.fromEntries(focus.map(s => [s.id, s.byDifficulty])) },
    pictureFlags: tally([...b.flags.values()].flat().map(f => `${f.code} (${f.level})`)), replacedInsideSets: b.swaps,
    heldBack: b.held, needsReview: [...b.flags].flatMap(([picture, f]) => f.filter(x => x.level === 'review').map(x => ({ picture, problem: x.code, detail: x.detail }))),
    curationProblems: store.issues.filter(i => i.where.includes('.json') || i.where.startsWith('curation')).map(i => `${i.where}: ${i.message}`)
  }
  const dir = join(contentRoot, 'quality'); if (!existsSync(dir)) mkdirSync(dir)
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 1) + '\n')
  console.log({ clues: findings, connectingImages: boards, decksTooShort: report.decksTooShort, pictureFlags: report.pictureFlags, held: tally(b.held.flatMap(h => h.reasons.map(r => `${h.kind}: ${r.split(':')[0]}`))) }); console.table(coverage)
}
