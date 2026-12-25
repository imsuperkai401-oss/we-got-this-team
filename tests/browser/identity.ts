// The password screen, the profile editor, and whether a rival sees the same identity.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { defaultTiming } from '../../apps/server/src/config.ts'
import { startServer } from '../../apps/server/src/server.ts'

let playwright: any
try { playwright = createRequire(import.meta.url)('playwright') } catch { console.error('Playwright is not installed; identity checks were NOT run.'); process.exit(3) }
const shots = resolve('data/screens'); mkdirSync(shots, { recursive: true })
const app = await startServer({ host: '127.0.0.1', port: 0, database: ':memory:', production: false, password: 'moon-castle', fixtures: true, drafts: false, origins: [], trustProxy: false, maxRooms: 10, webRoot: resolve('apps/web/public'), timing: defaultTiming })
const url = `http://127.0.0.1:${app.port}`, browser = await playwright.chromium.launch()
const fits = async (page: any, name: string) => { assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} is wider than the screen`); await page.screenshot({ path: `${shots}/${name}.png` }) }
const enter = async (path: string, viewport: { width: number; height: number }, name: string) => {
  const page = await (await browser.newContext({ viewport })).newPage(), problems: string[] = []
  page.setDefaultTimeout(10_000); page.on('pageerror', (e: Error) => problems.push(e.message)); page.on('dialog', (d: any) => d.accept())
  await page.goto(url + path); const box = page.getByLabel('Password', { exact: true })
  await box.fill('wrong'); await page.getByRole('button', { name: 'Show' }).click(); assert.equal(await box.getAttribute('type'), 'text')
  await page.getByRole('button', { name: /Enter game/ }).click(); await page.getByText('Incorrect game password').waitFor(); await fits(page, `gate-${name}`)
  await box.fill('moon-castle'); await page.getByRole('button', { name: /Enter game/ }).click(); await page.locator('header').waitFor()
  return { page, problems }
}
try {
  const a = await enter('/', { width: 390, height: 844 }, 'phone'), p = a.page
  await p.getByRole('button', { name: 'Edit player' }).click(); await p.getByLabel('Player name').fill('Wwwwwwwwwwww')
  await p.getByRole('button', { name: 'Kitsune' }).click(); await p.getByRole('button', { name: 'Mint' }).click(); await p.getByRole('button', { name: 'Orbit' }).click()
  await p.getByLabel('Player title').selectOption({ label: 'Night Owl' }); await fits(p, 'profile-phone')
  await p.setViewportSize({ width: 320, height: 640 }); await fits(p, 'profile-small'); await p.setViewportSize({ width: 390, height: 844 })
  await p.getByRole('button', { name: 'Save profile' }).click(); await p.locator('.menu').waitFor(); await p.reload(); await p.locator('header img[src="/face2.webp"]').waitFor()
  await p.getByRole('button', { name: 'Play Versus' }).click(); await p.getByRole('button', { name: 'Create room' }).click()
  const code = await p.locator('.code').textContent()
  assert.equal(await p.getByRole('button', { name: 'Edit player' }).and(p.locator(':enabled')).count(), 0, 'a profile cannot be opened from inside a room')
  const b = await enter(`/?room=${code}`, { width: 1280, height: 800 }, 'desktop')
  const seen = async (page: any, where: string) => {
    const seat = page.locator(where); await seat.locator('.portrait.ring1 img[src="/face2.webp"]').waitFor(); await seat.getByText('Night Owl').waitFor(); await seat.getByText('Wwwwwwwwwwww').waitFor()
  }
  await seen(b.page, '.panel'); await p.waitForFunction(() => document.querySelectorAll('.seat').length === 2); await fits(p, 'lobby-identity')
  for (const x of [a, b]) await x.page.getByRole('button', { name: 'Ready', exact: true }).click()
  await seen(b.page, '.scores'); await p.locator('.scores').waitFor(); await p.waitForTimeout(600); await fits(p, 'match-identity'); await fits(b.page, 'match-identity-desktop')
  await p.setViewportSize({ width: 320, height: 640 }); await fits(p, 'match-small')
  assert.deepEqual([...a.problems, ...b.problems], [])
  console.log('ok    password screen, profile editor, saved look and shared identity passed on phone-sized and desktop screens')
} finally { await browser.close(); await app.stop() }
