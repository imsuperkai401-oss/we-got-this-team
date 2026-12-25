// Genre statistics, older matches and other queues on screen, from the real server's own records.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { defaultTiming } from '../../apps/server/src/config.ts'
import { startServer } from '../../apps/server/src/server.ts'
import { Store } from '../../apps/server/src/store.ts'

let playwright: any
try { playwright = createRequire(import.meta.url)('playwright') } catch { console.error('Playwright is not installed; activity checks were NOT run.'); process.exit(3) }
const shots = resolve('data/screens'); mkdirSync(shots, { recursive: true })
const app = await startServer({ host: '127.0.0.1', port: 0, database: ':memory:', production: false, password: null, fixtures: true, drafts: false, origins: [], trustProxy: false, maxRooms: 10, webRoot: resolve('apps/web/public'), timing: defaultTiming })
const store = (app.hub as any).store as Store, browser = await playwright.chromium.launch(), problems: string[] = []
const open = async () => {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(); page.setDefaultTimeout(12_000); page.on('pageerror', (e: Error) => problems.push(e.message))
  await page.goto(`http://127.0.0.1:${app.port}`); await page.locator('.menu').waitFor(); return page
}
const fits = async (page: any, name: string) => { assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} is wider than the screen`); await page.screenshot({ path: `${shots}/${name}.png` }) }
try {
  const p = await open(); await p.getByRole('button', { name: 'Stats', exact: true }).click(); await p.getByText('Finish a duel to start your history.').waitFor()
  const id = (await p.evaluate(() => fetch('/api/v1/me/progress').then(r => r.json()))).playerId, now = Date.now()
  for (let i = 1; i <= 42; i++) (store as any).run('INSERT INTO history VALUES(?,?,?,?,NULL)', id, `m${i}`, now - i * 60_000, JSON.stringify({ matchId: `m${i}`, finishedAt: now - i * 60_000, mode: 'rush', result: 'win', score: i, rival: { id: 'x', name: `Rival ${i}`, score: 0, bot: false }, answered: 8, correct: 8, averageMs: 900, fastestMs: 500, xp: 10 }))
  store.saveProfile(id, { ...store.profile(id), genres: { action: { answered: 10, correct: 5, ms: 10_000 }, 'slice-of-life': { answered: 4, correct: 4, ms: 12_000 }, drama: { answered: 2, correct: 0, ms: 0 } } })
  await p.getByRole('button', { name: 'Play', exact: true }).click(); await p.getByRole('button', { name: 'Stats', exact: true }).click()
  const rows = p.locator('.history-entry'), older = p.getByRole('button', { name: 'Load older matches' }); await older.waitFor(); assert.equal(await rows.count(), 20)
  await p.route('**/me/history*', (r: any) => r.abort()); await older.click(); await p.getByText('Couldn’t load matches').waitFor(); assert.equal(await rows.count(), 20, 'a failed page keeps what was shown'); await p.unroute('**/me/history*')
  await p.getByRole('button', { name: 'Retry history' }).click(); await p.getByText('Rival 40').waitFor(); await older.click(); await p.getByText('Rival 42').waitFor(); assert.equal(await older.count(), 0)
  assert.deepEqual(await rows.locator('b').allTextContents(), Array.from({ length: 42 }, (_, i) => `${i + 1}  / 0`), 'every match once, newest first')
  await p.locator('.genres summary').click(); const names = () => p.locator('.genre > .row:first-child b:first-child').allTextContents(), sort = p.getByLabel('Sort genres')
  assert.deepEqual(await names(), ['action', 'slice of life', 'drama']); await sort.selectOption('accuracy'); assert.deepEqual(await names(), ['slice of life', 'action', 'drama']); await sort.selectOption('speed'); assert.deepEqual(await names(), ['action', 'slice of life', 'drama'])
  assert.match(await p.locator('.genre').first().textContent(), /50%.*5 \/ 10 correct.*2\.000s avg/); await fits(p, 'genres-phone')

  // One player waits in Survival; a Visual Rush player sees that, and stops seeing it after they leave.
  const s = await open(); await s.evaluate(() => { localStorage.setItem('aniq1', JSON.stringify({ ...JSON.parse(localStorage.getItem('aniq1') ?? '{}'), mode: 'survival' })) }); await s.reload()
  for (const x of [s, p]) { if (x === p) await x.getByRole('button', { name: 'Play', exact: true }).click(); await x.getByRole('button', { name: /Find a rival/ }).click(); await x.getByText('Finding a rival').waitFor() }
  await p.locator('.activity .row', { hasText: 'Survival' }).getByText('1 waiting').waitFor(); await fits(p, 'queue-phone')
  await s.getByRole('button', { name: 'Cancel' }).click(); await p.getByText('Waiting for a player with matching settings.').waitFor()
  await p.getByRole('button', { name: 'Cancel' }).click(); await p.locator('.menu').waitFor(); await p.waitForTimeout(1800); assert.equal(await p.locator('.search').count(), 0, 'a late reply never reopens the search')
  assert.deepEqual(problems, []); console.log('ok    42 matches in three pages with a failed load, genre sorting, and other queues passed on a phone-sized screen')
} finally { await browser.close(); await app.stop() }
