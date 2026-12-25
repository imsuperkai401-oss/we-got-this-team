import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WebSocket } from 'ws'
import { checkPassword, cleanUsername, hashPassword, mergeProfiles, passwordProblem } from '../apps/server/src/accounts.ts'
import { emptyProfile } from '../packages/rules/progression.ts'
import { Browser, befriend } from './support/api.ts'
import { Bot, serve } from './support/live.ts'
import { fresh, record } from './support/record.ts'

const win = (app: Awaited<ReturnType<typeof serve>>, a: string, b: string, n = 1) => { for (let i = 0; i < n; i++) record(app.store, [{ id: a, name: 'A', times: [3000, 4000] }, { id: b, name: 'B', times: [null, null] }], fresh(2), { at: Date.now() - 1000 + i }) }

test('usernames, passwords and hashes', async () => {
  assert.deepEqual(['Ada_1', ' ada ', 'ab', '_ada', 'ada_', 'a__b', 'ådå', 'admin', 'a'.repeat(21), 'a b c', null].map(cleanUsername), ['ada_1', 'ada', null, null, null, null, null, null, null, null, null])
  assert.deepEqual(['short', 'password123', 'aaaaaaaaaa', 'ada_lovel1', null].map(p => passwordProblem(p, 'ada_lovel') === null), [false, false, false, false, false]); assert.equal(passwordProblem('ada_lovel has a cat', 'ada_lovel'), null)
  const h = await hashPassword('pocky for days'); assert.match(h, /^scrypt:32768:8:3:/); assert.ok(!h.includes('pocky')); assert.notEqual(h, await hashPassword('pocky for days'))
  assert.deepEqual([await checkPassword('pocky for days', h), await checkPassword('Pocky for days', h), await checkPassword('x', null)], [true, false, false])
  // The same characters typed on different phones can be encoded differently.
  assert.equal(await checkPassword('cafe\u0301 au lait', await hashPassword('caf\u00e9 au lait')), true)
})
test('merging profiles adds totals and keeps every best', () => {
  const a = { ...emptyProfile(), xp: 100, wins: 2, fastest: 900, bestRun: 3, achievements: { 'first-win': 50 }, equipped: { title: 't', badge: null, frame: null, banner: null } as any }, b = { ...emptyProfile(), xp: 50, wins: 1, fastest: 700, bestRun: 6, achievements: { 'first-win': 20, x: 9 } }
  a.today = { date: 'd', matches: 4, rivals: { r: 2 }, challenges: { c: 5 } }; b.today = { date: 'd', matches: 2, rivals: { r: 3 }, challenges: { c: 5 } }
  const m = mergeProfiles(a as any, b as any); assert.deepEqual([m.xp, m.wins, m.fastest, m.bestRun, m.achievements, m.equipped.title], [150, 3, 700, 6, { 'first-win': 20, x: 9 }, 't']); assert.deepEqual(m.today, { date: 'd', matches: 4, rivals: { r: 3 }, challenges: { c: 5 } }); assert.equal(a.xp, 100)
})
test('guests need no account; making one keeps the same player, progress and match history', async () => {
  const app = await serve(), a = new Browser(app.url), b = new Browser(app.url)
  try {
    const id = await a.guest('Ada'), other = await b.guest('Bo'); win(app, id, other, 3)
    const before = await a.ok('GET /me/progress'), state = await a.ok('GET /account'); assert.deepEqual([state.available, state.account, state.guest.matches], [true, null, 3]); assert.ok(state.guest.xp > 0)
    assert.equal(await a.fails('POST /account/register', { username: 'a', password: 'long enough here' }), '400 bad_username'); assert.equal(await a.fails('POST /account/register', { username: 'ada', password: 'short' }), '400 bad_password')
    const r = await a.ok('POST /account/register', { username: 'Ada', password: 'ada loves pocky' }); assert.equal(r.account.playerId, id); assert.equal(r.account.username, 'ada'); assert.match(r.recoveryCode, /^([A-Z2-9]{4}-){4}[A-Z2-9]{4}$/)
    assert.ok(!JSON.stringify([...app.store.all('SELECT * FROM accounts')]).includes(r.recoveryCode)); assert.deepEqual(await a.ok('GET /me/progress'), before)
    // The reply may get lost. Sending the same form again is not an error.
    const again = await a.ok('POST /account/register', { username: 'ada', password: 'ada loves pocky' }); assert.equal(again.account.playerId, id); assert.notEqual(again.recoveryCode, r.recoveryCode)
    assert.equal(await b.fails('POST /account/register', { username: 'ADA', password: 'bo loves ramune' }), '409 username_taken')
    // Only one of many simultaneous tries can take a name.
    const race = await Promise.all(Array.from({ length: 5 }, () => new Browser(app.url)).map(x => x.call('POST /account/register', { username: 'race', password: 'fast and furious' }))); assert.deepEqual(race.map(r => r.status).sort(), [200, 409, 409, 409, 409])
    // Another phone: same player, same progress. Its own old name does not overwrite the account's.
    const phone = new Browser(app.url); await phone.guest('Phone guest'); const s = await phone.ok('POST /account/login', { username: ' ADA', password: 'ada loves pocky' }); assert.equal(s.account.playerId, id); assert.equal(s.merged, null); assert.deepEqual(await phone.ok('GET /me/progress'), before)
    const intro = await phone.ok('POST /guest', { name: 'Phone guest', avatarId: 'cat' }); assert.deepEqual([intro.name, intro.username, intro.avatarId], ['Ada', 'ada', 'fox']); assert.equal((await phone.ok('POST /guest', { name: 'Ada!', avatarId: 'fox', edit: true })).name, 'Ada!'); assert.equal((await a.ok('GET /account')).account.name, 'Ada!')
    assert.equal((await a.ok('GET /me/save')).save, null, 'no copy of an account is left in a browser')
    const e = await a.ok('PUT /account', { username: 'ada_l', name: 'Ada L', privacy: { profile: 'nobody' } }); assert.deepEqual([e.username, e.name, e.privacy.profile, e.privacy.requests], ['ada_l', 'Ada L', 'nobody', 'everyone']); assert.equal(await a.fails('PUT /account', { privacy: { profile: 'maybe' } }), '400 bad_privacy'); assert.equal(await a.fails('PUT /account', { privacy: { admin: true } }), '400 bad_privacy')
  } finally { await app.stop() }
})
test('signing in is guarded; wrong names and wrong passwords look alike', async () => {
  const app = await serve({}, { password: 'site-door-key' }), door = async () => { const b = new Browser(app.url), r = await fetch(`${app.url}/api/v1/enter`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'site-door-key' }) }); b.cookie = r.headers.get('set-cookie')!.split(';')[0]!; return b }
  try {
    assert.equal((await fetch(`${app.url}/api/v1/account`)).status, 401, 'the shared password still guards everything')
    const a = await door(), gate = a.cookie, call = async (x: Browser, on: string, body: unknown) => { const r = await x.call(on, body); if (!x.cookie.includes(gate.split('=')[0]!)) x.cookie = `${gate}; ${x.cookie}`; return r }
    assert.equal((await call(a, 'POST /account/register', { username: 'ada', password: 'site-door-key' })).body.code, 'bad_password'); assert.equal((await call(a, 'POST /account/register', { username: 'ada', password: 'ada loves pocky' })).status, 200)
    const x = await door(), no = await call(x, 'POST /account/login', { username: 'nobody', password: 'ada loves pocky' }), wrong = await call(x, 'POST /account/login', { username: 'ada', password: 'wrong wrong' }); assert.deepEqual([no.status, no.body.message], [wrong.status, wrong.body.message]); assert.equal(no.status, 403)
    let last = 0; for (let i = 0; i < 10 && last !== 429; i++) last = (await call(x, 'POST /account/login', { username: 'ada', password: `guess number ${i}` })).status; assert.equal(last, 429)
    const cross = await fetch(`${app.url}/api/v1/account/logout`, { method: 'POST', headers: { origin: 'https://evil.example', cookie: a.cookie } }); assert.equal(cross.status, 403)
  } finally { await app.stop() }
})
test('devices: listing, signing out one or all, and a changed password ends the rest at once', async () => {
  const app = await serve(), a = new Browser(app.url), b = new Browser(app.url), c = new Browser(app.url), login = { username: 'ada', password: 'ada loves pocky' }
  try {
    const { id } = await a.join('ada'); await b.ok('POST /account/login', login); await c.ok('POST /account/login', login)
    const list = (await a.ok('GET /account/sessions')).sessions; assert.equal(list.length, 3); assert.equal(list.filter((s: any) => s.current).length, 1)
    const ws = new WebSocket(app.url.replace('http', 'ws') + '/ws', 'aniq.v1', { headers: { cookie: b.cookie } }); await new Promise(ok => ws.once('open', ok)); const closed = new Promise<number>(ok => ws.once('close', ok)); await b.listen()
    assert.equal(await a.fails('POST /account/password', { current: 'nope nope', password: 'new better words' }), '403 wrong_password'); await a.ok('POST /account/password', { current: login.password, password: 'new better words' })
    assert.equal(await closed, 4003); await b.event('signed_out'); assert.equal((await b.call('GET /me/progress')).status, 401); assert.equal((await a.ok('GET /account')).account.playerId, id)
    assert.equal(await c.fails('POST /account/login', login), '403 wrong_login'); await c.ok('POST /account/login', { ...login, password: 'new better words' })
    const other = (await a.ok('GET /account/sessions')).sessions.find((s: any) => !s.current); await a.ok(`DELETE /account/sessions/${other.id}`); assert.equal((await c.call('GET /me/progress')).status, 401)
    await c.ok('POST /account/login', { ...login, password: 'new better words' }); await a.ok('POST /account/logout-others'); assert.equal((await c.call('GET /me/progress')).status, 401)
    await a.ok('POST /account/logout'); assert.equal(a.cookie, ''); assert.equal((await a.ok('GET /account')).account, null); await a.ok('POST /account/logout')
  } finally { b.close(); await app.stop() }
})
test('a recovery code works once, resets the password and signs everyone else out', async () => {
  const app = await serve(), a = new Browser(app.url)
  try {
    const { id, code } = await a.join('ada'), thief = new Browser(app.url)
    assert.equal(await thief.fails('POST /account/recover', { username: 'ada', code: 'AAAA-AAAA-AAAA-AAAA-AAAA', password: 'mine now thanks' }), '403 wrong_recovery'); assert.equal(await thief.fails('POST /account/recover', { username: 'nobody', code, password: 'mine now thanks' }), '403 wrong_recovery')
    // Typed by hand: lower case and spaces are fine. Sent twice at once, it still works only once.
    const tries = await Promise.all([0, 1].map(() => new Browser(app.url)).map(async x => ({ x, r: await x.call('POST /account/recover', { username: 'ada', code: code.toLowerCase().replaceAll('-', ' '), password: 'forgot it again' }) }))), good = tries.find(t => t.r.status === 200)!
    assert.deepEqual(tries.map(t => t.r.status).sort(), [200, 403]); assert.equal(good.r.body.account.playerId, id); assert.notEqual(good.r.body.recoveryCode, code); assert.equal((await a.call('GET /me/progress')).status, 401); await good.x.ok('GET /me/progress')
    assert.equal(await good.x.fails('POST /account/recovery-code', { password: 'nope nope nope' }), '403 wrong_password'); const next = await good.x.ok('POST /account/recovery-code', { password: 'forgot it again' }); assert.notEqual(next.recoveryCode, good.r.body.recoveryCode)
  } finally { await app.stop() }
})
test('a guest’s record joins an account exactly once', async () => {
  const app = await serve({}, { saveKey: 'k' }), a = new Browser(app.url), g = new Browser(app.url), r = new Browser(app.url)
  try {
    const ada = await a.join('ada'), guest = await g.guest('Ada phone'), rival = await r.guest('Bo'); win(app, ada.id, rival, 2); win(app, guest, rival, 3); win(app, guest, ada.id)
    const save = (await g.ok('GET /me/save')).save, oldCookie = g.cookie, xp = app.store.profile(ada.id).xp + app.store.profile(guest).xp; assert.ok(save)
    const s = await g.ok('POST /account/login', { username: 'ada', password: ada.password, mergeGuest: true }); assert.equal(s.merged.matches, 4); assert.equal(app.store.profile(ada.id).xp, xp)
    const riv = await a.ok(`GET /me/rivalries/${rival}`); assert.equal(riv.wins, 5); assert.equal((await r.ok(`GET /me/rivalries/${ada.id}`)).losses, 5); assert.equal((await a.ok('GET /me/rivalries')).rivalries.length, 1, 'no rivalry with yourself')
    const m = (await a.ok('GET /me/matches?limit=50')).matches; assert.equal(m.length, 5); const review = await a.ok(`GET /matches/${m[0].matchId}/review`); assert.ok(review.players.some((p: any) => p.id === ada.id)); assert.ok(!JSON.stringify(review).includes(guest))
    // Once more, through the same form, the old cookie and the old browser copy.
    assert.equal((await g.ok('POST /account/login', { username: 'ada', password: ada.password, mergeGuest: true })).merged, null)
    const old = new Browser(app.url, oldCookie); assert.equal((await old.call('GET /me/progress')).status, 401)
    const back = await new Browser(app.url).ok('POST /guest', { name: 'Again', avatarId: 'fox', save }); assert.notEqual(back.playerId, guest); assert.notEqual(back.playerId, ada.id); assert.equal(app.store.profile(back.playerId).xp, 0); assert.equal(app.store.profile(ada.id).xp, xp)
  } finally { await app.stop() }
})
test('deleting an account removes the person and leaves rivals their results', async () => {
  const app = await serve({}, { saveKey: 'k' }), a = new Browser(app.url), b = new Browser(app.url)
  try {
    const g = await a.guest('Ada'), save = (await a.ok('GET /me/save')).save, ada = await a.join('ada'), bo = await b.join('bob'); assert.equal(ada.id, g); await befriend(a, ada.id, b, bo.id); win(app, ada.id, bo.id, 2); win(app, ada.id, 'bot:1')
    assert.equal(await a.fails('DELETE /account', { password: 'nope nope nope' }), '403 wrong_password'); assert.equal((await a.ok('DELETE /account', { password: ada.password })).pending, false); assert.equal(a.cookie, '')
    for (const { name } of app.store.all("SELECT name FROM sqlite_master WHERE type='table' AND name<>'outbox'")) { const rows = JSON.stringify(app.store.all(`SELECT * FROM ${name}`)); assert.ok(!rows.includes(ada.id), `${name} still names the player`) }
    const r = (await b.ok('GET /me/rivalries')).rivalries[0]; assert.deepEqual([r.rival.name, r.rival.gone, r.losses], ['Deleted player', true, 2]); assert.equal((await b.ok('GET /friends')).friends.length, 0); assert.equal((await b.ok('GET /me/stats')).matches.losses, 2)
    const m = (await b.ok('GET /me/matches')).matches[0], review = await b.ok(`GET /matches/${m.matchId}/review`); assert.ok(review.players.some((p: any) => p.name === 'Deleted player')); assert.equal((await b.ok(`GET /me/rivalries/${r.rival.id}`)).canChallenge, false)
    assert.equal(await a.fails('POST /account/login', { username: 'ada', password: ada.password }), '403 wrong_login'); assert.notEqual((await new Browser(app.url).ok('POST /guest', { name: 'x', avatarId: 'fox', save })).playerId, ada.id, 'an old copy cannot bring it back'); await new Browser(app.url).join('ada')
  } finally { await app.stop() }
})
test('without permanent storage, a wiped server never offers accounts', async () => {
  const app = await serve({}, { localAccounts: false })
  try { const a = new Browser(app.url); await a.guest('Ada'); const s = await a.ok('GET /account'); assert.deepEqual([s.available, s.reason], [false, 'no_permanent_storage']); assert.equal(await a.fails('POST /account/register', { username: 'ada', password: 'ada loves pocky' }), '503 no_permanent_storage'); assert.equal((await a.ok('GET /ranked')).active, false) } finally { await app.stop() }
})
test('the shared client goes offline and returns after a dropped line, but stays out once signed out', async () => {
  const app = await serve(), a = new Browser(app.url)
  try {
    const { password } = await a.join('ada'), bot = new Bot(app.url, 'ada'), seen: string[] = []; bot.cookie = a.cookie; bot.client.onStatus(s => seen.push(s)); await bot.client.connect()
    const wait = async (s: string) => { for (let i = 0; i < 250 && bot.client.status !== s; i++) await new Promise(ok => setTimeout(ok, 20)); assert.equal(bot.client.status, s) }
    bot.sockets.at(-1)!.terminate(); await new Promise(ok => setTimeout(ok, 60)); assert.ok(seen.includes('offline')); await wait('online'); assert.equal(bot.sockets.length, 2)
    const phone = new Browser(app.url); await phone.ok('POST /account/login', { username: 'ada', password }); await phone.ok('POST /account/logout-others'); await wait('offline'); await new Promise(ok => setTimeout(ok, 900)); assert.equal(bot.sockets.length, 2, 'it does not knock again')
  } finally { await app.stop() }
})
