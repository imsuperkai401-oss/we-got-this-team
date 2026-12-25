import assert from 'node:assert/strict'
import { request } from 'node:http'
import { test } from 'node:test'
import { ContentStore } from '../apps/server/src/content.ts'
import { startServer } from '../apps/server/src/server.ts'

test('the icon shows on the login and game pages, and opens nothing else', async () => {
  const app = await startServer({ host: '127.0.0.1', port: 0, database: ':memory:', production: false, password: 'moon-castle', fixtures: true, drafts: false, origins: [], trustProxy: false, maxRooms: 5, adminKey: null, webRoot: 'apps/web/public' } as unknown as Parameters<typeof startServer>[0], new ContentStore({ fixtures: true }))
  const url = `http://127.0.0.1:${app.port}`
  // fetch tidies up paths such as /a/../b, so odd ones are sent as they are.
  const raw = (path: string, method = 'GET') => new Promise<number>((ok, bad) => { request({ host: '127.0.0.1', port: app.port, path, method }, r => { r.resume(); ok(r.statusCode!) }).on('error', bad).end() })
  const icons = (html: string) => [...html.matchAll(/<link rel="(?:apple-touch-)?icon"[^>]*href="([^"]+)"/g)].map(m => m[1]!)
  try {
    const login = await (await fetch(url)).text(); assert.match(login, /Join a private game/)
    const entered = await fetch(`${url}/api/v1/enter`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'moon-castle' }) })
    const game = await (await fetch(url, { headers: { cookie: entered.headers.get('set-cookie')!.split(';')[0]! } })).text(); assert.doesNotMatch(game, /Join a private game/)
    assert.equal(icons(login).length, 3); assert.deepEqual(icons(game), icons(login))
    for (const path of icons(login)) {
      const r = await fetch(url + path); assert.equal(r.status, 200); assert.match(r.headers.get('content-type')!, path.endsWith('.svg') ? /svg/ : /png/); assert.ok((await r.arrayBuffer()).byteLength > 300)
    }
    for (const path of ['/lunar.css', '/moon.webp', '/app.js', '/api/v1/me', '/api/v1/catalogues/manifest', '/aniq-q-32.png/x.css', '/aniq-q-32.png%2f..%2flunar.css', '/aniq-q-64.png']) assert.equal(await raw(path), 401, path)
    assert.equal(await raw('/aniq-q.svg', 'POST'), 401)
  } finally { await app.stop() }
})
