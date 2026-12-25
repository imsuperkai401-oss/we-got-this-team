// SQLite persistence: guests, progression, history and finished matches. Live rooms are never stored.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { SQLInputValue } from 'node:sqlite'
import type { Collection, HistoryEntry, MatchReview, Presentation, Rank, Report, Rewards, Rules, Tier } from '../../../packages/contracts/index.ts'
import { emptyProfile } from '../../../packages/rules/progression.ts'
import type { Profile } from '../../../packages/rules/progression.ts'
import { isBot } from './bot.ts'
import type { Play } from './calibrate.ts'
import type { Bundle } from './content.ts'
import { footprint } from './deck.ts'
import { applyMatch } from './progress.ts'
import type { Answer } from './progress.ts'
import type { Guest, Settled } from './room.ts'

const migrations = [`
  CREATE TABLE players(id TEXT PRIMARY KEY, name TEXT NOT NULL, avatar TEXT NOT NULL, tower INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL) STRICT;
  CREATE TABLE sessions(token TEXT PRIMARY KEY, player TEXT NOT NULL REFERENCES players(id), created INTEGER NOT NULL) STRICT;
  CREATE TABLE links(code TEXT PRIMARY KEY, player TEXT NOT NULL REFERENCES players(id), expires INTEGER NOT NULL) STRICT;
  CREATE TABLE matches(id TEXT PRIMARY KEY, finished INTEGER NOT NULL, contest INTEGER NOT NULL, review TEXT NOT NULL) STRICT;
  CREATE TABLE match_players(match TEXT NOT NULL, player TEXT NOT NULL, finished INTEGER NOT NULL, frames TEXT NOT NULL, PRIMARY KEY(match, player)) STRICT;
  CREATE INDEX match_players_recent ON match_players(player, finished DESC);
  CREATE TABLE attempts(
    seq INTEGER PRIMARY KEY, player TEXT NOT NULL, instance TEXT NOT NULL, match TEXT NOT NULL, question TEXT NOT NULL,
    target TEXT NOT NULL, subject TEXT NOT NULL, anime TEXT NOT NULL, category TEXT NOT NULL, format TEXT NOT NULL, tier TEXT NOT NULL,
    result TEXT NOT NULL, elapsed INTEGER, stage INTEGER, frames TEXT NOT NULL, known INTEGER NOT NULL, at INTEGER NOT NULL,
    UNIQUE(player, instance)) STRICT;
  CREATE TABLE misses(player TEXT NOT NULL, target TEXT NOT NULL, subject TEXT NOT NULL, match TEXT NOT NULL, frames TEXT NOT NULL,
    solves INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY(player, target, subject)) STRICT;
  CREATE TABLE exclusions(player TEXT NOT NULL, item TEXT NOT NULL, PRIMARY KEY(player, item)) STRICT;
  CREATE TABLE presets(player TEXT NOT NULL, name TEXT NOT NULL, rules TEXT NOT NULL, PRIMARY KEY(player, name)) STRICT;
  CREATE TABLE daily(player TEXT NOT NULL, date TEXT NOT NULL, version TEXT NOT NULL, match TEXT NOT NULL, PRIMARY KEY(player, date, version)) STRICT;
  CREATE TABLE reports(id INTEGER PRIMARY KEY, player TEXT NOT NULL, question TEXT NOT NULL, reason TEXT NOT NULL, note TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
  CREATE TABLE presentations(id INTEGER PRIMARY KEY, player TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
`, `
  CREATE TABLE profiles(player TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;
  CREATE TABLE history(player TEXT NOT NULL, match TEXT NOT NULL, finished INTEGER NOT NULL, entry TEXT NOT NULL, rewards TEXT, PRIMARY KEY(player, match)) STRICT;
  CREATE INDEX history_recent ON history(player, finished DESC);
  CREATE INDEX attempts_match ON attempts(player, match);
  CREATE INDEX attempts_question ON attempts(question, result);
`, `
  ALTER TABLE attempts ADD COLUMN wrongs INTEGER;
  ALTER TABLE attempts ADD COLUMN mode TEXT;
  ALTER TABLE attempts ADD COLUMN duration INTEGER;
  ALTER TABLE attempts ADD COLUMN reliable INTEGER NOT NULL DEFAULT 1;
`]
/** How much of a player travels in a save. Totals always travel in full. */
const savedAttempts = 3_000, savedMatches = 50, keptMatches = 200
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
type Row = Record<string, any>
type Attempt = { category: string; format: string; tier: string; target: string; stage: number | null; elapsed: number | null; frames: string[]; at: number }

export class Store {
  private readonly db: DatabaseSync
  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=2000')
    const at = (this.db.prepare('PRAGMA user_version').get() as Row).user_version as number
    if (at > migrations.length) throw new Error('This database was created by a newer version of AniQ')
    for (let v = at; v < migrations.length; v++) this.transaction(() => this.db.exec(`${migrations[v]}; PRAGMA user_version=${v + 1}`))
  }
  close() { this.db.close() }
  private transaction(run: () => void) {
    this.db.exec('BEGIN IMMEDIATE')
    try { run(); this.db.exec('COMMIT') } catch (e) { this.db.exec('ROLLBACK'); throw e }
  }
  private run(sql: string, ...v: SQLInputValue[]) { return this.db.prepare(sql).run(...v) }
  private all(sql: string, ...v: SQLInputValue[]) { return this.db.prepare(sql).all(...v) as Row[] }
  private one(sql: string, ...v: SQLInputValue[]) { return this.db.prepare(sql).get(...v) as Row | undefined }

  // ---- guests ----
  createGuest(name: string, avatarId: string): { guest: Guest; token: string } {
    const id = randomUUID()
    this.run('INSERT INTO players(id, name, avatar, created) VALUES(?,?,?,?)', id, name, avatarId, Date.now())
    return { guest: { id, name, avatarId }, token: this.session(id) }
  }
  session(player: string) {
    const token = randomBytes(32).toString('base64url')
    this.run('INSERT INTO sessions VALUES(?,?,?)', hash(token), player, Date.now())
    return token
  }
  guestByToken(token: string): Guest | null {
    const r = this.one('SELECT p.id, p.name, p.avatar FROM sessions s JOIN players p ON p.id=s.player WHERE s.token=?', hash(token))
    return r ? { id: r.id, name: r.name, avatarId: r.avatar } : null
  }
  rename(id: string, name: string, avatarId: string) { this.run('UPDATE players SET name=?, avatar=? WHERE id=?', name, avatarId, id) }
  /** One-time code that signs a second device into the same guest. */
  createLink(player: string) {
    const code = randomBytes(8).toString('hex').toUpperCase(), expires = Date.now() + 600_000
    this.run('DELETE FROM links WHERE player=? OR expires<?', player, Date.now())
    this.run('INSERT INTO links VALUES(?,?,?)', hash(code), player, expires)
    return { code, expires }
  }
  redeemLink(code: string): string | null {
    const r = this.one('DELETE FROM links WHERE code=? AND expires>=? RETURNING player', hash(code.trim().toUpperCase()), Date.now())
    return r ? this.session(r.player) : null
  }

  // ---- preferences ----
  excluded(player: string) { return this.all('SELECT item FROM exclusions WHERE player=? ORDER BY item', player).map(r => r.item as string) }
  setExcluded(player: string, items: string[]) {
    this.transaction(() => {
      this.run('DELETE FROM exclusions WHERE player=?', player)
      for (const i of new Set(items)) this.run('INSERT INTO exclusions VALUES(?,?)', player, i)
    })
  }
  presets(player: string) { return this.all('SELECT name, rules FROM presets WHERE player=? ORDER BY name', player).map(r => ({ name: r.name as string, rules: JSON.parse(r.rules) as Rules })) }
  savePreset(player: string, name: string, rules: Rules) { this.run('INSERT INTO presets VALUES(?,?,?) ON CONFLICT DO UPDATE SET rules=excluded.rules', player, name, JSON.stringify(rules)) }
  deletePreset(player: string, name: string) { this.run('DELETE FROM presets WHERE player=? AND name=?', player, name) }

  // ---- settlement ----
  /** Records one settled question. Idempotent per player and question instance. */
  settled(s: Settled) {
    const q = s.question, at = Date.now(), frames = JSON.stringify(s.frames)
    // A series filter tells the player the title, so title solves there are practice only.
    const known = s.rules.seriesId && q.target === 'anime' ? 1 : 0
    const format = s.asked.stages.some(x => x.effect === 'flash') ? 'memory' : s.asked.stages.length > 1 && s.asked.stages[0]!.effect === 'still' ? q.category === 'dna' ? 'dna' : 'ladder' : q.category === 'connect' ? 'connect' : s.asked.stages[0]!.effect
    this.transaction(() => {
      for (const o of s.reveal.outcomes) {
        if (o.result === 'skip' || o.result === 'forfeit' || isBot(o.playerId)) continue
        const { changes } = this.run(`INSERT OR IGNORE INTO attempts(player, instance, match, question, target, subject, anime, category, format, tier, result, elapsed, stage, frames, known, at, wrongs, mode, duration, reliable)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, o.playerId, s.instanceId, s.matchId, q.id, q.target, q.subjectId, q.animeId, q.category, format, q.tier, o.result, o.elapsedMs, o.stage, frames, known, at, s.wrongs.get(o.playerId) ?? 0, s.rules.mode, s.asked.durationMs ?? null, s.unreliable.has(o.playerId) ? 0 : 1)
        if (!changes) continue
        const old = this.one('SELECT frames, solves FROM misses WHERE player=? AND target=? AND subject=?', o.playerId, q.target, q.subjectId)
        const before = old ? JSON.parse(old.frames) as string[] : [], merged = JSON.stringify([...new Set([...before, ...s.frames])])
        if (o.result !== 'correct') {
          this.run(`INSERT INTO misses(player, target, subject, match, frames, solves, at) VALUES(?,?,?,?,?,0,?)
            ON CONFLICT DO UPDATE SET match=excluded.match, frames=excluded.frames, solves=0, at=excluded.at`, o.playerId, q.target, q.subjectId, s.matchId, merged, at)
        } else if (old && !s.frames.some(f => before.includes(f))) {
          if (old.solves >= 1) this.run('DELETE FROM misses WHERE player=? AND target=? AND subject=?', o.playerId, q.target, q.subjectId)
          else this.run('UPDATE misses SET solves=1, match=?, frames=?, at=? WHERE player=? AND target=? AND subject=?', s.matchId, merged, at, o.playerId, q.target, q.subjectId)
        }
        if (s.rules.mode === 'tower' && s.kind === 'regular' && s.asked.boss && o.result === 'correct') {
          this.run('UPDATE players SET tower=MAX(tower, ?) WHERE id=?', s.asked.number + 1, o.playerId)
        }
      }
    })
  }
  /** Records a finished match once, with everything it earned. */
  finished(review: MatchReview, frames: string[], genresOf: (animeId: string) => string[] = () => []) {
    this.transaction(() => {
      if (!this.run('INSERT OR IGNORE INTO matches VALUES(?,?,?,?)', review.matchId, Math.round(review.finishedAt), review.contest ? 1 : 0, JSON.stringify(review)).changes) return
      for (const p of review.players) {
        if (isBot(p.id)) continue
        this.run('INSERT INTO match_players VALUES(?,?,?,?)', review.matchId, p.id, Math.round(review.finishedAt), JSON.stringify(frames))
        if (review.daily && review.contest) this.run('INSERT OR IGNORE INTO daily VALUES(?,?,?,?)', p.id, review.daily.date, review.daily.version, review.matchId)
        const daily = review.daily && { ...review.daily, firstAttempt: this.dailyFirst(p.id, review) }
        const { profile, rewards, entry } = applyMatch(this.profile(p.id), daily ? { ...review, daily } : review, p.id, this.answers(p.id, review.matchId, genresOf), this.showsSolved(p.id), this.towerCheckpoint(p.id))
        this.saveProfile(p.id, profile)
        this.run('INSERT INTO history VALUES(?,?,?,?,?)', p.id, review.matchId, entry.finishedAt, JSON.stringify(entry), JSON.stringify(rewards))
        this.run('DELETE FROM history WHERE player=? AND match IN (SELECT match FROM history WHERE player=? ORDER BY finished DESC, rowid DESC LIMIT -1 OFFSET ?)', p.id, p.id, keptMatches)
      }
    })
  }
  private dailyFirst(player: string, review: MatchReview) {
    return this.one('SELECT match FROM daily WHERE player=? AND date=? AND version=?', player, review.daily!.date, review.daily!.version)?.match === review.matchId
  }
  private answers(player: string, match: string, genresOf: (animeId: string) => string[]): Answer[] {
    return this.all(`SELECT a.*, EXISTS(SELECT 1 FROM attempts b WHERE b.question=a.question AND b.result='correct' AND b.player=a.player AND b.seq<a.seq) again
      FROM attempts a WHERE player=? AND match=? ORDER BY seq`, player, match)
      .map(r => ({ result: r.result, tier: r.tier as Tier, category: r.category, target: r.target, stage: r.stage, elapsed: r.elapsed, genres: genresOf(r.anime), known: !!r.known, again: !!r.again }))
  }
  private showsSolved(player: string): number { return this.one("SELECT COUNT(DISTINCT anime) n FROM attempts WHERE player=? AND result='correct' AND known=0", player)!.n }

  // ---- progression ----
  /** Missing counters read as their starting value, so adding one never needs a migration. */
  profile(player: string): Profile {
    const r = this.one('SELECT data FROM profiles WHERE player=?', player)
    return r ? { ...emptyProfile(), ...JSON.parse(r.data) } : emptyProfile()
  }
  saveProfile(player: string, p: Profile) { this.run('INSERT INTO profiles VALUES(?,?) ON CONFLICT DO UPDATE SET data=excluded.data', player, JSON.stringify(p)) }
  history(player: string, limit = 20, before = Number.MAX_SAFE_INTEGER): HistoryEntry[] {
    return this.all('SELECT entry FROM history WHERE player=? AND finished<? ORDER BY finished DESC, rowid DESC LIMIT ?', player, before, limit).map(r => JSON.parse(r.entry) as HistoryEntry)
  }
  rewards(player: string, match: string): Rewards | null {
    const r = this.one('SELECT rewards FROM history WHERE player=? AND match=?', player, match)
    return r?.rewards ? JSON.parse(r.rewards) as Rewards : null
  }
  /** How often people solve each picture, for difficulty tuning. */
  solveRates(least = 1) {
    return this.all("SELECT question, tier, COUNT(*) n, COUNT(DISTINCT player) players, AVG(result='correct') rate, AVG(CASE WHEN result='correct' THEN elapsed END) ms FROM attempts WHERE known=0 GROUP BY question HAVING n>=? ORDER BY question", least)
      .map(r => ({ question: r.question as string, tier: r.tier as Tier, answers: r.n as number, players: r.players as number, rate: r.rate as number, averageMs: r.ms as number | null }))
  }

  /** Every recorded answer without names, oldest first, for calibration. Bots are never recorded. */
  plays(): Play[] {
    const seen = new Set<string>(), alias = new Map<string, string>()
    return this.all('SELECT question, anime, format, mode, player, match, result, elapsed, duration, stage, wrongs, known, reliable, frames FROM attempts ORDER BY at, seq').map(r => {
      const marks = [`q:${r.question}`, ...JSON.parse(r.frames) as string[]].map(f => `${r.player}/${f}`), seenBefore = marks.some(m => seen.has(m))
      for (const m of marks) seen.add(m)
      if (!alias.has(r.player)) alias.set(r.player, String(alias.size + 1))
      return { question: r.question, anime: r.anime, format: r.format, mode: r.mode, player: alias.get(r.player)!, match: r.match, correct: r.result === 'correct', result: r.result,
        elapsed: r.elapsed, duration: r.duration, stage: r.stage, wrongs: r.wrongs, known: !!r.known, seenBefore, reliable: !!r.reliable }
    })
  }
  /** Player reports per question. */
  reported() { return this.all('SELECT question, reason, COUNT(*) n FROM reports GROUP BY question, reason ORDER BY n DESC').map(r => ({ question: r.question as string, reason: r.reason as string, count: r.n as number })) }

  // ---- saves ----
  exportPlayer(player: string) {
    const attempts = this.all(`SELECT question, target, subject, anime, category, format, tier, result, elapsed, stage, frames, known, at, wrongs, mode, duration, reliable FROM
      (SELECT * FROM attempts WHERE player=? ORDER BY seq DESC LIMIT ?) ORDER BY seq`, player, savedAttempts).map(r => Object.values(r))
    return {
      player: this.one('SELECT id, name, avatar, tower, created FROM players WHERE id=?', player), profile: this.profile(player), attempts,
      history: this.history(player, savedMatches), misses: this.all('SELECT target, subject, frames, solves, at FROM misses WHERE player=?', player).map(r => Object.values(r)),
      daily: this.all('SELECT date, version, match FROM daily WHERE player=? ORDER BY date DESC LIMIT 30', player).map(r => Object.values(r)), excluded: this.excluded(player), presets: this.presets(player)
    }
  }
  /** Signs a returning player in, recreating them first when this server has never met them. */
  importPlayer(s: ReturnType<Store['exportPlayer']>): { guest: Guest; token: string } {
    const { id, name, avatar, tower, created } = s.player as Row
    if (!this.one('SELECT id FROM players WHERE id=?', id)) this.transaction(() => {
      this.run('INSERT INTO players(id, name, avatar, tower, created) VALUES(?,?,?,?,?)', id, name, avatar, tower, created)
      this.saveProfile(id, s.profile)
      const old = `saved:${id}`
      s.attempts.forEach((a, i) => this.run(`INSERT INTO attempts(question, target, subject, anime, category, format, tier, result, elapsed, stage, frames, known, at, wrongs, mode, duration, reliable, player, instance, match)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, ...[...a, ...[null, null, null, 1].slice(a.length - 13)] as SQLInputValue[], id, `${old}:${i}`, old))
      // Two placeholder matches keep the rule that Revenge waits for one match after a miss.
      for (const m of [old, `${old}:later`]) this.run("INSERT INTO match_players VALUES(?,?,0,'[]')", m, id)
      for (const [target, subject, frames, solves, at] of s.misses as SQLInputValue[][]) this.run('INSERT INTO misses(player, target, subject, match, frames, solves, at) VALUES(?,?,?,?,?,?,?)', id, target!, subject!, old, frames!, solves!, at!)
      for (const h of s.history) this.run('INSERT INTO history VALUES(?,?,?,?,NULL)', id, h.matchId, h.finishedAt, JSON.stringify(h))
      for (const d of s.daily as SQLInputValue[][]) this.run('INSERT INTO daily VALUES(?,?,?,?)', id, ...d)
      for (const x of s.excluded) this.run('INSERT INTO exclusions VALUES(?,?)', id, x)
      for (const x of s.presets) this.savePreset(id, x.name, x.rules)
    })
    const guest = this.one('SELECT id, name, avatar FROM players WHERE id=?', id)!
    return { guest: { id: guest.id, name: guest.name, avatarId: guest.avatar }, token: this.session(id) }
  }
  review(match: string, player: string): MatchReview | null {
    const r = this.one('SELECT m.review FROM matches m JOIN match_players p ON p.match=m.id WHERE m.id=? AND p.player=?', match, player)
    if (!r) return null
    const review = JSON.parse(r.review) as MatchReview
    if (review.daily) review.daily.firstAttempt = this.one('SELECT match FROM daily WHERE player=? AND date=? AND version=?', player, review.daily.date, review.daily.version)?.match === match
    return review
  }

  // ---- history ----
  /** Frames from this player's previous three rounds. */
  recentFrames(player: string): string[] {
    return this.all('SELECT frames FROM match_players WHERE player=? ORDER BY finished DESC, rowid DESC LIMIT 3', player).flatMap(r => JSON.parse(r.frames) as string[])
  }
  /** Misses with at least one finished match in between. */
  misses(player: string) {
    return this.all(`SELECT target, subject, frames FROM misses m WHERE player=? AND EXISTS(
      SELECT 1 FROM match_players p JOIN match_players o ON o.player=p.player AND o.match=m.match
      WHERE p.player=m.player AND p.rowid>o.rowid) ORDER BY m.rowid`, player)
      .map(r => ({ target: r.target as string, subjectId: r.subject as string, frames: JSON.parse(r.frames) as string[] }))
  }
  towerCheckpoint(player: string): number { return this.one('SELECT tower FROM players WHERE id=?', player)?.tower ?? 1 }
  adaptiveShift(players: string[]): 'up' | 'down' | 'hold' {
    const rows = players.map(p => this.all('SELECT result, stage FROM attempts WHERE player=? AND known=0 ORDER BY seq DESC LIMIT 12', p))
    if (!rows.length || rows.some(r => r.length < 12)) return 'hold'
    if (rows.every(r => r.filter(a => a.result === 'correct' && a.stage === 0).length >= 9)) return 'up'
    if (rows.every(r => r.filter(a => a.result === 'correct').length <= 5)) return 'down'
    return 'hold'
  }
  /** Recent solve rate, 0–1. New players sit in the middle. */
  skill(player: string): number {
    const r = this.one("SELECT COUNT(*) n, SUM(result='correct') c FROM (SELECT result FROM attempts WHERE player=? AND known=0 ORDER BY seq DESC LIMIT 30)", player)!
    return ((r.c ?? 0) + 5) / (r.n + 10)
  }

  // ---- collection ----
  collection(player: string, bundle: Bundle): Collection {
    const rows = this.all("SELECT * FROM attempts WHERE player=? AND result='correct' AND known=0 ORDER BY seq", player)
    const seen = new Map<string, number>() // frame -> first attempt, whatever its result
    for (const r of this.all('SELECT seq, frames FROM attempts WHERE player=? ORDER BY seq', player)) for (const f of JSON.parse(r.frames) as string[]) if (!seen.has(f)) seen.set(f, r.seq)
    const byShow = new Map<string, (Attempt & { fresh: boolean })[]>(), characters = new Map<string, number>()
    for (const r of rows) {
      const frames = JSON.parse(r.frames) as string[]
      const a = { category: r.category, format: r.format, tier: r.tier, target: r.target, stage: r.stage, elapsed: r.elapsed, at: r.at, frames, fresh: frames.every(f => seen.get(f) === r.seq) }
      byShow.set(r.anime, [...byShow.get(r.anime) ?? [], a])
      if (r.target === 'character' && !characters.has(r.subject)) characters.set(r.subject, r.at)
    }
    const names = new Map(bundle.catalogues.character?.entries.map(e => [e.id, e.label]))
    const cards = [...byShow].flatMap(([animeId, solves]) => {
      const title = solves.find(a => a.target === 'anime'), show = bundle.anime.get(animeId)
      if (!title || !show) return []
      const pool = bundle.questions.filter(q => q.animeId === animeId)
      const reachable = rankOf(pool.map(q => ({ category: q.category, frames: footprint(bundle, q), title: q.target === 'anime', starry: q.tier === 'hard' })), true)
      const rank = rankOf(solves.map(a => ({ category: a.category, frames: a.frames, title: a.target === 'anime', starry: a.tier === 'hard' && a.stage === 0 && a.fresh })), false)
      const done = [...new Set(solves.map(a => a.category))], open = [...new Set(pool.map(q => q.category as string))].filter(c => !done.includes(c))
      const order: Rank[] = ['none', 'bronze', 'silver', 'gold', 'star'], step = order[order.indexOf(rank) + 1]
      const times = solves.filter(a => a.target === 'anime' && a.stage === 0 && a.elapsed !== null).map(a => a.elapsed!)
      return [{
        animeId, label: show.label, rank, reachable, categories: done, formats: [...new Set(solves.map(a => a.format))],
        bestUnaidedMs: times.length ? Math.min(...times) : null, firstClearAt: title.at,
        next: !step ? null : order.indexOf(reachable) < order.indexOf(step) ? 'More pictures needed'
          : step === 'star' ? 'Solve a fresh Hard picture before its first hint to earn the star'
          : `Solve ${open.length ? open.slice(0, 2).join(' or ') : 'another category'} to reach ${step[0]!.toUpperCase()}${step.slice(1)}`
      }]
    })
    const possible = new Set(bundle.questions.filter(q => q.target === 'anime').map(q => q.animeId))
    return {
      cards, characters: [...characters].map(([id, firstClearAt]) => ({ id, label: names.get(id) ?? id, firstClearAt })),
      lockedCount: [...possible].filter(id => !cards.some(c => c.animeId === id)).length, towerCheckpoint: this.towerCheckpoint(player)
    }
  }

  // ---- diagnostics ----
  report(player: string, question: string, r: Report) { this.run('INSERT INTO reports(player, question, reason, note, at) VALUES(?,?,?,?,?)', player, question, r.reason, r.note ?? '', Date.now()) }
  presentation(player: string, p: Presentation) { this.run('INSERT INTO presentations(player, data, at) VALUES(?,?,?)', player, JSON.stringify(p), Date.now()) }
}

type Evidence = { category: string; frames: string[]; title: boolean; starry: boolean }
/**
 * Bronze: a title solve. Silver: two categories including it. Gold: three. Each category must rest on
 * a source family of its own, so another transformation of an old picture never advances a card.
 * Star: a fresh, unaided Hard solve after Gold. With `coverage`, reports what the published pool allows.
 */
export const rankOf = (evidence: Evidence[], coverage: boolean): Rank => {
  const spread = (list: Evidence[], need: number, used: Set<string>, cats: Set<string>, title: boolean): boolean => {
    if (!need) return title
    return list.some((e, i) => !cats.has(e.category) && !e.frames.some(f => used.has(f)) &&
      spread(list.slice(i + 1), need - 1, new Set([...used, ...e.frames]), new Set([...cats, e.category]), title || e.title))
  }
  const reaches = (list: Evidence[], n: number) => spread(list, n, new Set(), new Set(), false)
  if (!evidence.some(e => e.title)) return 'none'
  if (!reaches(evidence, 2)) return 'bronze'
  if (!reaches(evidence, 3)) return 'silver'
  if (coverage) return evidence.length >= 4 && evidence.some((e, i) => e.starry && reaches(evidence.filter((_, j) => j !== i), 3)) ? 'star' : 'gold'
  return evidence.some((e, i) => e.starry && reaches(evidence.slice(0, i), 3)) ? 'star' : 'gold'
}
