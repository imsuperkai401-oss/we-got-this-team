// Whole bot matches with the installed pictures at every length and difficulty. node tests/tools/mind-soak.ts [matches per cell]
import assert from 'node:assert/strict'
import { ContentStore } from '../../apps/server/src/content.ts'
import type { BotLevel } from '../../apps/server/src/bot.ts'
import { MindWorld } from '../support/mind.ts'

const bundle = new ContentStore({ drafts: true }).current, n = Number(process.argv[2] ?? 3)
if (bundle.mind!.length < 100) { console.log('SKIPPED: run npm run content:mind first'); process.exit(0) }
let played = 0; const wins: Record<string, number> = {}, all = { questions: 0, solved: 0, clues: 0, privates: 0, shows: new Set<string>() }
for (const count of [8, 12, 16, 20]) for (const difficulty of ['mixed', 'easy', 'medium', 'hard'] as const) for (let i = 0; i < n; i++) {
  const levels = ([['hard', 'easy'], ['normal', 'easy'], ['hard', 'normal']] as [BotLevel, BotLevel][])[i % 3]!, w = new MindWorld(count, { difficulty }, '', bundle)
  const r = w.bots(levels, `${count}${difficulty}${i}`), review = w.store.review(w.state.matchId!, 'a')!, regular = review.questions.filter(q => q.mind!.kind !== 'sudden_death')
  assert.equal(w.state.phase, 'results'); assert.equal(regular.length, count); assert.equal(regular.at(-1)!.mind!.kind, 'black_case'); assert.equal(new Set(review.questions.map(q => q.answer)).size, review.questions.length, 'no show twice')
  if (difficulty !== 'mixed') assert.ok(regular.slice(0, -1).every(q => q.question.tier === difficulty))
  const marks = review.questions.flatMap(q => q.mind!.pictures.map(p => p.asset.hash)); assert.equal(new Set(marks).size, marks.length, 'no picture twice')
  played++; const key = `${levels[0]} v ${levels[1]}`; wins[key] = (wins[key] ?? 0) + (r.winner === 'a' ? 1 : r.winner ? 0 : 0.5)
  for (const q of regular) { all.shows.add(q.answer); for (const p of q.mind!.players) { all.questions++; all.solved += p.award ? 1 : 0; all.clues += p.purchases.length; all.privates += p.purchases.filter(x => x.private).length } }
}
const per = played / 3; console.log(`${played} matches finished. Stronger bot won: ${Object.entries(wins).map(([k, v]) => `${k} ${Math.round(v / per * 100)}%`).join(', ')}. Solved ${Math.round(all.solved / all.questions * 100)}%, ${(all.clues / all.questions).toFixed(2)} clues a question each, ${all.privates} private, ${all.shows.size} different shows`)
