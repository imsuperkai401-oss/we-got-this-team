import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { HistoryEntry, Inventory, LiveMatch, MatchEvent, MatchReview, Progress, Rewards, SaveReply } from '../packages/contracts/index.ts'
import { duel } from '../packages/contracts/index.ts'
import { createMatchEvents, matchStats } from '../packages/client/events.ts'
import { cosmetics, emptyProfile, feats, levelOf, tasks, xpFor } from '../packages/rules/progression.ts'
import type { Profile } from '../packages/rules/progression.ts'
import { applyMatch, equip, tasksFor } from '../apps/server/src/progress.ts'
import type { Answer } from '../apps/server/src/progress.ts'
import { createSaves, saveKeyFrom } from '../apps/server/src/save.ts'
import { Store } from '../apps/server/src/store.ts'
import { Bot, serve } from './support/live.ts'
import { World } from './support/world.ts'

const noon = Date.parse('2026-12-24T12:00:00Z'), right = (at = 1000) => ({ do: 'right' as const, at })
const answer = (o: Partial<Answer> = {}): Answer => ({ result: 'correct', tier: 'medium', category: 'scenes', target: 'anime', stage: 0, elapsed: 3000, genres: ['action'], known: false, again: false, ...o })
let n = 0
const review = (o: { winners?: string[]; rival?: string; name?: string; contest?: boolean; quit?: string; questions?: number; at?: number; mode?: MatchReview['rules']['mode'] } = {}): MatchReview => ({
  matchId: `m${++n}`, rules: { ...duel, mode: o.mode ?? 'rush' }, finishedAt: o.at ?? noon, contest: o.contest ?? true, winnerIds: o.winners ?? ['a'], awards: { biggestComeback: null, earliestUnaided: null },
  players: [{ id: 'a', name: 'A', score: 500, correct: 0, unaided: 0, forfeited: o.quit === 'a' }, { id: o.rival ?? 'b', name: o.name ?? 'B', score: 300, correct: 0, unaided: 0, forfeited: false }],
  questions: Array.from({ length: o.questions ?? 8 }, () => ({}) as MatchReview['questions'][number])
})
const play = (p: Profile, r = review(), a = Array.from({ length: 8 }, () => answer())) => applyMatch(p, r, 'a', a, 1, 1)
const paid = (r: Rewards, kind: string) => r.lines.find(l => l.kind === kind)?.xp ?? 0

test('levels rise steadily and never need more than 500 XP', () => {
  assert.deepEqual([levelOf(0), levelOf(99).level, levelOf(100), levelOf(225).level], [{ level: 1, xp: 0, into: 0, needed: 100 }, 1, { level: 2, xp: 100, into: 0, needed: 125 }, 3])
  let last = 0; for (let xp = 0; xp < 60_000; xp += 50) { const l = levelOf(xp); assert.ok(l.level >= last && l.into < l.needed && l.needed <= 500); last = l.level }
})
test('a normal win pays each part once, and the parts add up', () => {
  const { rewards: r, profile: p } = play(emptyProfile())
  assert.deepEqual([paid(r, 'answers'), paid(r, 'unaided'), paid(r, 'finished'), paid(r, 'win'), paid(r, 'first_today')], [48, 16, 15, 25, 30])
  assert.equal(r.xp, r.lines.reduce((n, l) => n + l.xp, 0)); assert.equal(p.xp, r.xp); assert.equal(r.after.xp - r.before.xp, r.xp)
  assert.deepEqual([p.wins, p.played, p.flawless, p.bestRun, p.fastest], [1, 1, 1, 8, 3000])
  assert.ok(r.achievements.some(a => a.id === 'first-win')); assert.ok(r.unlocked.some(c => c.id === 'badge-first-win'))
})
test('leaving, idling, losing on purpose and cancelled matches pay nothing extra', () => {
  assert.equal(play(emptyProfile(), review({ quit: 'a', winners: ['b'] })).rewards.xp, 0, 'left')
  const idle = play(emptyProfile(), review({ winners: ['b'] }), Array.from({ length: 8 }, () => answer({ result: 'timeout', elapsed: null, stage: null })))
  assert.deepEqual([idle.rewards.xp, idle.profile.today.matches, idle.profile.losses], [0, 0, 1], 'idle')
  const void_ = play(emptyProfile(), review({ contest: false, winners: [] }), [answer(), answer()])
  assert.deepEqual([void_.rewards.result, void_.profile.played, void_.profile.losses], ['void', 0, 0]); assert.equal(void_.rewards.xp, 16, 'answers already given still count after a technical failure')
  const early = play(emptyProfile(), review({ questions: 1 }), [answer()]).rewards
  assert.equal(paid(early, 'win') + paid(early, 'finished') + paid(early, 'first_today'), 0, 'a rival who quits at once is not a source of XP')
})
test('repeating pictures, rivals or matches pays less and less', () => {
  assert.equal(paid(play(emptyProfile(), review(), Array.from({ length: 8 }, () => answer({ again: true }))).rewards, 'answers'), 12)
  let p = emptyProfile(); const wins: number[] = [], finished: number[] = []
  for (let i = 0; i < 25; i++) { const r = play(p, review({ winners: i % 2 ? ['a'] : ['a'] })); p = r.profile; wins.push(paid(r.rewards, 'win')); finished.push(paid(r.rewards, 'finished')) }
  assert.deepEqual(wins, [...Array(xpFor.sameRival).fill(25), ...Array(20).fill(0)]); assert.deepEqual([finished[9], finished[10], finished[20]], [15, 8, 2])
  assert.equal(paid(play(p, review({ at: noon + 86_400_000 })).rewards, 'win'), 25, 'a new day starts fresh')
})
test('days in a row, missed days and bots', () => {
  let p = emptyProfile(); for (const d of [0, 1, 2, 4]) p = play(p, review({ at: noon + d * 86_400_000 })).profile
  assert.deepEqual(p.days, { last: '2026-12-28', streak: 1, best: 3 }); assert.ok(p.achievements['days-3'])
  const bot = play(emptyProfile(), review({ rival: 'bot:1', name: 'Hard bot' })); assert.equal(paid(bot.rewards, 'win'), 15); assert.deepEqual([bot.profile.wins, bot.profile.botWins, bot.profile.hardBotWins], [0, 1, 1])
})
test('three daily challenges, the same for everyone, each paid once', () => {
  const list = tasksFor('2026-12-24'); assert.equal(new Set(list.map(t => t.id)).size, 3); assert.deepEqual(list, tasksFor('2026-12-24'))
  assert.equal(new Set(Array.from({ length: 60 }, (_, i) => tasksFor(new Date(noon + i * 86_400_000).toISOString().slice(0, 10))).flat().map(t => t.id)).size, tasks.length, 'every challenge comes round')
  let p = emptyProfile(), bonus = 0, all = 0
  for (let i = 0; i < 12; i++) for (const mode of ['rush', 'daily'] as const) { const r = play(p, review({ mode }), Array.from({ length: 8 }, (_, i) => answer({ tier: 'hard', target: 'character', genres: [`g${i}`] }))); p = r.profile; bonus += r.rewards.lines.filter(l => l.kind === 'challenge').length; all += r.rewards.lines.filter(l => l.kind === 'all_challenges').length }
  assert.deepEqual([bonus, all], [3 - (list.some(t => t.id === 'score-700') ? 1 : 0), list.some(t => t.id === 'score-700') ? 0 : 1])
})
test('cosmetics: unique, earnable, and only owned items can be worn', () => {
  assert.equal(new Set(cosmetics.map(c => c.id)).size, cosmetics.length)
  for (const c of cosmetics) if (c.unlock.by === 'achievement') assert.ok(feats.some(f => f.id === (c.unlock as { achievement: string }).achievement), c.id)
  const p = emptyProfile()
  assert.equal(equip(p, { avatar: 'avatar-3', badge: null }), null); assert.equal(p.equipped.avatar, 'avatar-3')
  assert.match(equip(p, { frame: 'frame-eclipse' })!, /locked/); assert.match(equip(p, { frame: 'avatar-1' })!, /Unknown item/); assert.match(equip(p, { hat: 'x' })!, /Unknown slot/); assert.match(equip(p, { __proto__x: 1 })!, /Unknown slot/); assert.match(equip(p, { avatar: null })!, /Unknown item/)
  for (const n of [6, 7, 8, 9]) assert.equal(equip(p, { avatar: `avatar-${n}` }), null, 'the four newer portraits are free starters'); assert.match(equip(p, { avatar: 'avatar-10' })!, /Unknown item/)
  p.xp = 100_000; assert.equal(equip(p, { frame: 'frame-eclipse' }), null)
})
test('a saved match is recorded once, however often it is reported', () => {
  const store = new Store(':memory:'), w = new World(['a', 'b'], { count: 3 }, { store })
  for (const id of ['a', 'b']) (store as any).run('INSERT INTO players(id,name,avatar,created) VALUES(?,?,?,0)', id, id, 'a')
  w.start(); while (w.state.phase === 'preparing') { w.round({ a: right(), b: { do: 'pass', at: 1500 } }); w.next() }
  const id = w.state.matchId!, xp = store.profile('a').xp; assert.ok(xp > 0); assert.equal(store.profile('b').losses, 1); assert.equal(store.profile('b').xp, 0)
  store.finished(store.review(id, 'a')!, []); assert.equal(store.profile('a').xp, xp); assert.equal(store.history('a').length, 1); assert.equal(store.rewards('a', id)!.xp, xp); assert.equal(store.rewards('c', id), null)
  const stats = matchStats(store.review(id, 'a')!).find(s => s.playerId === 'a')!; assert.deepEqual([stats.correct, stats.accuracy, stats.averageMs, stats.bestStreak], [3, 1, 1000, 3])
  assert.equal(store.solveRates(2).length, 3)
})
test('an older database gains progression without losing anything', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aniq-')), file = join(dir, 'x.sqlite')
  let store = new Store(file); const { guest } = store.createGuest('Old', 'fox'); store.close()
  const raw = new DatabaseSync(file); raw.exec('DROP TABLE profiles; DROP TABLE history; DROP INDEX attempts_match; DROP INDEX attempts_question; PRAGMA user_version=1'); raw.close()
  store = new Store(file); assert.equal((store as any).one('SELECT name FROM players WHERE id=?', guest.id).name, 'Old'); assert.equal(store.profile(guest.id).xp, 0)
  store.close(); rmSync(dir, { recursive: true })
})
test('saves are signed, and nothing else is accepted', () => {
  const saves = createSaves('k'), s = saves.pack({ hi: 1 }); assert.deepEqual(saves.open(s), { hi: 1 })
  for (const bad of [null, '', 'x', '1.x.y', s.slice(0, -2) + 'AA', s.replace(/^1/, '2'), 'x'.repeat(2_000_000), createSaves('other').pack({ hi: 1 })]) assert.equal(saves.open(bad), null)
  assert.equal(saveKeyFrom(null, null), null); assert.notEqual(saveKeyFrom(null, 'moon-castle'), 'moon-castle'); assert.equal(saveKeyFrom(null, 'moon-castle'), saveKeyFrom(null, 'moon-castle'))
})
test('live: progress, rewards, events and look, then a full return on a wiped server', async () => {
  const config = { saveKey: 'secret' }; let app = await serve({}, config)
  const a = await new Bot(app.url, 'Ada').enter(), b = await new Bot(app.url, 'Bo').enter(), feed = createMatchEvents(), seen: MatchEvent[] = []
  a.client.subscribe(m => { if (m.type === 'snapshot') seen.push(...feed.feed(m.room)) })
  await a.client.send({ type: 'create', rules: { ...duel, count: 3 } }); await b.client.send({ type: 'join', code: a.room.code }); await a.until(r => r.players.length === 2)
  for (const p of [a, b]) await p.client.send({ type: 'ready', ready: true, revision: p.room.revision })
  await a.until(r => r.players.every(p => p.ready)); await a.client.send({ type: 'start', revision: a.room.revision })
  for (let i = 1; i <= 3; i++) {
    for (const p of [a, b]) { await p.until(r => r.phase === 'preparing' && r.question?.number === i); await p.prepare() }
    await a.until(r => r.phase === 'active'); await b.until(r => r.phase === 'active')
    const reply = await a.client.send({ type: 'guess', selectedId: a.oracle().acceptedIds[0]!, ...a.target }) as any
    await b.client.send({ type: 'pass', ...b.target }); await a.until(r => !!r.reveal && r.reveal.instanceId !== undefined && (r.reveal.outcomes[0]?.total ?? 0) > 0)
    assert.equal(reply.points.total, a.room.reveal!.outcomes.find(o => o.playerId === a.client.selfId)!.delta)
    if (i === 3) { const live = await b.client.get<LiveMatch>('/api/v1/match/live'), me = live.players.find(p => p.name === 'Ada')!; assert.deepEqual([me.streak, me.correct, live.leaderId, me.level, me.equipped.frame], [3, 3, me.id, 1, 'frame-0']) }
  }
  await a.until(r => r.phase === 'results'); const id = a.room.matchId!, types = seen.map(e => e.type)
  assert.deepEqual([types.filter(t => t === 'question').length, types.filter(t => t === 'question_ready').length, types.filter(t => t === 'match_start').length, types.at(-1), feed.streak(a.client.selfId!)], [3, 3, 1, 'match_end', 3])
  assert.equal(seen.filter(e => e.type === 'leader').length, 1); assert.deepEqual(seen.filter(e => e.type === 'streak').map(e => (e as any).count), [2, 3])
  const rewards = await a.client.get<Rewards>(`/api/v1/matches/${id}/rewards`); assert.ok(rewards.xp > 0); assert.equal(rewards.result, 'win')
  const worn = await a.client.post<Inventory>('/api/v1/me/equipped', { avatar: 'avatar-4', badge: 'badge-first-win' }, 'PUT'); assert.equal(worn.equipped.badge, 'badge-first-win')
  await assert.rejects(a.client.post('/api/v1/me/equipped', { frame: 'frame-crown' }, 'PUT'), /locked/)
  const was = await a.client.get<Progress>('/api/v1/me/progress'), { save } = await a.client.get<SaveReply>('/api/v1/me/save'), cards = await a.client.get('/api/v1/me/collection')
  await app.stop(); app = await serve({}, config)
  try {
    const c = new Bot(app.url, 'Ada'); await c.client.guest('Ada', 'fox', save!)
    const now = await c.client.get<Progress>('/api/v1/me/progress'); assert.deepEqual(now, was); assert.ok(now.level.xp > 0)
    assert.deepEqual(await c.client.get('/api/v1/me/collection'), cards); assert.equal((await c.client.get<{ matches: HistoryEntry[] }>('/api/v1/me/history?limit=5')).matches[0]!.matchId, id)
    await assert.rejects(c.client.get('/api/v1/me/history?limit=0'), /1 to 100/)
    const thief = new Bot(app.url, 'Eve'); await thief.client.guest('Eve', 'fox', save!.slice(0, -3) + 'abc'); assert.equal((await thief.client.get<Progress>('/api/v1/me/progress')).level.xp, 0)
    const twice = new Bot(app.url, 'Ada'); assert.equal((await twice.client.guest('Ada', 'fox', save!)).playerId, was.playerId, 'a second device with the save is the same player')
  } finally { await app.stop() }
})
test('difficulty suggestions only move clear cases', async () => {
  const { suggest } = await import('../content/tools/difficulty.ts')
  assert.deepEqual([suggest('hard', .9), suggest('easy', .2), suggest('easy', .65), suggest('easy', .5), suggest('hard', .45), suggest('hard', .6), suggest('medium', .5)], ['easy', 'hard', 'easy', 'medium', 'hard', 'medium', 'medium'])
})
