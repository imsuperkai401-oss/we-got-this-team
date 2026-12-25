// Profile, equipment, rewards, statistics and history on screen, checked against what the server holds.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { defaultTiming } from '../../apps/server/src/config.ts'
import { ContentStore } from '../../apps/server/src/content.ts'
import { startServer } from '../../apps/server/src/server.ts'

let playwright: any
try { playwright = createRequire(import.meta.url)('playwright') } catch { console.error('Playwright is not installed; release checks were NOT run.'); process.exit(3) }
const shots = resolve('data/screens'); mkdirSync(shots, { recursive: true })
const serve = (port = 0) => startServer({ host: '127.0.0.1', port, database: ':memory:', production: false, password: null, saveKey: 'release-test', fixtures: true, drafts: false, origins: [], trustProxy: false, maxRooms: 10, webRoot: resolve('apps/web/public'), timing: { ...defaultTiming, revealMs: 700, leadMs: 700 } })
const bundle = new ContentStore({ fixtures: true }).current
const answers = new Map(bundle.questions.flatMap(q => q.presentations.flatMap(p => p.stages.flatMap(s => s.assetIds.map(a => [bundle.assets.get(a)!.hash, q.answer] as const)))))
let app = await serve(); const url = `http://127.0.0.1:${app.port}`, port = app.port, browser = await playwright.chromium.launch()
type P = { page: any; problems: string[] }
const open = async (viewport: { width: number; height: number }, path = ''): Promise<P> => {
  const page = await (await browser.newContext({ viewport })).newPage(), problems: string[] = []
  page.setDefaultTimeout(12_000); page.on('pageerror', (e: Error) => problems.push(e.message)); page.on('console', (m: any) => { if (m.type() === 'error') problems.push(m.text()) })
  await page.goto(url + path); await page.locator('header').waitFor(); return { page, problems }
}
const api = (p: P, path: string) => p.page.evaluate((x: string) => fetch(x).then(r => r.json()), '/api/v1/' + path)
const fits = async (p: P, name: string) => { assert.ok(await p.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} is wider than the screen`); await p.page.screenshot({ path: `${shots}/${name}.png` }) }
const profile = async (p: P, face: string, extra = async () => {}) => {
  await p.page.getByRole('button', { name: 'Edit player' }).click(); await p.page.getByText('Badge', { exact: false }).first().waitFor()
  await p.page.getByRole('button', { name: face, exact: true }).click(); await extra(); await p.page.getByRole('button', { name: 'Save profile' }).click(); await p.page.locator('.menu').waitFor()
}
try {
  const a = await open({ width: 390, height: 844 })
  // Each newer portrait is stored as an owned avatar, together with the look that rivals see.
  for (const [i, face] of ['Nova', 'Wave', 'Ink', 'Sol'].entries()) {
    await profile(a, face); assert.equal((await api(a, 'me/inventory')).equipped.avatar, `avatar-${6 + i}`); await a.page.locator(`header img[src="/f${i}.webp"]`).waitFor()
  }
  await profile(a, 'Sol', async () => { await a.page.getByLabel('Player title').selectOption({ label: 'Night Owl' }); await a.page.getByRole('button', { name: 'Pulse' }).click() })
  const worn = (await api(a, 'me/inventory')).equipped; assert.deepEqual([worn.title, worn.frame], ['title-2', 'frame-2'], 'starter title and frame reach the server too')
  // Locked gear can be looked at, never saved.
  await a.page.getByRole('button', { name: 'Edit player' }).click(); await a.page.locator('summary', { hasText: 'Banner' }).click(); await a.page.getByRole('button', { name: 'Silver Tide · Preview' }).click()
  assert.ok(await a.page.getByRole('button', { name: 'Save profile' }).isDisabled()); await fits(a, 'gear-locked'); await a.page.getByRole('button', { name: 'Moonrise' }).click(); await a.page.getByRole('button', { name: 'Save profile' }).click(); await a.page.locator('.menu').waitFor()

  await a.page.getByRole('button', { name: 'Play Versus' }).click(); await a.page.getByRole('button', { name: 'Create room' }).click()
  const code = await a.page.locator('.code').textContent(), b = await open({ width: 1280, height: 800 }, `/?room=${code}`)
  for (const x of [a, b]) await x.page.getByRole('button', { name: 'Ready', exact: true }).click()
  await b.page.locator('.versus img[src="/f3.webp"]').waitFor(); assert.equal(await a.page.locator('.versus .player-card').count(), 2)
  let last = '', keyboard = false
  for (let n = 1; n <= 8; n++) {
    for (const x of [a, b]) await x.page.waitForFunction((n: string) => document.querySelector('.row small')?.textContent?.includes(`${n} of`) && /^\d/.test(document.querySelector('.clock')?.textContent ?? '') && !document.querySelector('.away'), String(n).padStart(2, '0'))
    const hash = /([0-9a-f]{32})/.exec((await a.page.locator('.shot img').first().getAttribute('src'))!)![1]!, text = answers.get(hash)!; assert.notEqual(hash, last); last = hash
    if (!keyboard) { // the room left above a phone keyboard
      keyboard = true; await a.page.setViewportSize({ width: 390, height: 400 }); await a.page.getByRole('combobox').fill(text.slice(0, 4)); await a.page.getByRole('option').first().waitFor()
      for (const where of ['.frame.pic', '.clock', '[role=combobox]', '[role=option]']) { const r = await a.page.locator(where).first().boundingBox(); assert.ok(r && r.y >= 0 && r.y + r.height <= 401, `${where} is visible above the keyboard`) }
      await fits(a, 'duel-keyboard'); await a.page.setViewportSize({ width: 390, height: 844 })
    }
    await a.page.getByRole('combobox').fill(text); await a.page.getByRole('option').filter({ hasText: text }).first().click(); await b.page.getByRole('button', { name: 'Pass' }).click()
  }
  await a.page.getByRole('heading', { name: 'Victory' }).waitFor(); await b.page.getByRole('heading', { name: /wins$/ }).waitFor(); await a.page.locator('.prize').waitFor()
  const { matches: [match] } = await api(a, 'me/history?limit=1'), prize = await api(a, `matches/${match.matchId}/rewards`)
  assert.ok((await a.page.locator('.prize summary').textContent()).includes(`+${prize.xp} XP`)); await a.page.locator('.prize summary').click(); assert.equal(await a.page.locator('.prize .row').count(), prize.lines.length)
  assert.ok((await a.page.locator('.metrics').textContent()).includes('100%')); assert.equal(await a.page.locator('.review summary').count(), 8)
  await a.page.waitForTimeout(600); assert.match(await a.page.locator('.result h2').textContent(), new RegExp(`^${match.score} vs ${match.rival.score}$`)); await fits(a, 'results-rewards'); await fits(b, 'results-desktop')
  assert.equal(await b.page.locator('.prize summary').textContent().catch(() => null).then((t: string | null) => /\+0 XP/.test(t ?? '+0 XP')), true, 'passing everything earns nothing')

  await a.page.getByRole('button', { name: 'Home' }).click(); await a.page.getByRole('button', { name: 'Stats', exact: true }).click(); await a.page.getByText(/Rush · win · /).waitFor()
  const p = await api(a, 'me/progress'); for (const t of [`Level ${p.level.level}`, `${p.level.xp} XP`, '1 / 0 / 0']) await a.page.getByText(t).first().waitFor(); await fits(a, 'stats-phone')
  // An earned badge can be worn, and all of it returns after the server loses its disk.
  await profile(a, 'Nova', async () => { await a.page.locator('summary', { hasText: 'Badge' }).click(); await a.page.getByRole('button', { name: 'First Light', exact: true }).click() })
  const before = await api(a, 'me/progress'); assert.deepEqual([before.equipped.badge, before.equipped.avatar], ['badge-first-win', 'avatar-6'])
  assert.deepEqual(a.problems, []); await app.stop(); app = await serve(port)
  await a.page.reload(); await a.page.getByRole('button', { name: 'Stats', exact: true }).click(); await a.page.getByText(/Rush · win · /).waitFor(); assert.deepEqual(await api(a, 'me/progress'), before)
  assert.deepEqual([...a.problems, ...b.problems].filter(x => !/WebSocket|Failed to load/.test(x)), [], 'nothing beyond the refused connections while the server was down')
  console.log('ok    four new portraits, equipment, locked gear, keyboard layout, rewards, review, stats, history and restoring a wiped server passed')
} finally { await browser.close(); await app.stop() }
