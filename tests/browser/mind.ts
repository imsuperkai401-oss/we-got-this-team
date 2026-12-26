// Mind Games in real browsers: two phones with evidence, purchases, reload and keyboard; a bot match; slow and failing downloads; no HTTPS.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { defaultTiming } from '../../apps/server/src/config.ts'
import { ContentStore } from '../../apps/server/src/content.ts'
import { startServer } from '../../apps/server/src/server.ts'

const playwright = createRequire(import.meta.url)('playwright'), shots = resolve('data/screens'); mkdirSync(shots, { recursive: true })
const installed = new ContentStore({ drafts: true }), real = installed.current.mind!.length > 100
const content = real ? installed : new ContentStore({ fixtures: true })
const browser = await playwright.chromium.launch()
const serve = (timing: object) => startServer({ host: '127.0.0.1', port: 0, database: ':memory:', production: false, password: null, fixtures: !real, drafts: real, origins: [], trustProxy: false, maxRooms: 20, webRoot: resolve('apps/web/public'), timing: { ...defaultTiming, ...timing } }, content)
type App = Awaited<ReturnType<typeof serve>>
type P = { page: any; context: any; problems: string[]; id: string }
const open = async (app: App, o: { path?: string; slow?: boolean; host?: string; width?: number } = {}): Promise<P> => {
  const width = o.width ?? 390, context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width < 600, hasTouch: true }), page = await context.newPage(), problems: string[] = []
  page.setDefaultTimeout(20_000); page.on('pageerror', (e: Error) => problems.push(e.message)); page.on('console', (m: any) => { if (m.type() === 'error') problems.push(m.text()) })
  if (o.slow) { const cdp = await context.newCDPSession(page); await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 187_500, uploadThroughput: 187_500 }) }
  await page.addInitScript(() => { if (!localStorage.getItem('aniq1')) localStorage.setItem('aniq1', JSON.stringify({ mode: 'mindgames' })) })
  await page.goto(`http://${o.host ?? '127.0.0.1'}:${app.port}/${o.path ?? ''}`); await page.locator('header').waitFor(); return { page, context, problems, id: '' }
}
const live = async (app: App, p: P) => {
  p.id ||= (await p.page.evaluate(() => fetch('/api/v1/me/progress').then(r => r.json()))).playerId
  const room = (app.hub as any).roomOf(p.id); return { room, title: room.match.live.card.question.answer as string, id: room.solution(p.id) as string, state: room.view(room.seats?.find?.((s: any) => s.id === p.id)) }
}
const started = (p: P, n: number) => p.page.waitForFunction((n: string) => document.querySelector('.game small')?.textContent?.includes(`${n} of`) && /^\d+\.\d{3}s/.test(document.querySelector('.clock')?.textContent ?? ''), String(n).padStart(2, '0'))
const up = (p: P) => p.page.waitForFunction(() => { const i = document.querySelector<HTMLImageElement>('.mind-main img'); return !!i?.complete && i.naturalWidth > 0 })
const guess = async (app: App, p: P) => {
  const { title, id } = await live(app, p), e = content.current.catalogues.anime!.entries.find(e => e.id === id)!
  await p.page.getByRole('combobox').fill(title); await p.page.getByRole('option').filter({ hasText: title }).filter({ hasText: e.detail ?? '' }).first().click()
}
const lobby = async (app: App, o: { slow?: boolean } = {}) => {
  const a = await open(app); await a.page.getByRole('button', { name: 'Play Versus' }).click(); await a.page.getByRole('button', { name: 'Create room' }).click()
  const code = await a.page.locator('.code').textContent(), b = await open(app, { path: `?room=${code}`, ...o })
  for (const x of [a, b]) await x.page.getByRole('button', { name: 'Ready', exact: true }).click()
  return [a, b] as const
}
const fits = async (p: P) => assert.ok(await p.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sticks out sideways')
const clue = (p: P, n: number) => p.page.locator(`.mind-clues [data-slot="${n}"]`)

const checks: Record<string, () => Promise<string>> = {
  async 'two phones'() {
    const app = await serve({ leadMs: 700, revealMs: 1_200 })
    try {
      const [a, b] = await lobby(app); await Promise.all([started(a, 1), started(b, 1)]); await Promise.all([up(a), up(b)])
      await fits(a); await a.page.waitForTimeout(400); await a.page.screenshot({ path: `${shots}/mind-opening.png` })
      const names = await a.page.evaluate(() => performance.getEntriesByType('resource').map(r => r.name).filter(n => n.includes('/evidence/'))); assert.ok(names.length >= 1 && names.every((n: string) => /\/evidence\/[\w-]{24}$/.test(n)), 'addresses say nothing')
      const { title } = await live(app, a); assert.ok(!(await a.page.content()).includes(title))
      // Privately by one: the other screen shows that it happened, not what.
      await clue(a, 2).click(); await a.page.getByRole('button', { name: /^Private/ }).click(); await a.page.locator('.mind-clues [data-slot="2"][data-state=private] img').waitFor()
      await b.page.getByText('Rival investigated privately').waitFor(); assert.equal(await clue(b, 2).getAttribute('data-state'), 'locked'); await fits(a); await a.page.waitForTimeout(300); await a.page.screenshot({ path: `${shots}/mind-private.png` })
      // Publicly: the picture comes up on both screens together.
      await clue(b, 1).click(); await b.page.getByRole('button', { name: /^Open for both/ }).click()
      const times = await Promise.all([a, b].map(p => p.page.locator('.mind-clues [data-slot="1"][data-state=public] img').waitFor().then(() => Date.now()))); assert.ok(Math.abs(times[0]! - times[1]!) < 400, `apart by ${times[0]! - times[1]!} ms`)
      // A reload brings back the case, the private picture and the points spent.
      await a.page.reload(); await a.page.locator('.mind-clues [data-slot="2"][data-state=private] img').waitFor(); assert.match(await a.page.locator('.mind-line').textContent(), /spent/)
      await up(a); await b.page.getByRole('combobox').fill('zzz'); assert.ok(await b.page.locator('.clock').isVisible())
      const wrong = content.current.catalogues.anime!.entries.find(e => e.label !== title && !e.label.includes(title))!; await b.page.getByRole('combobox').fill(wrong.label); await b.page.getByRole('combobox').press('Enter'); await b.page.getByText(/Try again/).waitFor()
      await guess(app, a); await a.page.getByText(/Locked · \+\d+/).waitFor(); await b.page.getByText('Rival has it').waitFor(); assert.ok(!(await b.page.locator('.game').textContent()).includes(title), 'the answer stays hidden')
      assert.ok(await clue(a, 3).isDisabled(), 'nothing more to buy after answering'); await guess(app, b); for (const p of [a, b]) await p.page.getByRole('heading', { name: title }).waitFor()
      await a.page.waitForTimeout(300); await a.page.screenshot({ path: `${shots}/mind-reveal.png` })
      for (let n = 2; n <= 8; n++) {
        await Promise.all([started(a, n), started(b, n)]); await up(a); if (n === 8) { assert.match(await a.page.locator('.game small').first().textContent(), /Black Case/); assert.equal(await a.page.locator('.mind-clues button').count(), 7); await fits(a); await a.page.waitForTimeout(300); await a.page.screenshot({ path: `${shots}/mind-black-case.png` }) }
        await guess(app, a); await b.page.getByRole('button', { name: 'Pass' }).click()
      }
      await a.page.locator('.result h1').waitFor(); await b.page.locator('.result h1').waitFor(); await a.page.waitForTimeout(500); await a.page.screenshot({ path: `${shots}/mind-result.png`, fullPage: true })
      const stats = await a.page.evaluate(() => fetch('/api/v1/me/mind-games').then(r => r.json())); assert.deepEqual([stats.people.correct, stats.people.privateSolved], [8, 1])
      assert.deepEqual([...a.problems, ...b.problems], []); return '8 questions, private and public clues, reload, both results'
    } finally { await app.stop() }
  },
  async 'bot match'() {
    const app = await serve({ leadMs: 300, revealMs: 400, mindMs: 6_000 })
    try {
      const p = await open(app, { width: 1280 }); await p.page.getByRole('button', { name: 'Play a Bot' }).click(); await p.page.getByRole('button', { name: /^Hard/ }).last().click()
      await started(p, 1); await up(p); await p.page.waitForTimeout(500); await p.page.screenshot({ path: `${shots}/mind-desktop.png` })
      for (let n = 1; n <= 8; n++) { await started(p, n); await guess(app, p) }
      await p.page.waitForFunction(() => document.querySelector('.result h1') || /Sudden/.test(document.querySelector('.game small')?.textContent ?? '')); assert.deepEqual(p.problems, []); return 'played to the end against a computer rival'
    } finally { await app.stop() }
  },
  async 'slow phone'() {
    const app = await serve({ leadMs: 700, revealMs: 1_500 })
    try {
      const [a, b] = await lobby(app, { slow: true })
      for (let n = 1; n <= 3; n++) {
        await Promise.all([started(a, n), started(b, n)]); await up(b)
        const left = Number.parseFloat(await b.page.locator('.clock').textContent()); assert.ok(left > 28.5, `question ${n}: the slow phone sees the picture with ${left}s left`)
        if (n === 2) { await clue(a, 1).click(); await a.page.getByRole('button', { name: /^Open for both/ }).click(); const at = Date.now(); await b.page.locator('.mind-clues [data-slot="1"][data-state=public] img').waitFor(); const took = Date.now() - at; assert.ok(took < 1_500, `clue took ${took} ms`) }
        else await b.page.waitForTimeout(1_500)
        for (const x of [a, b]) await x.page.getByRole('button', { name: 'Pass' }).click()
      }
      assert.deepEqual([...a.problems, ...b.problems], []); return '1.5 Mbit/s with 150 ms delay: pictures are up when the clock starts'
    } finally { await app.stop() }
  },
  async 'failing downloads and no HTTPS'() {
    const app = await serve({ leadMs: 300, revealMs: 600 })
    try {
      const p = await open(app); let failed = 0
      await p.context.route('**/evidence/*', (r: any) => failed++ % 3 === 0 ? r.abort() : r.continue()); await p.page.getByRole('button', { name: 'Play a Bot' }).click(); await p.page.getByRole('button', { name: /^Easy/ }).last().click()
      await started(p, 1); await up(p); assert.ok(failed > 1)
      const q = await open(app); await q.context.addInitScript(() => { Object.defineProperty(crypto, 'subtle', { value: undefined }) }); await q.page.reload(); await q.page.getByRole('button', { name: 'Play a Bot' }).click(); await q.page.getByRole('button', { name: /^Easy/ }).last().click()
      await started(q, 1); await up(q); assert.match(await q.page.locator('.mind-main img').getAttribute('src'), /\/evidence\/.*\.webp$/); return 'a dropped download is repeated, and a page that cannot decrypt gets the plain picture once open'
    } finally { await app.stop() }
  }
}
let bad = 0
for (const [name, run] of Object.entries(checks)) { if (process.argv[2] && !name.includes(process.argv[2])) continue; try { console.log(`ok    ${name}: ${await run()}`) } catch (e) { bad++; console.log(`FAIL  ${name}: ${(e as Error).stack?.slice(0, 1200)}`) } }
console.log(real ? 'with the installed evidence pictures' : 'with test fixtures')
await browser.close(); process.exit(bad ? 1 : 0)
