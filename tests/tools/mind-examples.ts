// Real snapshots from a played match on the test pictures, for docs/mind-examples.json. node tests/tools/mind-examples.ts
import { writeFileSync } from 'node:fs'
import type { Room } from '../../packages/contracts/index.ts'
import { mindStats } from '../../apps/server/src/mind-stats.ts'
import { MindWorld } from '../support/mind.ts'

const w = new MindWorld(8), out: Record<string, unknown> = {}, part = (r: Room) => ({ phase: r.phase, startAt: r.startAt, endAt: r.endAt, question: r.question, mind: r.mind, ...(r.reveal ? { reveal: r.reveal } : {}) })
const keep = (name: string, id = 'a') => { out[name] = structuredClone(part(w.seen(id))) }
w.start(); keep('1 preparing: every picture sealed'); w.open(); keep('2 active: the opening has its key')
w.clock.advance(2_000); w.buy('a', 2, true); w.clock.advance(400); keep('3 private clue, as the buyer sees it'); keep('4 the same moment, as the rival sees it', 'b')
w.buy('b', 1); w.clock.advance(50); keep('5 public purchase, opening for both', 'b'); w.clock.advance(400); keep('6 public purchase, open', 'a')
w.solve('a'); w.clock.advance(50); keep('7 locked in: your reward is fixed'); keep('8 the rival has it, the title stays hidden', 'b')
w.clock.advance(6_000); w.solve('b'); w.clock.advance(300); keep('9 reveal')
const match = w.state.matchId!
for (let guard = 0; guard < 12 && w.state.phase !== 'results'; guard++) { w.next(); if ((w.state.phase as string) === 'results') break; w.open(); if (w.seen('a').mind?.kind === 'black_case') keep('10 the Black Case'); w.solve('a'); w.send('b', { type: 'pass', ...w.target }); w.clock.advance(300) }
out['11 GET /api/v1/me/mind-games'] = mindStats('a', w.store.profile('a'))
out['12 one question of GET /api/v1/matches/<id>/review'] = w.store.review(match, 'a')?.questions[0]
writeFileSync('docs/mind-examples.json', JSON.stringify(out, null, 1) + '\n'); console.log(Object.keys(out).join('\n'))
