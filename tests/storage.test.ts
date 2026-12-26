import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { Mirror } from '../apps/server/src/mirror.ts'
import { Store } from '../apps/server/src/store.ts'
import { dbTool } from '../apps/server/src/db-tool.ts'
import { Browser, befriend } from './support/api.ts'
import { serve } from './support/live.ts'
import { noPostgres, startPostgres } from './support/postgres.ts'
import { fresh, record } from './support/record.ts'

const skip = noPostgres, mirror = { everyMs: 40, followMs: 15_000, quiet: true }
let db: Awaited<ReturnType<typeof startPostgres>>
before(async () => { if (!skip) db = await startPostgres() }); after(() => db?.stop())
const start = () => serve({}, { permanent: db.url, mirror, localAccounts: false, saveKey: 'k' }), empty = () => db.query('DROP TABLE IF EXISTS aniq_rows'), nap = (ms: number) => new Promise(ok => setTimeout(ok, ms))
const until = async (test: () => boolean | Promise<boolean>, what: string) => { for (let i = 0; i < 300; i++) { if (await test()) return; await nap(20) } throw new Error(`Timed out: ${what}`) }
/** Everything a store holds, in a comparable order. Row numbers and passing states are left out. */
const dump = (s: Store) => Object.fromEntries(['players', 'accounts', 'sessions', 'match_players', 'attempts', 'history', 'facts', 'profiles', 'friends', 'friend_requests', 'blocks', 'misses', 'daily', 'presets', 'exclusions', 'gone'].map(t => [t, s.all(`SELECT * FROM ${t}`).map(({ seq: _, ...r }) => JSON.stringify(r)).sort()]))

test('a server that lost its disk comes back with everyone, and loads old matches when asked', { skip }, async () => {
  await empty(); let app = await start(); const a = new Browser(app.url), b = new Browser(app.url)
  const ada = await a.join('ada'), bob = await b.join('bob'); await befriend(a, ada.id, b, bob.id); await a.ok(`PUT /blocks/${bob.id}`); await a.ok(`DELETE /blocks/${bob.id}`)
  let match = ''; for (let i = 0; i < 6; i++) match = record(app.store, [{ id: ada.id, name: 'ada', times: [2000, null, 5000] }, { id: bob.id, name: 'bob', times: [null, 3000, null] }], fresh(3), { at: Date.now() - 10_000 + i })
  const had = dump(app.store), stats = await a.ok('GET /me/stats'), iq = await a.ok('GET /me/iq'), progress = await a.ok('GET /me/progress'); await app.stop()
  app = await start(); try {
    a.url = b.url = app.url; assert.deepEqual(dump(app.store), had); assert.equal(app.mirror!.waiting, 0); assert.equal(app.store.one('SELECT COUNT(*) n FROM matches')!.n, 0)
    assert.equal((await a.ok('GET /account')).account.username, 'ada', 'still signed in'); assert.deepEqual(await a.ok('GET /me/stats'), stats); assert.deepEqual(await a.ok('GET /me/iq'), iq); assert.deepEqual(await a.ok('GET /me/progress'), progress)
    assert.equal((await a.ok(`GET /matches/${match}/review`)).questions.length, 3); assert.equal((await new Browser(app.url).ok('POST /account/login', { username: 'bob', password: bob.password })).account.playerId, bob.id)
  } finally { await app.stop() }
})
test('an interrupted save is sent again, and nothing is promised while storage is away', { skip }, async () => {
  await empty(); let app = await start(); const a = new Browser(app.url), g = new Browser(app.url)
  try {
    const ada = await a.join('ada'), guest = await g.guest('Guest'); await until(() => app.mirror!.waiting === 0, 'saved'); db.down()
    const m = record(app.store, [{ id: ada.id, name: 'ada', times: [2000] }, { id: guest, name: 'Guest', times: [null] }], fresh(1)); assert.equal((await a.ok('GET /me/matches')).matches[0].matchId, m, 'the game goes on')
    assert.equal(await new Browser(app.url).fails('POST /account/register', { username: 'late', password: 'late to the party' }), '503 storage_unreachable'); assert.equal(await g.fails('POST /account/register', { username: 'late', password: 'late to the party' }), '503 storage_unreachable')
    assert.equal((await g.ok('GET /account')).account, null, 'the sign-up was taken back'); assert.equal((await g.ok('GET /me/stats')).matches.losses, 1); assert.equal(await a.fails('PUT /account', { username: 'ada_two' }), '503 storage_unreachable'); assert.equal((await a.ok('GET /account')).account.username, 'ada'); assert.ok(app.mirror!.waiting > 0)
    const reset = { username: 'ada', code: ada.code, password: 'brand new words' }; assert.equal(await new Browser(app.url).fails('POST /account/recover', reset), '503 storage_unreachable')
    db.up(); await until(() => app.mirror!.waiting === 0, 'sent after the outage'); assert.equal((await g.join('late')).id, guest); await new Browser(app.url).ok('POST /account/recover', reset)
    const had = dump(app.store); await app.stop(); app = await start(); assert.deepEqual(dump(app.store), had)
  } finally { db.up(); await app.stop() }
})
test('a start while storage is away: guests play, known players are not replaced, and all joins up later', { skip }, async () => {
  await empty(); let app = await start(); const a = new Browser(app.url); const ada = await a.join('ada'); await app.stop(); db.down()
  const patience = Mirror.prototype.start; Mirror.prototype.start = function () { return patience.call(this, 300) }
  try {
    app = await start(); a.url = app.url; assert.equal(app.mirror!.ready, false); const s = await new Browser(app.url).ok('GET /account'); assert.deepEqual([s.available, s.reason], [false, 'storage_unreachable'])
    assert.equal(await a.fails('POST /guest', { name: 'ada', avatarId: 'fox' }), '503 storage_unreachable'); const g = new Browser(app.url), guest = await g.guest('New'); db.up(); await until(() => app.mirror!.ready, 'connected')
    assert.equal((await a.ok('POST /guest', { name: 'ada', avatarId: 'fox' })).playerId, ada.id); await until(async () => (await db.query("SELECT 1 FROM aniq_rows WHERE tbl='players' AND data->>'id'=$1", [guest])).length === 1, 'the new guest was kept')
  } finally { Mirror.prototype.start = patience; db.up(); await app.stop() }
})
test('two servers during a deploy: each sees the other, and one username has one owner', { skip }, async () => {
  await empty(); const one = await start(), two = await start(), a = new Browser(one.url), b = new Browser(two.url)
  try {
    const both = await Promise.all([a, b].map(x => x.call('POST /account/register', { username: 'ada', password: 'ada loves pocky' }))); assert.deepEqual(both.map(r => r.status).sort(), [200, 409]); const id = both.find(r => r.status === 200)!.body.account.playerId, other = both[0]!.status === 200 ? two : one, from = other === one ? two : one
    assert.equal((await new Browser(other.url).ok('POST /account/login', { username: 'ada', password: 'ada loves pocky' })).account.playerId, id); record(from.store, [{ id, name: 'ada', times: [2000] }, { id: 'bot:1', name: 'Bot', times: [null] }], fresh(1)); await until(() => other.store.profile(id).played === 1, 'the match arrived')
    // A password reset on one server counts on the other at once, in both directions.
    const again = await new Browser(other.url).ok('POST /account/recover', { username: 'ada', code: both.find(r => r.status === 200)!.body.recoveryCode, password: 'ada loves mochi' }); assert.equal(await new Browser(from.url).fails('POST /account/login', { username: 'ada', password: 'ada loves pocky' }), '403 wrong_login'); await new Browser(from.url).ok('POST /account/login', { username: 'ada', password: 'ada loves mochi' })
    await new Browser(from.url).ok('POST /account/recover', { username: 'ada', code: again.recoveryCode, password: 'ada loves dango' }); await new Browser(other.url).ok('POST /account/login', { username: 'ada', password: 'ada loves dango' })
    assert.equal((await db.query("SELECT COUNT(*)::int n FROM aniq_rows WHERE tbl='accounts' AND data IS NOT NULL"))[0].n, 1); const revs = (await db.query('SELECT rev FROM aniq_rows')).map(r => r.rev); assert.equal(new Set(revs).size, revs.length)
  } finally { await one.stop(); await two.stop() }
})
test('deleting an account deletes the permanent copy too', { skip }, async () => {
  await empty(); let app = await start(); const a = new Browser(app.url), b = new Browser(app.url), ada = await a.join('ada'), bob = await b.join('bob'); record(app.store, [{ id: ada.id, name: 'ada', times: [2000] }, { id: bob.id, name: 'bob', times: [null] }], fresh(1)); await app.stop(); app = await start(); a.url = b.url = app.url
  try {
    assert.equal((await a.ok('DELETE /account', { password: ada.password })).pending, false); assert.equal((await db.query('SELECT 1 FROM aniq_rows WHERE data::text LIKE $1', [`%${ada.id}%`])).length, 0); const raw = JSON.stringify(await db.query('SELECT data FROM aniq_rows')); assert.ok(!raw.includes('ada loves pocky') && !raw.includes(ada.code))
    const m = (await b.ok('GET /me/matches')).matches[0]; assert.ok((await b.ok(`GET /matches/${m.matchId}/review`)).players.some((p: any) => p.name === 'Deleted player')); await app.stop(); app = await start(); b.url = app.url; assert.equal((await b.ok('GET /me/rivalries')).rivalries[0].rival.gone, true); assert.equal(await new Browser(app.url).fails('POST /account/login', { username: 'ada', password: ada.password }), '403 wrong_login')
  } finally { await app.stop() }
})
test('the tool checks, backs up and moves a database, and takes a local file back a version', { skip }, async () => {
  await empty(); const dir = mkdtempSync(join(tmpdir(), 'aniq-')), file = join(dir, 'backup.ndjson'); try {
    assert.match(await dbTool(['check'], db.url), /empty/); let app = await start(); const a = new Browser(app.url), { id } = await a.join('ada'); record(app.store, [{ id, name: 'ada', times: [2000] }, { id: 'bot:1', name: 'Bot', times: [null] }], fresh(1)); const had = dump(app.store); await app.stop()
    assert.match(await dbTool(['check'], db.url), /accounts +1/); await dbTool(['backup', file], db.url); assert.equal(statSync(file).mode & 0o077, 0); await assert.rejects(dbTool(['restore', file], db.url), /already holds/); await empty(); await dbTool(['restore', file], db.url)
    app = await start(); assert.deepEqual(dump(app.store), had); await app.stop(); await assert.rejects(dbTool(['check'], undefined as any), /DATABASE_URL/)
    const local = join(dir, 'x.sqlite'), s = new Store(local); s.createGuest('Ada', 'fox'); s.close(); assert.match(await dbTool(['rollback', local]), /version 3/); assert.ok(existsSync(`${local}.v4.bak`)); const again = new Store(local); assert.equal(again.one('SELECT COUNT(*) n FROM players')!.n, 1); again.close()
  } finally { rmSync(dir, { recursive: true }) }
})
