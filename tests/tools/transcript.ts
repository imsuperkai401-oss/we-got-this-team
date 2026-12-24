// Records a real two-client match: docs/two-player-transcript.txt and packages/client/fixtures/events.json
import { mkdirSync, writeFileSync } from 'node:fs'
import { duel } from '../../packages/contracts/index.ts'
import type { ServerMessage } from '../../packages/contracts/index.ts'
import { begin, lobby, openQuestion, serve } from '../support/live.ts'
import type { Bot } from '../support/live.ts'

const app = await serve({ revealMs: 300 }), lines: string[] = [], t0 = performance.now()
const log = (who: string, what: string) => lines.push(`${new Date().toISOString()}  +${(performance.now() - t0).toFixed(0).padStart(5)} ms  ${who.padEnd(6)} ${what}`)
const examples: Record<string, ServerMessage> = {}
const watch = (b: Bot) => b.client.subscribe(m => {
  if (m.type !== 'snapshot') { if (m.type === 'ack') { log(b.name, `<- ack ${m.status}`); examples[`ack:${m.status}`] ??= m } return }
  const r = m.room
  log(b.name, `<- snapshot r${r.revision} ${r.phase}${r.question ? ` q${r.question.number}` : ''} locked=[${r.players.filter(p => p.locked).map(p => p.name)}] scores=${r.players.map(p => `${p.name}:${p.score}`).join(' ')}${r.reveal ? ` answer="${r.reveal.answer}"` : ''}${r.winnerIds.length ? ` winner=${r.players.filter(p => r.winnerIds.includes(p.id)).map(p => p.name)}` : ''}`)
  if (b.name === 'Ada') examples[r.question?.boss ? `boss:${r.phase}` : r.phase] ??= m
})
const rules = { ...duel, seriesId: 'attack-on-titan', categories: ['scenes', 'places', 'show'], count: 2, boss: true }
const bots = await lobby(app.url, ['Ada', 'Bo'], rules), [a, b] = bots as [Bot, Bot]
bots.forEach(watch); log('server', `room ${a.room.code}: Ada created it, Bo joined by code. NEUTRAL TEST FIXTURES, not anime artwork.`)
await begin(bots)
await openQuestion(bots)
const first = a.room.question!.instanceId
for (const q of ['jjk', 'attac']) { log('Ada', `types "${q}", presses Enter`); const r = await a.type(q); log('Ada', `-> sent ${r.picked!.id}: ${r.status}`) }
log('Bo', 'is still answering with the full clock'); await b.guess(true)
await openQuestion(bots, first)
await b.guess(true); await a.client.send({ type: 'pass', ...a.target })
await Promise.all(bots.map(x => x.until(r => r.phase === 'wager')))
log('Bo', 'stakes 5; Ada plays free'); await b.client.send({ type: 'wager', matchId: b.room.matchId!, amount: 5 }); await a.client.send({ type: 'wager', matchId: a.room.matchId!, amount: 0 })
await openQuestion(bots); await b.guess(true); await a.guess(false); await a.guess(true)
await Promise.all(bots.map(x => x.until(r => r.phase === 'results')))
await Promise.all(bots.map(x => x.client.send({ type: 'rematch', matchId: x.room.matchId! }))); await a.until(r => r.phase === 'preparing')
log('server', 'rematch started (this demo pool is too small to guarantee unseen images)')
await a.client.send({ type: 'guess', selectedId: 'naruto', matchId: 'x', instanceId: 'y' }).catch(e => { examples.error = { type: 'error', serverAt: a.client.serverNow(), requestId: e.requestId, code: e.code, message: e.message, retryable: e.retryable } })
mkdirSync('packages/client/fixtures', { recursive: true })
writeFileSync('docs/two-player-transcript.txt', lines.join('\n') + '\n')
writeFileSync('packages/client/fixtures/events.json', JSON.stringify({ note: 'Recorded from a real server using neutral test fixtures. For UI development only.', examples }, null, 2) + '\n')
await app.stop()
console.log(`${lines.length} lines; examples: ${Object.keys(examples).join(', ')}`)
