// Writes finished matches straight into a store, the way a room does, so weeks of play take milliseconds.
import type { MatchReview, Mode, Outcome, Question, Rules } from '../../packages/contracts/index.ts'
import { duel } from '../../packages/contracts/index.ts'
import type { LiveQuestion } from '../../apps/server/src/content.ts'
import type { Store } from '../../apps/server/src/store.ts'
import { randomUUID } from 'node:crypto'

export type Shown = { id: string; anime?: string; genres?: string[]; tier?: 'easy' | 'medium' | 'hard'; score?: number; frames?: string[] }
/** Per question: milliseconds for a right answer, or null for a miss. */
export type Side = { id: string; name: string; times: (number | null)[]; stage?: number; left?: boolean }
export const record = (store: Store, sides: Side[], shown: Shown[], o: { at?: number; mode?: Mode; contest?: boolean; rules?: Partial<Rules>; unreliable?: string[] } = {}) => {
  const matchId = randomUUID(), rules = { ...duel, mode: o.mode ?? 'rush', count: shown.length, ...o.rules } as Rules, finishedAt = o.at ?? Date.now(), total = new Map(sides.map(s => [s.id, 0])), questions: MatchReview['questions'] = []
  const now = Date.now
  shown.forEach((s, i) => {
    const q = { id: s.id, target: 'anime', subjectId: s.anime ?? s.id, animeId: s.anime ?? s.id, category: 'scenes', tier: s.tier ?? 'medium', genres: s.genres ?? ['action'], difficulty: { score: s.score ?? 50 } } as unknown as LiveQuestion
    const asked = { instanceId: randomUUID(), number: i + 1, tier: q.tier, durationMs: 20_000, input: { kind: 'search' }, assets: [], stages: [{ effect: 'zoom' }, { effect: 'zoom' }, { effect: 'still' }] } as unknown as Question
    const outcomes: Outcome[] = sides.map(p => {
      const t = p.times[i]!, right = t !== null && t !== undefined, base = right ? 100 : 0, speed = right ? Math.round(30 * (1 - t / 20_000)) : 0
      total.set(p.id, total.get(p.id)! + base + speed)
      return { playerId: p.id, result: right ? 'correct' : 'pass', elapsedMs: right ? t : null, stage: right ? p.stage ?? 0 : null, baseAward: base, speedAward: speed, stakeDelta: 0, delta: base + speed, total: total.get(p.id)! }
    })
    Date.now = () => finishedAt - (shown.length - i) * 1000
    try { store.settled({ matchId, instanceId: asked.instanceId, rules, question: q, asked, reveal: { instanceId: asked.instanceId, answer: s.id, explanation: '', credits: [], outcomes }, frames: s.frames ?? [`f:${s.id}`], kind: 'regular', wrongs: new Map(), unreliable: new Set(o.unreliable ?? []) }) } finally { Date.now = now }
    questions.push({ question: asked, answer: s.id, explanation: '', credits: [], outcomes })
  })
  const staying = sides.filter(s => !s.left), best = Math.max(...staying.map(s => total.get(s.id)!)), contest = o.contest ?? true
  store.finished({
    matchId, rules, finishedAt, contest, winnerIds: contest ? staying.filter(s => total.get(s.id) === best).map(s => s.id) : [], awards: { biggestComeback: null, earliestUnaided: null }, questions,
    players: sides.map(s => ({ id: s.id, name: s.name, score: total.get(s.id)!, correct: s.times.filter(t => t !== null).length, unaided: 0, forfeited: !!s.left }))
  }, [], id => shown.find(s => (s.anime ?? s.id) === id)?.genres ?? ['action'])
  return matchId
}
let made = 0
/** `n` questions nobody has seen before. */
export const fresh = (n: number, o: Partial<Shown> = {}): Shown[] => Array.from({ length: n }, () => ({ id: `q${++made}`, ...o }))
