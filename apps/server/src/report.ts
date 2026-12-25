// The administrator's view of difficulty and picture quality. Built on request from anonymous totals; holds no names or player IDs.
import { calibrate, limits, usablePlays } from './calibrate.ts'
import type { Measured } from './calibrate.ts'
import type { Bundle } from './content.ts'
import type { Store } from './store.ts'

type Line = { question: string; answer: string; mode: string; tier: string; estimate: number; answers: number; players: number; solved: number; expected: number; medianMs: number | null; averageStage: number | null; wrongs: number; shift: number }
const tally = <T>(xs: T[], of: (x: T) => string[]) => { const m: Record<string, number> = {}; for (const x of xs) for (const k of of(x)) m[k] = (m[k] ?? 0) + 1; return m }
const spread = (qs: { tier: string }[]) => ({ easy: 0, medium: 0, hard: 0, ...tally(qs, q => [q.tier]) })
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d
const quantile = (xs: number[], p: number) => xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))]! : null

export const difficultyReport = (store: Store, bundle: Bundle, counts: Record<string, Record<string, number>>) => {
  const base = bundle.baseline ?? bundle, all = store.plays(), { plays, dropped } = usablePlays(all)
  const { measured } = calibrate(plays, new Map(base.questions.map(q => [q.id, q.difficulty.score])))
  const byId = new Map(bundle.questions.map(q => [q.id, q]))
  const lines = [...measured].map(([id, m]): Line & { m: Measured } => { const q = byId.get(id)!; return {
    question: id, answer: q.answer, mode: q.category, tier: q.tier, estimate: base.questions.length ? q.difficulty.score - q.difficulty.shift : 0, answers: m.answers, players: m.players, solved: round(m.rate), expected: round(m.expected), medianMs: m.medianMs, averageStage: m.averageStage === null ? null : round(m.averageStage), wrongs: round(m.averageWrongs, 1), shift: round(m.shift, 1), m } })
  const out = (xs: typeof lines) => xs.slice(0, 100).map(({ m: _, ...l }) => l), sure = lines.filter(l => l.m.confident)
  const boards = plays.filter(p => p.format === 'connect' && p.wrongs !== null), solvedMs = boards.filter(b => b.correct).map(b => b.elapsed!), players = new Set(boards.map(b => b.player)).size
  const solved = boards.filter(b => b.correct).length, ranOut = boards.filter(b => b.result === 'timeout').length, enough = boards.length >= 60 && players >= 5
  const reports = store.reported()
  const review = [...bundle.flags].flatMap(([id, f]) => f.filter(x => x.level === 'review').map(x => ({ picture: id, problem: x.code, detail: x.detail })))
  return {
    generatedAt: new Date().toISOString(), contentVersion: bundle.version, limits,
    evidence: { recordedAnswers: all.length, usedAnswers: plays.length, players: new Set(plays.map(p => p.player)).size, setAside: dropped, measuredQuestions: sure.length, correctedQuestions: bundle.questions.filter(q => q.difficulty.shift).length },
    tooEasy: out(sure.filter(l => l.m.rate - l.m.expected >= 0.2).sort((a, b) => (b.m.rate - b.m.expected) - (a.m.rate - a.m.expected))),
    tooHard: out(sure.filter(l => l.m.expected - l.m.rate >= 0.2).sort((a, b) => (b.m.expected - b.m.rate) - (a.m.expected - a.m.rate))),
    // Many confident wrong names, or players saying so, means the picture may fit more than one answer.
    possiblyAmbiguous: out(lines.filter(l => (l.m.answers >= 5 && l.m.players >= 3 && l.m.averageWrongs >= 2 && l.m.rate < 0.6) || reports.some(r => r.question === l.question && r.reason === 'answer')).sort((a, b) => b.wrongs - a.wrongs)),
    playerReports: reports.slice(0, 100),
    needsVisualReview: { count: review.length, byProblem: tally(review, r => [r.problem]), items: review.slice(0, 300) },
    heldBack: { count: bundle.held.length, byReason: tally(bundle.held, h => h.reasons.map(r => r.split(':')[0]!)), items: bundle.held.slice(0, 500), replacedInsideSets: bundle.swaps.length },
    insufficientlyTested: { count: bundle.questions.length - sure.length, neverAnswered: bundle.questions.length - lines.length, needs: `${limits.questionAnswers} first answers from ${limits.questionPlayers} people` },
    distribution: {
      byMode: counts, byCategory: Object.fromEntries([...new Set(bundle.questions.map(q => q.category))].sort().map(c => [c, spread(bundle.questions.filter(q => q.category === c))])),
      byGenre: Object.fromEntries([...new Set(bundle.questions.flatMap(q => q.genres))].sort().map(g => [g, spread(bundle.questions.filter(q => q.genres.includes(g)))]))
    },
    connectingImages: {
      boards: boards.length, players, solved: boards.length ? round(solved / boards.length) : null, ranOutOfTime: boards.length ? round(ranOut / boards.length) : null,
      triedAndRanOut: boards.filter(b => b.result === 'timeout' && b.wrongs! > 0).length, medianMs: quantile(solvedMs, 0.5), slowTenthMs: quantile(solvedMs, 0.9), solvedAfter20s: solvedMs.filter(ms => ms > 20_000).length,
      advice: !enough ? 'Not enough boards yet: 60 boards from 5 people are needed to judge the 25-second limit.'
        : solvedMs.filter(ms => ms > 20_000).length / Math.max(1, solved) > 0.15 || ranOut / boards.length > 0.45 ? 'Many boards are finished late or not at all. Consider more time.' : quantile(solvedMs, 0.9)! < 16_000 ? 'Nine in ten solves take under 16 seconds. 20 seconds may be enough.' : 'The limit looks right.'
    }
  }
}
export type DifficultyReport = ReturnType<typeof difficultyReport>

const esc = (v: unknown) => String(v ?? '–').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const table = (rows: Record<string, unknown>[], empty: string) => !rows.length ? `<p class="none">${esc(empty)}</p>`
  : `<div class="wide"><table><tr>${Object.keys(rows[0]!).map(k => `<th>${esc(k)}</th>`).join('')}</tr>${rows.map(r => `<tr>${Object.values(r).map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</table></div>`
const named = (o: Record<string, Record<string, unknown>>) => Object.entries(o).map(([name, v]) => ({ name, ...v }))
/** A plain page that works on a phone. No scripts. */
export const reportPage = (r: DifficultyReport) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>AniQ difficulty report</title>
<style>body{font:15px/1.45 system-ui,sans-serif;margin:0 auto;max-width:980px;padding:16px;background:#0b1020;color:#e8edf7}h1{font-size:22px}h2{font-size:17px;margin:28px 0 6px}.wide{overflow:auto}table{border-collapse:collapse;font-size:13px;white-space:nowrap}td,th{padding:5px 9px;border-bottom:1px solid #26304a;text-align:left}th{color:#9fb0d0}.none{color:#9fb0d0}</style>
<h1>AniQ difficulty report</h1><p>${esc(r.evidence.usedAnswers)} usable answers from ${esc(r.evidence.players)} people. ${esc(r.evidence.measuredQuestions)} questions have enough answers to judge; ${esc(r.evidence.correctedQuestions)} have been corrected. A question needs ${esc(r.insufficientlyTested.needs)}.</p>
<h2>Too easy</h2>${table(r.tooEasy, 'None proven yet.')}<h2>Too difficult</h2>${table(r.tooHard, 'None proven yet.')}<h2>Possibly ambiguous</h2>${table(r.possiblyAmbiguous, 'None so far.')}
<h2>Reported by players</h2>${table(r.playerReports, 'No reports.')}
<h2>Connecting Images</h2>${table([{ ...r.connectingImages, advice: undefined }].map(({ advice: _, ...x }) => x), '')}<p>${esc(r.connectingImages.advice)}</p>
<h2>Not tested enough</h2><p>${esc(r.insufficientlyTested.count)} questions, of which ${esc(r.insufficientlyTested.neverAnswered)} were never answered.</p>
<h2>Questions per mode</h2>${table(named(r.distribution.byMode), '')}<h2>Questions per genre</h2>${table(named(r.distribution.byGenre), '')}
<h2>Pictures to look at (${esc(r.needsVisualReview.count)})</h2>${table(r.needsVisualReview.items, 'None.')}
<h2>Held back (${esc(r.heldBack.count)})</h2>${table(r.heldBack.items.map(h => ({ id: h.id, reason: h.reasons.join('; ') })), 'None.')}
<h2>Answers set aside</h2>${table(Object.entries(r.evidence.setAside).map(([why, answers]) => ({ why, answers })), '')}</html>`
