// Accounts, friends, an invitation and statistics in real phone-sized browsers, behind the shared password.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { defaultTiming } from '../../apps/server/src/config.ts'
import { startServer } from '../../apps/server/src/server.ts'
import { fresh, record } from '../support/record.ts'

let playwright: any
try { playwright = createRequire(import.meta.url)('playwright') } catch { console.error('Playwright is not installed; social checks were NOT run.'); process.exit(3) }
const shots = resolve('data/screens'); mkdirSync(shots, { recursive: true })
const serve = (localAccounts: boolean) => startServer({ host: '127.0.0.1', port: 0, database: ':memory:', production: false, localAccounts, password: 'moon-castle', fixtures: true, drafts: false, origins: [], trustProxy: false, maxRooms: 10, webRoot: resolve('apps/web/public'), timing: defaultTiming })
const app = await serve(true), browser = await playwright.chromium.launch(), problems: string[] = []
const fits = async (page: any, name: string) => { assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} is wider than the screen`); await page.screenshot({ path: `${shots}/${name}.png` }) }
const open = async (port: number, width = 390, height = 844) => {
  const page = await (await browser.newContext({ viewport: { width, height } })).newPage()
  page.setDefaultTimeout(10_000); page.on('pageerror', (e: Error) => problems.push(e.message)); page.on('dialog', (d: any) => d.accept())
  await page.goto(`http://127.0.0.1:${port}/`); await page.getByLabel('Password', { exact: true }).fill('moon-castle'); await page.getByRole('button', { name: /Enter game/ }).click(); await page.locator('header').waitFor()
  return page
}
const tab = async (p: any, name: string, inside?: string) => { await p.locator('nav').getByRole('button', { name }).click(); if (inside) await p.locator('.panel').getByRole('button', { name: inside, exact: true }).click() }
const join = async (p: any, user: string) => {
  await tab(p, 'Profile', 'Account'); await p.getByLabel('Username').fill(user); await p.getByLabel('Password').fill(`${user} loves pocky`); await p.getByRole('button', { name: 'Make account' }).click()
  const code = await p.locator('.code').textContent(); assert.match(code, /^([A-Z2-9]{4}-){4}[A-Z2-9]{4}$/); await p.getByRole('button', { name: 'I saved it' }).click(); await p.getByText('Signed in as').waitFor(); return code as string
}
try {
  const a = await open(app.port), b = await open(app.port, 320, 640); await tab(a, 'Profile', 'Account'); await fits(a, 'account-new'); await join(a, 'ada'); await fits(a, 'account'); const code = await join(b, 'bobby'); await fits(b, 'account-small')
  await tab(a, 'Profile', 'Friends & rivals'); await a.getByLabel('Find a player').fill('bobby'); await a.getByRole('button', { name: 'Search' }).click(); await a.getByRole('button', { name: /^Add / }).click(); await a.getByText('Request sent.').waitFor()
  await tab(b, 'Profile', 'Friends & rivals'); await b.getByRole('button', { name: /^Accept / }).click(); await b.getByRole('button', { name: /^Invite / }).waitFor(); await fits(b, 'friends-small')
  await a.getByRole('button', { name: /^Invite / }).click(); await a.getByText('Invitation sent').waitFor(); await b.getByRole('alertdialog').waitFor(); await fits(b, 'invite-small'); await b.getByRole('button', { name: 'Decline' }).click(); await b.getByRole('alertdialog').waitFor({ state: 'detached' })
  await a.getByRole('button', { name: /^Invite / }).click(); await b.getByRole('button', { name: 'Accept' }).click(); for (const p of [a, b]) await p.locator('.scores').waitFor().catch(async (e: Error) => { console.log(await a.locator('body').innerText(), '\n----\n', await b.locator('body').innerText()); throw e })
  a.on('dialog', () => {}); await a.reload(); await a.locator('.scores').waitFor() // a reload during the match returns to the seat
  const id = (u: string) => app.accounts.named(u)!.player as string
  // Another phone signs in with the recovery code; the first one is signed out at once.
  const c = await open(app.port); await tab(c, 'Profile', 'Account'); await c.getByRole('button', { name: 'Forgot' }).click(); await c.getByLabel('Username').fill('bobby'); await c.getByLabel('Recovery code').fill(code.toLowerCase()); await c.getByLabel('New password').fill('a much better one'); await c.getByRole('button', { name: 'Reset password' }).click(); await c.getByRole('button', { name: 'I saved it' }).click(); await c.getByText('@bobby').waitFor()
  for (let i = 0; i < 8; i++) record(app.store, [{ id: id('ada'), name: 'ada', times: Array(10).fill(3000).map((t, n) => n % 3 ? t : null) }, { id: id('bobby'), name: 'bobby', times: Array(10).fill(null) }], fresh(10, { genres: ['action'] }))
  await tab(c, 'Profile', 'Friends & rivals'); await c.getByRole('button', { name: /^Rivalry with/ }).click(); await c.getByText(/^You 0 – \d/).waitFor(); await fits(c, 'rivalry'); await tab(c, 'Stats'); await c.getByRole('heading', { name: 'Anime IQ' }).waitFor(); await c.locator('[data-iq]').filter({ hasText: /\d/ }).waitFor(); await fits(c, 'stats-iq')
  await tab(c, 'Profile', 'Account'); await c.getByRole('button', { name: 'Sign out', exact: true }).last().click(); await c.getByRole('button', { name: 'Make account' }).waitFor()
  await c.reload(); await c.locator('header').waitFor(); await tab(c, 'Profile', 'Account'); await c.getByRole('button', { name: 'Make account' }).waitFor()
  // Without permanent storage the page says so, and the game is unchanged.
  const other = await serve(false); try { const d = await open(other.port); await tab(d, 'Profile', 'Account'); await d.getByText('Accounts are not switched on yet').waitFor(); await fits(d, 'account-off') } finally { await other.stop() }
  assert.deepEqual(problems, []); console.log('Social browser checks passed')
} finally { await browser.close(); await app.stop() }
