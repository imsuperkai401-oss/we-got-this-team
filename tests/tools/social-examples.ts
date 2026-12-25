// Records real responses of the social API for docs/social-examples.json. Run: npm run examples
import { writeFileSync } from 'node:fs'
import { duel } from '../../packages/contracts/index.ts'
import { Browser, befriend } from '../support/api.ts'
import { serve } from '../support/live.ts'
import { fresh, record } from '../support/record.ts'

const app = await serve(), a = new Browser(app.url), b = new Browser(app.url), out: Record<string, unknown> = {}
const keep = async (on: string, body?: unknown, who = a, as = on) => { const r = await who.call(on, body); out[as] = { ...(body ? { request: body } : {}), status: r.status, response: r.body }; return r.body }
await a.guest('Ada'); await keep('GET /account', undefined, a, 'GET /account (guest)')
const made = await keep('POST /account/register', { username: 'ada', password: 'correct horse battery' }), ada = made.account.playerId as string, bob = (await b.join('bobby', 'another long one', 'Bobby')).id
await befriend(a, ada, b, bob)
let match = ''
for (let i = 0; i < 3; i++) match = record(app.store, [{ id: ada, name: 'Ada', times: [2400, 5100, null, 3900] }, { id: bob, name: 'Bobby', times: [null, 4200, 3000, i ? null : 1500] }], [...fresh(2, { genres: ['action'], tier: 'easy', score: 28 }), ...fresh(2, { genres: ['romance'], tier: 'hard', score: 70 })], { at: Date.now() - 86_400_000 * (3 - i) })
record(app.store, [{ id: ada, name: 'Ada', times: [2000, null] }, { id: 'bot:1', name: 'Bot', times: [null, null] }], fresh(2))
await a.listen(); await b.listen()
await keep('GET /account'); await keep('GET /account/sessions'); await keep('PUT /account', { name: 'Ada L', privacy: { profile: 'everyone' } })
await keep('GET /me/stats?vs=human&trend=week'); await keep('GET /me/matches?limit=2'); const d = await keep(`GET /matches/${match}/breakdown`, undefined, a, 'GET /matches/{id}/breakdown'); d.review = '… the MatchReview you already use'; d.rewards = '… the Rewards you already use'
await keep('GET /me/iq'); await keep('GET /me/rivalries'); await keep(`GET /me/rivalries/${bob}`, undefined, a, 'GET /me/rivalries/{playerId}'); await keep('GET /me/opponents')
await keep('GET /friends'); await keep('GET /players/search?q=bob'); await keep(`GET /players/${ada}`, undefined, b, 'GET /players/{id}')
const i = await keep('POST /invites', { playerId: bob, rules: { ...duel, mode: 'rush', count: 8 }, source: 'friend' }); await keep('GET /invites', undefined, b); await keep(`POST /invites/${i.id}/accept`, {}, b, 'POST /invites/{id}/accept'); await b.event('matched')
await keep('GET /ranked'); const inv = await a.ok('GET /me/inventory'); out['GET /me/inventory (two items, new fields)'] = inv.items.filter((c: any) => c.id === 'title-old-rival' || c.unlock.by === 'level').slice(0, 2); out['GET /me/progress (weekly only)'] = { weekly: (await a.ok('GET /me/progress')).weekly }
await keep('POST /account/login', { username: 'ada', password: 'not this one' }, new Browser(app.url), 'POST /account/login (wrong)')
out['events seen by Bobby'] = b.events
a.close(); b.close(); await app.stop()
writeFileSync('docs/social-examples.json', JSON.stringify(out, null, 1) + '\n'); console.log(`${Object.keys(out).length} examples recorded`)
