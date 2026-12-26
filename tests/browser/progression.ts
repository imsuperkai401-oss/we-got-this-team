// Weekly challenges, paged history, match breakdowns, Anime IQ, rivalry and cosmetics with 25 real matches, on 390 and 320 pixel screens.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { defaultTiming } from '../../apps/server/src/config.ts'
import { startServer } from '../../apps/server/src/server.ts'
import { Browser, befriend } from '../support/api.ts'
import { fresh, record } from '../support/record.ts'

let playwright: any
try { playwright = createRequire(import.meta.url)('playwright') } catch { console.error('Playwright is not installed; progression checks were NOT run.'); process.exit(3) }
const shots = resolve('data/screens'); mkdirSync(shots, { recursive: true })
const app = await startServer({ host: '127.0.0.1', port: 0, database: ':memory:', production: false, password: null, fixtures: true, drafts: false, origins: [], trustProxy: false, maxRooms: 10, webRoot: resolve('apps/web/public'), timing: defaultTiming })
const url = `http://127.0.0.1:${app.port}`, browser = await playwright.chromium.launch(), bob = new Browser(url), ada = new Browser(url), B = await bob.join('bobby'), A = await ada.join('ada'), problems: string[] = []
await befriend(ada, A.id, bob, B.id); await bob.listen()
const now = Date.now(), genres = ['action', 'romance', 'sports', 'mystery'], tiers = ['easy', 'medium', 'hard'] as const
for (let i = 0; i < 25; i++) record(app.store, [{ id: A.id, name: 'ada', times: Array.from({ length: 8 }, (_, n) => (n + i) % 3 ? 2500 + n * 300 : null) }, { id: i % 5 ? B.id : 'bot:1', name: i % 5 ? 'bobby' : 'Hard bot', times: Array.from({ length: 8 }, (_, n) => n % 2 ? 3000 : null) }], genres.flatMap((g, k) => fresh(2, { genres: [g], tier: tiers[k % 3], score: [25, 48, 70][k % 3] })), { at: now - (25 - i) * 60_000 })
try {
  const progress = await ada.ok('GET /me/progress'), inventory = await ada.ok('GET /me/inventory'), iq = await ada.ok('GET /me/iq')
  for (const width of [390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } }); await context.addCookies([{ name: 'aniq_session', value: ada.cookie.split('=')[1]!, url }])
    const p = await context.newPage(); p.setDefaultTimeout(8_000); p.on('pageerror', (e: Error) => problems.push(e.message)); await p.goto(url)
    const shot = async (name: string) => { await p.waitForTimeout(300); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} is wider than ${width}`); await p.screenshot({ path: `${shots}/${name}-${width}.png`, fullPage: true }) }
    const nav = (name: string) => p.locator('nav').getByRole('button', { name }).click()
    await nav('Profile'); const badge = p.locator('.wardrobe', { hasText: 'Badge' }); await badge.locator('summary').click()
    // A locked badge shows its rarity, what it takes and how far along the player is, and cannot be saved.
    const locked = inventory.items.find((c: any) => c.id === 'badge-weekly-10'); assert.equal(locked.owned, false); await badge.getByRole('button', { name: /^Steady Hand/ }).click()
    const info = await badge.locator('.gear-info').innerText(); assert.match(info, /epic/i); assert.ok(info.includes(locked.requirement) && info.includes(`${locked.progress.have} / ${locked.progress.goal}`), info); await shot('cosmetics'); assert.ok(await p.getByRole('button', { name: 'Save profile' }).isDisabled()); await p.getByRole('button', { name: 'Clear locked previews' }).click(); await p.getByRole('button', { name: 'Save profile' }).and(p.locator(':enabled')).waitFor()
    await p.getByRole('button', { name: 'Friends & rivals' }).click(); await p.getByRole('button', { name: /^Rivalry with/ }).waitFor(); await shot('friends'); await p.getByRole('button', { name: /^Rivalry with/ }).click(); await p.getByText('Recent duels').waitFor(); await p.getByRole('button', { name: 'Challenge', exact: true }).waitFor(); await shot('rivalry')
    await nav('Profile'); await p.getByRole('button', { name: 'Account', exact: true }).click(); await p.getByText('@ada').waitFor(); await shot('account')
    await nav('Stats'); assert.equal(await p.locator('[data-iq]').innerText(), String(iq.value)); assert.match(await p.locator('.iq-plate').innerText(), new RegExp(`${iq.provisional ? 'provisional' : 'settled'}[^]*${iq.low}–${iq.high}`, 'i'))
    await p.locator('summary', { hasText: 'Weekly challenges' }).click(); for (const c of progress.weekly.challenges) await p.locator('.challenge-line', { hasText: c.name }).getByText(c.done ? 'Complete' : `${c.progress} / ${c.goal}`).waitFor()
    assert.equal(await p.locator('.history-entry').count(), 20); await p.locator('.history-entry').first().click(); await p.locator('.duel-slices').first().waitFor(); assert.match(await p.locator('.duel-detail').innerText(), /Match rewards/); await shot('stats')
    await p.getByRole('button', { name: 'Load older matches' }).click(); await p.waitForFunction(() => document.querySelectorAll('.history-entry').length === 25); assert.equal(await p.getByRole('button', { name: 'Load older matches' }).count(), 0)
    await context.close()
  }
  assert.deepEqual(problems, []); console.log('ok    weekly challenges, breakdowns, paging, Anime IQ, rivalry and cosmetics passed on 390 and 320 pixel screens')
} finally { bob.close(); await browser.close(); await app.stop() }
