// Connecting Images with the installed anime pictures: two people on touch screens, a bot match, and a slow connection.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { defaultTiming } from '../../apps/server/src/config.ts'
import { ContentStore } from '../../apps/server/src/content.ts'
import { planDeck } from '../../apps/server/src/deck.ts'
import { duel } from '../../packages/contracts/index.ts'
import { startServer } from '../../apps/server/src/server.ts'

const playwright = createRequire(import.meta.url)('playwright'), shots = resolve('data/screens'); mkdirSync(shots, { recursive: true })
const content = new ContentStore({ drafts: true })
if (content.current.questions.length < 100) { console.log('SKIPPED: run npm run content:friends first'); process.exit(0) }
const config = { host: '127.0.0.1', port: 0, database: ':memory:', production: false, password: null, fixtures: false, drafts: true, origins: [], trustProxy: false, maxRooms: 20, webRoot: resolve('apps/web/public') }
const browser = await playwright.chromium.launch(), serve = (timing: object) => startServer({ ...config, timing: { ...defaultTiming, ...timing } }, content)
type App = Awaited<ReturnType<typeof serve>>
type P = { page: any; problems: string[]; id: string; cdp: any }
const open = async (app: App, viewport: { width: number; height: number }, path = '', slow = false): Promise<P> => {
  const context = await browser.newContext({ viewport, isMobile: viewport.width < 600, hasTouch: true }), page = await context.newPage(), problems: string[] = [], cdp = await context.newCDPSession(page)
  page.setDefaultTimeout(20_000); page.on('pageerror', (e: Error) => problems.push(e.message)); page.on('console', (m: any) => { if (m.type() === 'error') problems.push(m.text()) })
  if (slow) { await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 187_500, uploadThroughput: 187_500 }) }
  await page.addInitScript(() => { if (!localStorage.getItem('aniq1')) localStorage.setItem('aniq1', JSON.stringify({ mode: 'connect' })) })
  await page.goto(`http://127.0.0.1:${app.port}/${path}`); await page.locator('header').waitFor(); return { page, problems, id: '', cdp }
}
const started = (p: P, n: number) => p.page.waitForFunction((n: string) => document.querySelector('.game small')?.textContent?.includes(`${n} of`) && /^\d+\.\d{3}s/.test(document.querySelector('.clock')?.textContent ?? '') && !document.querySelector('.away'), String(n).padStart(2, '0'))
/** The server's own solution, read in this process. No page can ask for it. */
const board = async (app: App, p: P) => {
  p.id ||= (await p.page.evaluate(() => fetch('/api/v1/me/progress').then(r => r.json()))).playerId
  const room = (app.hub as any).roomOf(p.id), links: string[] = room.solutionLinks(p.id), q = room.view().question
  return { links: links.map(l => q.assets.findIndex((a: any) => a.id === l) as number), title: room.match.live.card.question.answer as string, id: room.solution(p.id) as string, q, room }
}
const tiles = (p: P) => p.page.locator('.link-grid button')
const guess = async (p: P, b: { title: string; id: string }) => {
  await p.page.getByRole('combobox').fill(b.title); const detail = content.current.catalogues.anime!.entries.find(e => e.id === b.id)!.detail ?? ''
  await p.page.getByRole('option').filter({ hasText: b.title }).filter({ hasText: detail }).first().click()
}
const checks: Record<string, () => Promise<string>> = {
  async 'board quality'() {
    const b = content.current, shape = (id: string) => { const a = b.assets.get(id)!; return a.width / a.height > 1.55 }; let boards = 0
    for (let i = 0; i < 40; i++) for (const c of planDeck({ bundle: b, rules: { ...duel, mode: 'connect' }, excluded: new Set(), seed: `q${i}` }).cards) {
      boards++; const ids = c.presentation.stages[0]!.assetIds, rows = [0, 3, 6].map(s => ids.slice(s, s + 3)), shows = rows.map(r => r.map(x => b.assets.get(x)!.animeId))
      assert.deepEqual(shows[0]!.filter(x => shows.every(r => r.includes(x))), [c.question.animeId], 'one solution')
      assert.ok(!rows.every((r, n) => r.filter(x => shape(x) === shape(c.links![n]!)).length === 1), `${c.question.answer} could be found from black bars alone`)
    }
    return `${boards} real boards have one solution, and none is given away by picture shape`
  },
  async 'two players'() {
    const app = await serve({ leadMs: 500, revealMs: 1500 })
    try {
      const a = await open(app, { width: 390, height: 844 }); await a.page.getByRole('button', { name: 'Play Versus' }).click(); await a.page.getByRole('button', { name: 'Create room' }).click()
      const code = await a.page.locator('.code').textContent(), b = await open(app, { width: 1280, height: 800 }, `?room=${code}`)
      for (const x of [a, b]) await x.page.getByRole('button', { name: 'Ready', exact: true }).click()
      const seen = new Set<string>()
      for (let n = 1; n <= 8; n++) {
        await Promise.all([started(a, n), started(b, n)]); const s = await board(app, a), grid = tiles(a); assert.equal(await grid.count(), 9)
        for (const x of [a, b]) assert.ok(await x.page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('.link-grid img')].every(i => i.complete && i.naturalWidth > 0)), 'all nine pictures are up when the clock starts')
        for (const x of s.q.assets) { assert.ok(!seen.has(x.hash), 'no picture comes back in a match'); seen.add(x.hash) }
        assert.ok(!JSON.stringify(s.room.view()).includes('links'), 'the solution is not sent early')
        assert.equal(s.q.durationMs, 25_000)
        assert.ok(await a.page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('.link-grid img')].every(i => i.currentSrc.includes('/480.webp') && i.naturalWidth <= 480)), 'tiles use the small pictures')
        if (n === 1) {
          const full = (p: P) => p.page.evaluate(() => performance.getEntriesByType('resource').filter(r => /\/assets\/[0-9a-f]{32}\.webp$/.test(r.name)).length)
          assert.equal(await full(a), 0, 'no full-size picture is fetched for a board')
          const box = await grid.nth(s.links[0]!).boundingBox(), at = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 } // hold to enlarge
          await a.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] }); await a.page.waitForTimeout(600); await a.page.screenshot({ path: `${shots}/connect-hold.png` })
          const wide = await a.page.evaluate(() => { const b = document.querySelector('.link-grid button.held'); return b ? parseFloat(getComputedStyle(b, '::after').width) : 0 }); assert.ok(wide > 300, 'holding shows the picture across the board'); assert.equal(await full(a), 1, 'only the held picture loads at full size')
          await a.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await a.page.waitForTimeout(100); assert.equal(await a.page.locator('.link-grid [aria-pressed=true]').count(), 0, 'holding does not pick'); assert.equal(await a.page.locator('.held').count(), 0, 'letting go closes it')
          await guess(a, s); await a.page.getByText('Pick one picture in each row').waitFor()
          const wrong = s.links[2]! % 3 === 0 ? s.links[2]! + 1 : s.links[2]! - 1
          await grid.nth(s.links[0]!).tap(); await grid.nth(s.links[1]!).tap(); await grid.nth(wrong).tap(); await a.page.getByText('3 picked').waitFor(); await a.page.screenshot({ path: `${shots}/connect-phone.png` })
          await guess(a, s); await a.page.getByText(/Try again/).waitFor(); assert.equal(await a.page.getByRole('combobox').inputValue(), s.title, 'the title stays for the next try'); assert.ok(!(await b.page.locator('.game').textContent()).includes('Locked'), 'a wrong try stays private')
          await grid.nth(s.links[2]!).tap(); assert.equal(await a.page.locator('.link-grid [aria-pressed=true]').count(), 3, 'one pick per row')
          await a.page.setViewportSize({ width: 390, height: 400 }); await a.page.getByRole('combobox').fill(s.title.slice(0, 5)); await a.page.waitForTimeout(150)
          for (const where of ['.link-grid', '.clock', '[role=combobox]']) { const r = await a.page.locator(where).boundingBox(); assert.ok(r && r.y >= 0 && r.y + r.height <= 401, `${where} stays above the keyboard`) }
          await a.page.screenshot({ path: `${shots}/connect-keyboard.png` }); await a.page.setViewportSize({ width: 390, height: 844 })
        } else for (const i of s.links) await grid.nth(i).tap()
        await guess(a, s); await a.page.getByText(/Locked · \+\d+/).waitFor()
        if (n === 1) { await tiles(b).nth(4).focus(); await b.page.keyboard.down('z'); assert.equal(await b.page.locator('.held').count(), 1, 'Z enlarges'); await b.page.keyboard.up('z'); assert.equal(await b.page.locator('.held').count(), 0); assert.equal(await b.page.locator('.link-grid [aria-pressed=true]').count(), 0) }
        if (n % 2) await b.page.getByRole('button', { name: 'Pass' }).click(); else { for (const i of s.links) await tiles(b).nth(i).click(); await guess(b, s) }
        for (const x of [a, b]) { await x.page.locator('.game h1', { hasText: s.title }).waitFor(); assert.deepEqual(await x.page.locator('.link-grid button').evaluateAll((all: Element[]) => all.flatMap((e, i) => e.getAttribute('aria-pressed') === 'true' ? [i] : [])), s.links, 'both players see the real link') }
        if (n === 1) { await b.page.screenshot({ path: `${shots}/connect-reveal-desktop.png` }) }
      }
      await a.page.getByRole('heading', { name: 'Victory' }).waitFor(); const first = a.page.locator('.review details').first(); await first.locator('summary').click(); assert.equal(await first.locator('> img').count(), 3, 'the review shows the three linked pictures')
      assert.deepEqual([...a.problems, ...b.problems], []); assert.equal(seen.size, 72)
      return '8 boards of real pictures, 72 different pictures; a wrong tile, a missing tile, holding, retry, reveal and review all behaved'
    } finally { await app.stop() }
  },
  async 'against the Hard bot'() {
    const app = await serve({ leadMs: 200, revealMs: 200, connectMs: 3000 })
    try {
      const p = await open(app, { width: 320, height: 640 }); await p.page.getByRole('button', { name: 'Play a Bot' }).click(); await p.page.getByRole('button', { name: /^Hard/ }).click()
      await started(p, 1); assert.ok(await p.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await p.page.screenshot({ path: `${shots}/connect-small.png` })
      await p.page.getByRole('heading', { name: 'Hard bot wins' }).waitFor({ timeout: 50_000 }); assert.deepEqual(p.problems, []); return `the bot solves boards by the same rules (${await p.page.locator('.result h2').textContent()})`
    } finally { await app.stop() }
  },
  async 'weak phone'() {
    // Low-end mode, a small script memory and a processor six times slower.
    const weak = await playwright.chromium.launch({ args: ['--enable-low-end-device-mode', '--js-flags=--max-old-space-size=64'] }), app = await serve({ leadMs: 300, revealMs: 600 })
    try {
      const page = await (await weak.newContext({ viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true })).newPage(), cdp = await page.context().newCDPSession(page), problems: string[] = []; let crashed = false
      page.on('crash', () => { crashed = true }); page.on('pageerror', (e: Error) => problems.push(e.message)); page.setDefaultTimeout(30_000)
      await page.addInitScript(() => localStorage.setItem('aniq1', JSON.stringify({ mode: 'connect' }))); await page.goto(`http://127.0.0.1:${app.port}/`); await page.locator('header').waitFor(); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
      await page.getByRole('button', { name: 'Play a Bot' }).click(); await page.getByRole('button', { name: /^Easy/ }).click(); let most = 0
      for (let n = 1; n <= 8; n++) {
        await started({ page, problems, id: '', cdp }, n); assert.ok(await page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('.link-grid img')].every(i => i.complete && i.naturalWidth > 0)), 'every picture is decoded before the clock runs')
        most = Math.max(most, await page.evaluate(() => (performance as any).memory.usedJSHeapSize)); await page.getByRole('button', { name: 'Pass' }).click(); await page.locator('.link-grid button:disabled').first().waitFor()
      }
      assert.ok(!crashed); assert.deepEqual(problems, []); assert.ok(most < 48e6); return `8 boards on a phone six times slower; script memory peaked at ${Math.round(most / 1e6)} MB`
    } finally { await weak.close(); await app.stop() }
  },
  async 'setup screen for a first visitor'() {
    const app = await serve({ leadMs: 300, revealMs: 600 })
    try {
      const p = await open(app, { width: 390, height: 844 }), prefs = async (o: object, page = 'Play a Bot') => { await p.page.evaluate((o: object) => localStorage.setItem('aniq1', JSON.stringify(o)), o); await p.page.goto(`http://127.0.0.1:${app.port}/?${Math.random()}`); await p.page.addInitScript((o: string) => localStorage.setItem('aniq1', o), JSON.stringify(o)); await p.page.reload(); await p.page.getByRole('button', { name: page }).click() }
      await prefs({ mode: 'focus', series: 'one-piece', difficulty: 'hard' })
      await p.page.getByText('Only 7 of 8 pictures are available on Hard.').first().waitFor(); assert.equal(await p.page.getByRole('button', { name: 'Character difficulty hard' }).textContent(), 'hard7')
      await p.page.screenshot({ path: `${shots}/focus-setup.png` })
      const other = p.page.getByRole('button', { name: /^Choose medium/ }); await other.waitFor(); assert.equal(await p.page.getByRole('button', { name: 'Character difficulty hard' }).getAttribute('aria-pressed'), 'true', 'nothing changes by itself')
      await p.page.getByRole('button', { name: /^Easy/ }).click(); await started(p, 1); assert.match(await p.page.locator('.game small').first().textContent(), /07/, 'a seven-question match')
      const live = [...(app.hub as any).rooms.values()][0], cards = live.match.deck; assert.equal(cards.length, 7); assert.ok(cards.every((c: any) => c.question.tier === 'hard' && c.question.animeId === 'one-piece')); assert.equal(new Set(cards.map((c: any) => c.question.answer)).size, 7)
      assert.deepEqual(p.problems, []); return 'One Piece Hard: 7 offered, 7 dealt, Medium suggested but never chosen for the player'
    } finally { await app.stop() }
  },
  async 'DNA clues keep their masks'() {
    const app = await serve({ leadMs: 300, revealMs: 600 })
    try {
      const p = await open(app, { width: 390, height: 844 }); await p.page.addInitScript(() => localStorage.setItem('aniq1', JSON.stringify({ mode: 'dna', difficulty: 'mixed' }))); await p.page.reload(); await p.page.getByRole('button', { name: 'Play a Bot' }).click(); await p.page.getByRole('button', { name: /^Easy/ }).click()
      await started(p, 1); p.id = (await p.page.evaluate(() => fetch('/api/v1/me/progress').then(r => r.json()))).playerId
      const q = (app.hub as any).roomOf(p.id).view().question, look = () => p.page.evaluate(() => { const on = [...document.querySelectorAll<HTMLElement>('.frame.pic .shot')].filter(e => { const s = getComputedStyle(e); return s.visibility !== 'hidden' && s.opacity !== '0' && s.display !== 'none' }); return on.map(e => e.innerHTML.replace(/\?try=\d/g, '')).join('|') })
      const first = await look(); assert.equal(await p.page.locator('.compare-clues').count(), 0)
      await p.page.getByRole('button', { name: 'Clue 2' }).waitFor(); await p.page.waitForTimeout(400); const second = await look(); assert.notEqual(second, first)
      await p.page.getByRole('button', { name: 'Clue 1' }).click(); await p.page.waitForTimeout(400); assert.equal(await look(), first, 'clue 1 looks exactly as it did'); await p.page.screenshot({ path: `${shots}/dna-return.png` })
      await p.page.getByRole('button', { name: 'Key art' }).waitFor(); await p.page.waitForTimeout(400); assert.equal(await p.page.getByRole('button', { name: 'Key art' }).getAttribute('aria-pressed'), 'true', 'a new clue takes over')
      await p.page.getByRole('button', { name: 'Clue 1' }).click(); await p.page.waitForTimeout(400); assert.equal(await look(), first)
      assert.equal(q.stages.length, 3); assert.deepEqual(p.problems, []); return 'going back shows the same masked clue; the next clue still arrives on time'
    } finally { await app.stop() }
  },
  async 'limits before matchmaking'() {
    const app = await serve({})
    try {
      const p = await open(app, { width: 390, height: 844 }), post = (path: string, body: unknown) => p.page.evaluate(async ([path, body]: [string, unknown]) => { const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() } }, [path, body])
      await post('/api/v1/guest', { name: 'Ada', avatarId: 'fox' })
      const rules = { ...duel, mode: 'focus', seriesId: 'one-piece', difficulty: 'hard' }, hard = (await post('/api/v1/availability', { rules })).body
      assert.ok(hard.deck >= 7 && hard.eligible === hard.byDifficulty.hard); assert.equal(hard.deck < 8, !!hard.message)
      const { modes, series } = await p.page.evaluate(() => fetch('/api/v1/content').then(r => r.json())); assert.ok(modes.connect.hard > 0); assert.ok(series.every((s: any) => s.focusQuestions === s.byDifficulty.easy + s.byDifficulty.medium + s.byDifficulty.hard))
      const none = { ...duel, mode: 'show', genres: ['sports'], categories: ['dna'], difficulty: 'hard' }, refused = await post('/api/v1/queue', { rules: none })
      assert.equal(refused.status, 400); assert.match(refused.body.message, /No pictures are available on Hard/)
      return hard.message ?? 'full'
    } finally { await app.stop() }
  },
  async 'slow phone'() {
    const app = await serve({ leadMs: 500, revealMs: 3000 })
    try {
      const p = await open(app, { width: 390, height: 844 }, '', true); await p.page.getByRole('button', { name: 'Play a Bot' }).click(); const times: number[] = []
      let t = Date.now(); await p.page.getByRole('button', { name: /^Easy/ }).click(); await started(p, 1); times.push(Date.now() - t)
      for (let n = 2; n <= 4; n++) { await p.page.waitForTimeout(3000); await p.page.getByRole('button', { name: 'Pass' }).click(); await p.page.locator('.game .note').last().waitFor(); t = Date.now(); await started(p, n); times.push(Date.now() - t) }
      assert.deepEqual(p.problems, []); return `1.5 Mbps, 150 ms each way: first board ${(times[0]! / 1000).toFixed(1)} s after pressing Play; next ones ${times.slice(1).map(x => (x / 1000).toFixed(1)).join(', ')} s after the reveal, which itself lasts 3 s`
    } finally { await app.stop() }
  }
}
const names = Object.keys(checks), out = await Promise.allSettled(names.map(n => checks[n]!()))
for (const [i, r] of out.entries()) console.log(r.status === 'fulfilled' ? `ok    ${names[i]}: ${r.value}` : `FAIL  ${names[i]}: ${(r.reason as Error).stack}`)
await browser.close(); process.exit(out.some(r => r.status === 'rejected') ? 1 : 0)
