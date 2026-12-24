import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WebSocket } from 'ws'
import { serve } from './support/live.ts'

const json = { 'content-type': 'application/json' }
test('a private game shows nothing without the shared password', async () => {
  const app = await serve({}, { password: 'moon-castle' }), enter = (password: unknown) => fetch(`${app.url}/api/v1/enter`, { method: 'POST', headers: json, body: JSON.stringify({ password }) })
  const socket = (cookie: string) => new Promise<string>(ok => {
    const w = new WebSocket(app.url.replace('http', 'ws') + '/ws', 'aniq.v1', { headers: { cookie } })
    w.on('open', () => { w.close(); ok('open') }); w.on('unexpected-response', (_q, r) => { w.on('error', () => {}); w.terminate(); ok(String(r.statusCode)) }); w.on('error', () => {})
  })
  try {
    const hash = app.content.current.questions[0]!.presentations[0]!.stages[0]!.assetIds[0]!
    assert.ok(hash)
    const image = [...app.content.current.assets.values()][0]!.hash
    for (const path of [`/assets/${image}.webp`, '/api/v1/content', '/api/v1/catalogues/manifest', '/app.js']) assert.equal((await fetch(app.url + path)).status, 401, path)
    assert.equal((await fetch(`${app.url}/api/v1/guest`, { method: 'POST', headers: json, body: '{"name":"a","avatarId":"b"}' })).status, 401)
    const page = await fetch(`${app.url}/?room=ABCDEF`); assert.equal(page.status, 200); assert.match(await page.text(), /private game/)
    assert.equal((await fetch(`${app.url}/api/v1/health`)).status, 200)
    for (const wrong of ['moon-castlE', '', null, 5]) { const r = await enter(wrong); assert.equal(r.status, 403); assert.equal(r.headers.get('set-cookie'), null) }
    const pass = (await enter('moon-castle')).headers.get('set-cookie')!.split(';')[0]!
    assert.equal((await fetch(`${app.url}/assets/${image}.webp`, { headers: { cookie: pass } })).status, 200)
    const guest = (await fetch(`${app.url}/api/v1/guest`, { method: 'POST', headers: { ...json, cookie: pass }, body: '{"name":"a","avatarId":"b"}' })).headers.get('set-cookie')!.split(';')[0]!
    assert.equal(await socket(guest), '401'); assert.equal(await socket('aniq_pass=no; ' + guest), '401'); assert.equal(await socket(`${pass}; ${guest}`), 'open')
    for (let i = 0; i < 10; i++) await enter('guess-' + i)
    assert.equal((await enter('moon-castle')).status, 429)
  } finally { await app.stop() }
})
