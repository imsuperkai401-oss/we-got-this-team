// Deterministic catalogue search. Pure: same catalogue + query => same ordering, for everyone.
import type { SearchCatalogue, SearchEntry } from '../contracts/aniq-contract-v1.ts'

/**
 * NFKC folds full/half-width forms. Only Latin combining marks (U+0300–036F) are dropped,
 * so Japanese voicing marks (が vs か) and the long-vowel mark survive.
 */
export const normalize = (s: string): string => s
  .normalize('NFKC').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC')
  .replace(/×/g, 'x').replace(/['’‘`]/g, '')
  .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim()

type Text = { norm: string; compact: string; starts: number[]; words: string[]; initials: string; sound: string }
type Item = { entry: SearchEntry; title: Text; aliases: Text[]; place: number }
const indexes = new WeakMap<SearchCatalogue, Item[]>()

/** Folds romanisation spellings of the same sound: Tarou/Taroo/Taro, Zyuuzou/Zyuzo, Shippuuden/Shippuden. */
const soundOf = (compact: string) => compact.replace(/ou|oo|oh(?![aeiou])/g, 'o').replace(/uu/g, 'u').replace(/aa/g, 'a').replace(/ii/g, 'i').replace(/ee/g, 'e').replace(/tch/g, 'cch')
const toText = (s: string): Text => {
  const norm = normalize(s)
  const starts = norm ? [0] : []
  for (let i = 0; i < norm.length; i++) if (norm[i] === ' ') starts.push(i + 1)
  const words = norm ? norm.split(' ') : [], compact = words.join('')
  return { norm, compact, starts, words, initials: words.length > 1 ? words.map(w => w[0]).join('') : '', sound: soundOf(compact) }
}
/** Build (or reuse) the index. Call once before readiness so the first keystroke is fast. */
export const prepare = (catalogue: SearchCatalogue): Item[] => {
  let items = indexes.get(catalogue)
  if (!items) {
    items = catalogue.entries.map((entry, place) => ({
      entry, place, title: toText(entry.label), aliases: entry.aliases.map(toText).filter(t => t.norm)
    }))
    indexes.set(catalogue, items)
  }
  return items
}

const allowance = (length: number) => length >= 8 ? 2 : length >= 4 ? 1 : 0

/** Smallest edit distance (with adjacent transposition) from q to any prefix of t[from..], or Infinity over k. */
const prefixDistance = (q: string, t: string, from: number, k: number): number => {
  const m = q.length, n = Math.min(t.length - from, m + k)
  if (n < m - k) return Infinity
  let before: number[] = [], prev: number[] = [], cur: number[] = []
  for (let j = 0; j <= n; j++) prev[j] = j
  for (let i = 1; i <= m; i++) {
    const lo = Math.max(1, i - k), hi = Math.min(n, i + k)
    cur = []
    cur[lo - 1] = lo === 1 ? i : Infinity
    let best = cur[lo - 1]!
    for (let j = lo; j <= hi; j++) {
      const a = q[i - 1], b = t[from + j - 1]
      let d = Math.min((prev[j] ?? Infinity) + 1, (cur[j - 1] ?? Infinity) + 1, (prev[j - 1] ?? Infinity) + (a === b ? 0 : 1))
      if (i > 1 && j > 1 && a === t[from + j - 2] && q[i - 2] === b) d = Math.min(d, (before[j - 2] ?? Infinity) + 1)
      cur[j] = d
      if (d < best) best = d
    }
    if (best > k) return Infinity
    before = prev; prev = cur
  }
  let best = Infinity
  for (let j = Math.max(0, m - k); j <= n; j++) best = Math.min(best, prev[j] ?? Infinity)
  return best <= k ? best : Infinity
}

const wordsArePrefixes = (query: string[], words: string[]) => {
  const used = new Set<number>()
  return query.every(q => {
    const i = words.findIndex((w, n) => !used.has(n) && w.startsWith(q))
    return i >= 0 && !!used.add(i)
  })
}

// exact title 0; exact alias, or the title's first or last whole word 1; other whole words 2; title prefix 3; alias prefix 4;
// word prefix 5; initials 6; same sound 7; substring 8; typo 9+distance.
// Level matches follow catalogue order, which runs from best known to least known and never depends on the question.
type Hit = { entry: SearchEntry; rank: number; left: number; place: number }
const typoRank = 9
/** Does the query equal whole words of the text, starting at a word? */
const wholeWords = (q: string, t: string, at: number) => t.startsWith(q, at) && (t.length === at + q.length || t[at + q.length] === ' ')
const strong = (q: Text, t: Text, alias: boolean): number => {
  if (t.norm === q.norm || t.compact === q.compact) return alias ? 1 : 0
  const whole = t.starts.find(s => wholeWords(q.norm, t.norm, s))
  if (whole !== undefined && q.norm.length > 1) return !alias && (whole === 0 || (t.words.length === 2 && whole === t.starts[1])) ? 1 : 2
  if (t.norm.startsWith(q.norm) || t.compact.startsWith(q.compact)) return alias ? 4 : 3
  if (t.starts.some(s => t.norm.startsWith(q.norm, s)) || (q.words.length > 1 && wordsArePrefixes(q.words, t.words))) return 5
  if (q.words.length === 1 && q.norm.length > 1 && t.initials.startsWith(q.norm)) return t.initials === q.norm ? 6 : 6.5
  if (q.sound.length > 2 && t.sound.startsWith(q.sound)) return 7
  if (t.norm.includes(q.norm) || t.compact.includes(q.compact)) return 8
  return Infinity
}
const typo = (q: Text, t: Text): number => {
  const k = allowance(q.norm.length)
  let best = Infinity
  if (k) for (const s of t.starts) best = Math.min(best, prefixDistance(q.norm, t.norm, s, k))
  return typoRank + best
}

/** Best matches first, at most one per entry. Blank or unmatched queries return []. */
export const search = (catalogue: SearchCatalogue, query: string, limit = 5): SearchEntry[] => {
  const q = toText(query)
  if (!q.norm || limit <= 0) return []
  const items = prepare(catalogue)
  const hits: Hit[] = []
  const collect = (score: (t: Text, alias: boolean) => number, skip?: Set<SearchEntry>) => {
    for (const { entry, title, aliases, place } of items) {
      if (skip?.has(entry)) continue
      let rank = score(title, false), left = Math.max(0, title.compact.length - q.compact.length)
      for (const a of aliases) {
        const r = score(a, true), l = Math.max(0, a.compact.length - q.compact.length)
        if (r < rank || (r === rank && l < left)) { rank = r; left = l }
      }
      if (rank < Infinity) hits.push({ entry, rank, left, place })
    }
  }
  collect((t, alias) => strong(q, t, alias))
  if (hits.length < limit) collect(t => typo(q, t), new Set(hits.map(h => h.entry)))
  return hits
    .sort((a, b) => a.rank - b.rank || (a.rank >= 8 ? a.left - b.left : 0) || a.place - b.place)
    .slice(0, limit).map(h => h.entry)
}
