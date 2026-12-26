// The awkward moments of the social screens: a first visit, a phone with a wrong clock, and closing the recovery code by accident.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { defaultTiming } from '../../apps/server/src/config.ts'
import { startServer } from '../../apps/server/src/server.ts'
import { Browser, befriend } from '../support/api.ts'

let playwright: any
try { playwright = createRequire(import.meta.url)('playwright') } catch { console.error('Playwright is not installed; these checks were NOT run.'); process.exit(3) }
const app = await startServer({ host: '127.0.0.1', port: 0, database: ':memory:', production: false, password: null, fixtures: true, drafts: false, origins: [], trustProxy: false, maxRooms: 10, webRoot: resolve('apps/web/public'), timing: defaultTiming })
const url = `http://127.0.0.1:${app.port}`, browser = await playwright.chromium.launch(), failed: string[] = []
const open = async (clock = 0) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } }), page = await context.newPage(); page.setDefaultTimeout(6_000); page.on('pageerror', (e: Error) => failed.push(e.message)); page.on('dialog', (d: any) => d.accept())
  if (clock) await page.addInitScript((ms: number) => { const now = Date.now.bind(Date); Date.now = () => now() + ms }, clock)
  await page.goto(url); await page.locator('header').waitFor(); return page
}
const check = async (name: string, run: () => Promise<void>) => { try { await run(); console.log('ok   ', name) } catch (e) { failed.push(name); console.log('FAIL ', name, String(e).split('\n')[0]) } }
const people = () => app.store.one('SELECT COUNT(*) n FROM players')!.n as number
await check('a first visit to Stats and Friends shows no error, and makes one guest', async () => {
  const p = await open(), before = people(); await p.locator('nav').getByRole('button', { name: 'Stats' }).click(); await p.getByText('No range yet').waitFor(); await p.waitForTimeout(400); assert.equal(await p.getByRole('alert').count(), 0); assert.equal(people() - before, 1)
  const q = await open(), then = people(); await q.locator('nav').getByRole('button', { name: 'Profile' }).click(); await q.getByRole('button', { name: 'Friends & rivals' }).click(); await q.getByText('Friends need a free account').waitFor(); await q.waitForTimeout(400); assert.equal(await q.getByRole('button', { name: 'Retry' }).count(), 0); assert.equal(people() - then, 1)
})
const bob = new Browser(url), b = await bob.join('bobby')
for (const minutes of [5, -5]) await check(`an invitation shows about a minute on a phone ${minutes} minutes off`, async () => {
  const user = `ada${minutes > 0 ? 'fast' : 'slow'}`, p = await open(minutes * 60_000), api = new Browser(url), a = await api.join(user); await befriend(api, a.id, bob, b.id)
  await p.locator('nav').getByRole('button', { name: 'Profile' }).click(); await p.getByRole('button', { name: 'Account', exact: true }).click(); await p.getByRole('button', { name: 'Sign in' }).first().click(); await p.getByLabel('Username').fill(user); await p.getByLabel('Password').fill(a.password); await p.locator('form').getByRole('button', { name: 'Sign in' }).click(); await p.getByText('@' + user).waitFor()
  await bob.ok('POST /guest', { name: 'Bobby', avatarId: 'fox' }); await bob.listen(); await p.waitForTimeout(300); await bob.ok('POST /invites', { playerId: a.id, rules: { mode: 'rush', difficulty: 'mixed', count: 8, capacity: 2, genres: [], categories: [], hints: true, boss: false } })
  const box = p.getByRole('alertdialog'); await box.waitFor(); const left = Number(/(\d+)s/.exec(await box.innerText())![1]); assert.ok(left > 50 && left <= 61, `${left} s`); await box.getByRole('button', { name: 'Decline' }).click(); await box.waitFor({ state: 'detached' })
})
await check('the recovery code stays until it is confirmed', async () => {
  const p = await open(); await p.locator('nav').getByRole('button', { name: 'Profile' }).click(); await p.getByRole('button', { name: 'Account', exact: true }).click(); await p.getByLabel('Username').fill('cyd_one'); await p.getByLabel('Password').fill('cyd loves mochi'); await p.getByRole('button', { name: 'Make account' }).click()
  await p.locator('.code').waitFor(); for (let i = 0; i < 4; i++) { await p.keyboard.press('Escape'); assert.ok(await p.locator('.code').isVisible()); await p.waitForTimeout(80) }
  await p.evaluate(() => document.querySelector('dialog')!.close()); await p.locator('.code').waitFor() // as a repeated Back gesture does
  await p.getByRole('button', { name: 'I saved it' }).click(); await p.getByText('@cyd_one').waitFor()
})
bob.close(); await browser.close(); await app.stop()
if (failed.length) { console.error('Failed:', failed); process.exit(1) }
