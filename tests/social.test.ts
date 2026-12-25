import assert from 'node:assert/strict'
import { test } from 'node:test'
import { duel } from '../packages/contracts/index.ts'
import { Browser, befriend } from './support/api.ts'
import { Bot, serve } from './support/live.ts'
import { fresh, record } from './support/record.ts'

type App = Awaited<ReturnType<typeof serve>>
const played = (app: App, a: string, b: string) => record(app.store, [{ id: a, name: 'A', times: [3000, 3000] }, { id: b, name: 'B', times: [null, null] }], fresh(2))
const names = (l: any) => l.map((x: any) => x.username)
const crowd = async (app: App, ...users: string[]) => Promise.all(users.map(async u => { const x = new Browser(app.url), { id } = await x.join(u); return Object.assign(x, { id }) }))

test('requests: asked, accepted, declined, cancelled, and safe to repeat', async () => {
  const app = await serve()
  try {
    const [ada, bob, cyd] = await crowd(app, 'ada', 'bob', 'cyd') as [any, any, any], guest = new Browser(app.url), g = await guest.guest('Guest')
    assert.equal(await guest.fails('POST /friends/requests', { playerId: ada.id }), '403 account_required'); assert.equal(await ada.fails('POST /friends/requests', { playerId: g }), '409 not_an_account'); assert.equal(await ada.fails('POST /friends/requests', { playerId: ada.id }), '400 that_is_you'); assert.equal(await ada.fails('POST /friends/requests', { playerId: 'x' }), '404 player_not_found')
    await bob.listen(); await Promise.all([1, 2, 3].map(() => ada.ok('POST /friends/requests', { playerId: bob.id }))); await bob.event('friends_changed'); const l = await bob.ok('GET /friends'); assert.deepEqual(names(l.incoming), ['ada']); assert.equal(l.incoming[0].relation, 'incoming')
    await Promise.all([1, 2].map(() => bob.ok(`POST /friends/requests/${ada.id}/accept`))); assert.deepEqual([names((await ada.ok('GET /friends')).friends), names((await bob.ok('GET /friends')).friends)], [['bob'], ['ada']]); assert.equal(app.store.one('SELECT COUNT(*) n FROM friends')!.n, 1)
    // Both asking each other is an agreement, whoever is first.
    await Promise.all([ada.ok('POST /friends/requests', { playerId: cyd.id }), cyd.ok('POST /friends/requests', { playerId: ada.id })]); assert.deepEqual(names((await cyd.ok('GET /friends')).friends), ['ada'])
    await bob.ok('POST /friends/requests', { playerId: cyd.id }); await cyd.ok(`DELETE /friends/requests/${bob.id}`); assert.equal((await bob.ok('GET /friends')).outgoing.length, 0); assert.equal(await bob.fails('POST /friends/requests', { playerId: cyd.id }), '429 asked_recently'); assert.equal(await cyd.fails(`POST /friends/requests/${bob.id}/accept`), '404 no_request')
    await ada.ok(`DELETE /friends/${bob.id}`); await ada.ok(`DELETE /friends/${bob.id}`); assert.equal((await bob.ok('GET /friends')).friends.length, 0); await bob.ok('POST /friends/requests', { playerId: ada.id }); await bob.ok(`DELETE /friends/requests/${ada.id}`); assert.equal((await ada.ok('GET /friends')).incoming.length, 0)
    bob.close()
  } finally { await app.stop() }
})
test('search, privacy and blocking give nothing away', async () => {
  const app = await serve()
  try {
    const [ada, bob, cyd] = await crowd(app, 'ada', 'adabel', 'cyd') as [any, any, any]
    assert.deepEqual(names((await cyd.ok('GET /players/search?q=@ADA')).players), ['ada', 'adabel']); assert.deepEqual(names((await cyd.ok(`GET /players/search?q=${ada.id}`)).players), ['ada']); for (const q of ['ad', '%25%25%25', 'a_a', '', "x'--"]) assert.equal((await cyd.ok(`GET /players/search?q=${encodeURIComponent(q)}`)).players.length, 0)
    played(app, ada.id, cyd.id)
    const see = async (who: any) => { const p = await who.ok(`GET /players/${ada.id}`); return [p.details !== null, p.status] }; assert.deepEqual(await see(cyd), [false, null]); await ada.ok('PUT /account', { privacy: { profile: 'everyone' } }); assert.deepEqual(await see(cyd), [true, null]); assert.equal((await cyd.ok(`GET /players/${ada.id}`)).rivalry.losses, 1)
    await befriend(ada, ada.id, bob, bob.id); assert.deepEqual(await see(bob), [true, 'offline']); await ada.listen(); assert.deepEqual(await see(bob), [true, 'online']); await ada.ok('PUT /account', { privacy: { profile: 'nobody', presence: 'nobody', search: false, requests: 'nobody' } }); assert.deepEqual(await see(bob), [false, null]); assert.equal((await bob.ok('GET /friends')).friends[0].status, 'offline')
    assert.deepEqual(names((await cyd.ok('GET /players/search?q=ada')).players), ['adabel']); assert.equal(await cyd.fails('POST /friends/requests', { playerId: ada.id }), '403 requests_closed'); const text = JSON.stringify(await cyd.ok(`GET /players/${bob.id}`)); assert.ok(!/password|scrypt|recovery|privacy/.test(text))
    await ada.ok(`PUT /blocks/${bob.id}`); await ada.ok(`PUT /blocks/${bob.id}`); const l = await ada.ok('GET /friends'); assert.deepEqual([l.friends.length, names(l.blocked)], [0, ['adabel']])
    assert.equal(await bob.fails(`GET /players/${ada.id}`), await bob.fails('GET /players/00000000-0000-0000-0000-000000000000')); assert.equal(await bob.fails('POST /friends/requests', { playerId: ada.id }), '404 player_not_found'); assert.equal((await bob.ok(`GET /players/search?q=${ada.id}`)).players.length, 0); assert.equal(await ada.fails('POST /friends/requests', { playerId: bob.id }), '409 blocked')
    await ada.ok(`DELETE /blocks/${bob.id}`); await bob.ok(`GET /players/${ada.id}`); ada.close()
    let status = 0; for (let i = 0; i < 40 && status !== 429; i++) status = (await cyd.call('GET /players/search?q=ada')).status; assert.equal(status, 429)
  } finally { await app.stop() }
})
test('presence, invitations and the match they lead to', async () => {
  const app = await serve({ leadMs: 60, revealMs: 40 })
  try {
    const [ada, bob, cyd] = await crowd(app, 'ada', 'bob', 'cyd') as [any, any, any], rules = { ...duel, count: 3 }; await befriend(ada, ada.id, bob, bob.id); await ada.listen()
    assert.equal(await ada.fails('POST /invites', { playerId: bob.id, rules }), '409 player_offline'); await bob.listen(); await ada.event('presence', (e: any) => e.playerId === bob.id && e.status === 'online'); await cyd.listen()
    assert.equal(await ada.fails('POST /invites', { playerId: cyd.id, rules }), '403 invites_closed', 'strangers cannot invite'); assert.equal(await ada.fails('POST /invites', { playerId: bob.id, rules: { ...rules, mode: 'nope' } }), '400 bad_rules')
    const [i, same] = await Promise.all([1, 2].map(() => ada.ok('POST /invites', { playerId: bob.id, rules }))); assert.equal(i.id, same.id, 'a double tap sends one'); const got = await bob.event('invite'); assert.deepEqual([got.invite.id, got.invite.from.username, got.invite.expiresAt - got.invite.createdAt], [i.id, 'ada', 60_000]); assert.equal((await bob.ok('GET /invites')).incoming.length, 1)
    assert.equal(await cyd.fails(`POST /invites/${i.id}/accept`), '404 invite_gone'); assert.equal(await ada.fails(`POST /invites/${i.id}/accept`), '404 invite_gone')
    await bob.ok(`POST /invites/${i.id}/decline`); await ada.event('invite_closed', (e: any) => e.reason === 'declined'); assert.equal(await bob.fails(`POST /invites/${i.id}/accept`), '404 invite_gone')
    const j = await ada.ok('POST /invites', { playerId: bob.id, rules, source: 'rematch' }); await ada.ok(`POST /invites/${j.id}/cancel`); await bob.event('invite_closed', (e: any) => e.inviteId === j.id && e.reason === 'cancelled')
    const k = await ada.ok('POST /invites', { playerId: bob.id, rules }), took = await Promise.all([1, 2, 3].map(() => bob.ok(`POST /invites/${k.id}/accept`))); assert.equal(new Set(took.map(t => t.code)).size, 1); const m = await ada.event('matched'); assert.equal(m.code, took[0].code)
    // The room is held for those two, and starts once both are ready.
    const seat = async (x: any, name: string) => { const b = new Bot(app.url, name); b.cookie = x.cookie; await b.client.connect(); return b }, A = await seat(ada, 'ada'), B = await seat(bob, 'bob'), C = await seat(cyd, 'cyd')
    await assert.rejects(C.client.send({ type: 'join', code: m.code })); for (const b of [A, B]) await b.client.send({ type: 'join', code: m.code }); await A.until(r => r.players.length === 2); for (const b of [A, B]) await b.client.send({ type: 'ready', ready: true, revision: b.room.revision }).catch(() => b.client.send({ type: 'ready', ready: true, revision: b.room.revision }))
    await A.until(r => r.phase === 'preparing'); await ada.event('presence', (e: any) => e.status === 'in_match'); assert.equal(await ada.fails('POST /invites', { playerId: bob.id, rules }), '409 in_match')
    for (let n = 1; n <= 3; n++) { for (const b of [A, B]) { await b.until(r => r.phase === 'preparing' && r.question?.number === n); await b.prepare() } for (const b of [A, B]) await b.until(r => r.phase === 'active'); await A.guess(true); await B.client.send({ type: 'pass', ...B.target }) }
    await A.until(r => r.phase === 'results'); const riv = await ada.ok(`GET /me/rivalries/${bob.id}`); assert.deepEqual([riv.encounters, riv.wins, riv.canChallenge], [1, 1, true]); assert.equal((await ada.ok('GET /me/opponents')).opponents[0].username, 'bob')
    const w = await ada.ok('GET /me/matches'), d = await ada.ok(`GET /matches/${w.matches[0].matchId}/breakdown`); assert.equal(d.match.correct, 3); assert.equal(d.review.questions.length, 3); const iq = await ada.ok('GET /me/iq'); assert.equal(iq.counted + (Object.values(iq.ignored) as number[]).reduce((a, b) => a + b, 0), 3)
    // A rematch out of the rivalry, straight from the results screen.
    const r = await bob.ok('POST /invites', { playerId: ada.id, rules, source: 'rivalry' }), again = await ada.ok(`POST /invites/${r.id}/accept`); assert.notEqual(again.code, m.code)
    bob.close(); B.client.close(); await ada.event('presence', (e: any) => e.playerId === bob.id && e.status === 'offline'); ada.close(); cyd.close()
  } finally { await app.stop() }
})
test('blocked players never meet: not by code, not in Quick Match', async () => {
  const app = await serve({ pairEveryMs: 50 } as any)
  try {
    const [ada, bob, cyd] = await crowd(app, 'ada', 'bob', 'cyd') as [any, any, any]; await bob.ok(`PUT /blocks/${ada.id}`)
    const seat = async (x: any, name: string) => { const b = new Bot(app.url, name); b.cookie = x.cookie; await b.client.connect(); return b }, A = await seat(ada, 'ada'), B = await seat(bob, 'bob'), rules = { ...duel, count: 3 }
    await A.client.send({ type: 'create', rules }); await assert.rejects(B.client.send({ type: 'join', code: A.room.code }), /does not exist/); await A.client.send({ type: 'leave' }).catch(() => {})
    const queue = (x: any) => x.ok('PUT /queue', { rules, ticket: crypto.randomUUID() }).catch(() => x.ok('POST /queue', { rules, ticket: crypto.randomUUID() })); await queue(ada); await queue(bob); await new Promise(ok => setTimeout(ok, 1500))
    assert.equal(app.hub.inMatch(ada.id), false); const first = await queue(cyd); await new Promise(ok => setTimeout(ok, 1500)); const s = await Promise.all([ada, bob, cyd].map(x => x.ok('GET /queue'))); assert.deepEqual(s.map(x => x.status), ['matched', 'waiting', 'matched'], JSON.stringify([first, s]))
  } finally { await app.stop() }
})
