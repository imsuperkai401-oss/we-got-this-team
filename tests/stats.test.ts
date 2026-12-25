import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Stats } from '../apps/server/src/stats.ts'
import { Store } from '../apps/server/src/store.ts'
import { migrations, rollbacks } from '../apps/server/src/schema.ts'
import { weekOf, weeklyFor } from '../apps/server/src/progress.ts'
import { xpFor } from '../packages/rules/progression.ts'
import { fresh, record } from './support/record.ts'

const world = () => { const store = new Store(':memory:'), make = (n: string) => store.createGuest(n, 'fox').guest.id; return { store, stats: new Stats(store), a: make('Ada'), b: make('Bo'), make } }
const bot = 'bot:1', now = Date.parse('2026-12-23T12:00:00Z'), day = 86_400_000
const ok = (n: number, ms = 3000) => Array<number | null>(n).fill(ms), bad = (n: number) => Array<number | null>(n).fill(null)

test('people and bots are counted apart, by difficulty, genre and mode', () => {
  const { store, stats, a, b } = world()
  record(store, [{ id: a, name: 'Ada', times: [2000, 4000, null, 6000] }, { id: b, name: 'Bo', times: bad(4) }], [...fresh(2, { tier: 'easy', genres: ['action', 'comedy'] }), ...fresh(2, { tier: 'hard', genres: ['romance'] })], { at: now - 3 * day })
  record(store, [{ id: a, name: 'Ada', times: bad(2) }, { id: b, name: 'Bo', times: ok(2) }], fresh(2), { at: now - 2 * day, mode: 'memory' })
  record(store, [{ id: a, name: 'Ada', times: ok(3, 1000) }, { id: bot, name: 'Hard bot', times: bad(3) }], fresh(3), { at: now - day })
  record(store, [{ id: a, name: 'Ada', times: ok(1, 900) }, { id: b, name: 'Bo', times: bad(1) }], fresh(1), { at: now, contest: false })
  const h = stats.view(a, 'human', 'day', now), o = stats.view(a, 'bot', 'week', now), all = stats.view(a, 'all', 'week', now)
  assert.deepEqual([h.matches.matches, h.matches.wins, h.matches.losses, h.matches.winRate], [2, 1, 1, 0.5], 'a match called off is not a match')
  assert.deepEqual([o.matches.matches, o.matches.wins, all.matches.matches], [1, 1, 3])
  assert.deepEqual([h.answers.answered, h.answers.correct, h.answers.bestStreak], [7, 4, 2]); assert.equal(h.answers.averageMs, Math.round((2000 + 4000 + 6000 + 900) / 4)); assert.equal(h.answers.fastestMs, 900); assert.equal(o.answers.fastestMs, 1000)
  assert.deepEqual([h.difficulty.easy.correct, h.difficulty.hard.answered, h.difficulty.hard.accuracy], [2, 2, 0.5])
  assert.deepEqual([h.genres.comedy!.answered, h.genres.romance!.correct], [2, 1]); assert.deepEqual([h.modes.rush!.wins, h.modes.memory!.losses], [1, 1])
  assert.equal(h.trend.points.length, 14); assert.deepEqual(h.trend.points.slice(-4).map(p => p.matches), [1, 1, 0, 0]); assert.equal(o.trend.points.length, 12); assert.equal(new Date(o.trend.points.at(-1)!.from).getUTCDay(), 1)
  assert.ok(h.answers.speedPoints > 0); assert.equal(h.records.find(r => r.kind === 'fastest')!.value, 2000); assert.equal(o.records.find(r => r.kind === 'answer_streak')!.value, 3)
})
test('history pages never skip or repeat, even with equal times and new matches arriving', () => {
  const { store, stats, a, b } = world(), ids: string[] = []
  const play = (at: number, vs = b) => record(store, [{ id: a, name: 'Ada', times: ok(1) }, { id: vs, name: 'X', times: bad(1) }], fresh(1), { at })
  for (let i = 0; i < 12; i++) ids.push(play(now - Math.floor(i / 4) * 1000))
  const seen: string[] = []; let cursor: string | null = null, page = 0
  do { const p: ReturnType<Stats['matches']> = stats.matches(a, { limit: 5, cursor }); seen.push(...p!.matches.map(m => m.matchId)); cursor = p!.next; if (!page++) play(now + 5000) } while (cursor)
  assert.equal(seen.length, 12); assert.deepEqual([...seen].sort(), [...ids].sort())
  play(now, bot); assert.equal(stats.matches(a, { limit: 50, vs: 'bot' })!.matches.length, 1); assert.equal(stats.matches(a, { limit: 50, rival: b })!.matches.length, 13); assert.equal(stats.matches(a, { limit: 5, cursor: 'x' }), null)
  const d = stats.breakdown(a, ids[0]!, null, store.rewards(a, ids[0]!))!; assert.equal(d.match.correct, 1); assert.equal(d.iq!.counted, 1); assert.ok(d.rewards); assert.equal(d.match.detail, true); assert.equal(stats.breakdown(b, 'nope', null, null), null)
})
test('totals outlive the 200 detailed matches', () => {
  const { store, stats, a, b } = world(); let forgotten = 0; store.onForgotten = () => { forgotten++ }
  for (let i = 0; i < 205; i++) record(store, [{ id: a, name: 'Ada', times: ok(1) }, { id: b, name: 'Bo', times: bad(1) }], fresh(1), { at: now + i })
  assert.equal(stats.view(a, 'human', 'week', now).matches.matches, 205); assert.equal(forgotten, 5); assert.equal(store.one('SELECT COUNT(*) n FROM matches')!.n, 200)
  assert.equal(stats.rivalry(a, b)!.encounters, 205); assert.equal(stats.matches(a, { limit: 100, cursor: `${now + 5}.zzz` })!.matches.at(-1)!.detail, false)
})
test('a rivalry reads the same from both sides', () => {
  const { store, stats, a, b, make } = world(), c = make('Cy')
  const meet = (x: (number | null)[], y: (number | null)[], at: number, o = {}) => record(store, [{ id: a, name: 'Ada', times: x }, { id: b, name: 'Bo', times: y, ...o }], fresh(x.length, { genres: ['action'] }), { at })
  const big = meet(ok(6), bad(6), now), draw = meet(ok(2), ok(2), now + 1), close = meet([3000, 5000], [2000, 4000], now + 2); meet(bad(2), ok(2), now + 3)
  record(store, [{ id: a, name: 'Ada', times: ok(1) }, { id: b, name: 'Bo', times: bad(1) }, { id: c, name: 'Cy', times: bad(1) }], fresh(1), { at: now + 4, rules: { capacity: 3 } })
  record(store, [{ id: a, name: 'Ada', times: ok(1) }, { id: b, name: 'Bo', times: bad(1) }], fresh(1), { at: now + 5, contest: false })
  const mine = stats.rivalry(a, b)!, theirs = stats.rivalry(b, a)!; assert.ok(draw)
  assert.deepEqual([mine.encounters, mine.wins, mine.losses, mine.draws], [4, 1, 2, 1], 'three players or no contest make no rivalry'); assert.deepEqual([theirs.wins, theirs.losses], [2, 1])
  assert.deepEqual([mine.score.mine, mine.score.combined], [theirs.score.theirs, theirs.score.combined]); assert.deepEqual([mine.streak, theirs.streak], [{ holder: 'rival', count: 2 }, { holder: 'me', count: 2 }])
  assert.deepEqual([mine.biggestWin!.matchId, mine.biggestWin!.holder, theirs.biggestWin!.holder], [big, 'me', 'rival']); assert.equal(mine.closest!.matchId, close); assert.deepEqual(mine.longestStreak, { mine: 1, theirs: 2 })
  assert.equal(mine.genres.mine[0]!.genre, 'action'); assert.equal(mine.recent.length, 4); assert.deepEqual(stats.rivals(a, { limit: 5 })!.rows.map(r => r.rival), [b])
  // Leaving early while ahead is still a loss, but its score is not a margin.
  meet(bad(3), ok(3), now + 6, { left: true }); assert.equal(stats.rivalry(a, b)!.wins, 2); assert.equal(stats.rivalry(a, b)!.biggestWin!.matchId, big)
})
test('weekly challenges: three a week, paid once, finished across days', () => {
  const week = weekOf(now), list = weeklyFor(week); assert.equal(week, '2026-12-21'); assert.equal(list.length, 3); assert.deepEqual(weeklyFor(week).map(t => t.id), list.map(t => t.id))
  assert.ok(Array.from({ length: 30 }, (_, i) => weeklyFor(weekOf(now + i * 7 * day)).map(t => t.id).join()).some(x => x !== list.map(t => t.id).join()))
  const { store, a } = world(); let paid = 0
  for (let i = 0; i < 14; i++) { const id = record(store, [{ id: a, name: 'Ada', times: ok(10) }, { id: bot, name: 'Easy bot', times: bad(10) }], fresh(10, { tier: 'hard' }), { at: Date.parse(week) + i * day / 3 }); paid += store.rewards(a, id)!.lines.filter(l => l.kind === 'weekly').length }
  const done = store.profile(a).weeklies; assert.equal(paid, done); assert.ok(done >= 2 && done <= 3); assert.ok(store.profile(a).xp > done * xpFor.weekly)
  record(store, [{ id: a, name: 'Ada', times: ok(3) }, { id: bot, name: 'Easy bot', times: bad(3) }], fresh(3), { at: Date.parse(week) + 7 * day }); assert.equal(store.profile(a).week.id, '2026-12-28')
})
test('version 3 data gains rivalries and statistics, keeps a copy, and can go back', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aniq-')), file = join(dir, 'x.sqlite'); let store = new Store(file)
  const a = store.createGuest('Ada', 'fox').guest.id, b = store.createGuest('Bo', 'fox').guest.id
  for (let i = 0; i < 3; i++) record(store, [{ id: a, name: 'Ada', times: ok(2) }, { id: b, name: 'Bo', times: bad(2) }], fresh(2), { at: now + i })
  store.close()
  const raw = new DatabaseSync(file), columns = () => (raw.prepare('PRAGMA table_info(attempts)').all() as { name: string }[]).length, before = columns()
  raw.exec(`BEGIN; ${rollbacks[4]}; PRAGMA user_version=3; COMMIT`); assert.equal(columns(), before - 6); assert.equal(raw.prepare('SELECT COUNT(*) n FROM attempts').get()!.n, 12); assert.equal(raw.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name IN ('accounts','friends','facts','outbox')").get()!.n, 0); raw.close()
  store = new Store(file); const s = new Stats(store)
  assert.equal(s.rivalry(a, b)!.wins, 3); assert.equal(s.view(a, 'human', 'week', now).matches.wins, 3); assert.equal(s.view(a, 'human', 'week', now).answers.correct, 6); assert.ok(s.iqView(a).value! > 100, 'earlier answers count towards Anime IQ')
  assert.ok(existsSync(`${file}.v3.bak`)); assert.equal(store.one('PRAGMA user_version')!.user_version, migrations.length); store.close(); rmSync(dir, { recursive: true })
})
