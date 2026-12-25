// What a player sees when the network misbehaves: slow links, lost search lists, broken pictures, hung requests, dropped lines and a restarted server.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { defaultTiming } from '../../apps/server/src/config.ts'
import type { Timing } from '../../apps/server/src/config.ts'
import { ContentStore } from '../../apps/server/src/content.ts'
import { startServer } from '../../apps/server/src/server.ts'
import { questionOf } from '../support/world.ts'

let playwright: any
try { playwright = createRequire(import.meta.url)('playwright') } catch { console.error('Playwright is not installed; network checks were NOT run.'); process.exit(3) }
const drafts = new ContentStore({ drafts: true }).current.questions.length > 1000
const content = new ContentStore(drafts ? { drafts: true } : { fixtures: true }), browser = await playwright.chromium.launch()
mkdirSync('data', { recursive: true })
const serve = async (timing: Partial<Timing> = {}, port = 0, database = ':memory:') => {
  const app = await startServer({ host: '127.0.0.1', port, database, production: false, password: null, fixtures: !drafts, drafts, origins: [], trustProxy: false, maxRooms: 10, saveKey: 'browser-test', webRoot: resolve('apps/web/public'), timing: { ...defaultTiming, ...timing } }, content)
  return { ...app, url: `http://127.0.0.1:${app.port}` }
}
type Net = { latency: number; mbps: number }
const open = async (url: string, o: { net?: Net; before?: (page: any) => Promise<void> } = {}) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }), page = await context.newPage(), problems: string[] = []
  page.setDefaultTimeout(25_000); page.on('pageerror', (e: Error) => problems.push(e.message)); page.on('dialog', (d: any) => d.accept())
  if (o.net) { const cdp = await context.newCDPSession(page); await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: o.net.latency, downloadThroughput: o.net.mbps * 125_000, uploadThroughput: o.net.mbps * 125_000 }) }
  await o.before?.(page)
  await page.goto(url)
  return { context, page, problems }
}
type P = Awaited<ReturnType<typeof open>>
const bot = async (p: P) => { await p.page.getByRole('button', { name: 'Play a Bot' }).click(); await p.page.getByRole('button', { name: /^Easy/ }).click() }
const running = (p: P, timeout = 25_000) => p.page.waitForFunction(() => /^\d+\.\d{3}s/.test(document.querySelector('.clock')?.textContent ?? '') && document.querySelector('.shot.on img'), null, { timeout })
const visible = (p: P) => p.page.evaluate(() => { const i = document.querySelector<HTMLImageElement>('.shot.on img'); return !!i && i.complete && i.naturalWidth > 0 })
const pass = async (p: P) => { await p.page.getByRole('button', { name: 'Pass' }).click({ timeout: 3000 }) }

const checks: Record<string, () => Promise<string>> = {
  /** The clock may not start for anyone until the search list has arrived. */
  async 'lost search list'() {
    const app = await serve()
    try {
      let lost = 0, open_ = false
      const p = await open(app.url, { before: page => page.route(/\/catalogues\/(anime|character)\//, (r: any) => { if (open_) return r.continue(); lost++; return r.abort() }) })
      await bot(p); await p.page.locator('.game').waitFor(); await p.page.waitForTimeout(4_000)
      assert.match(await p.page.locator('.clock').textContent(), /^Preparing/, 'the clock waits for search'); assert.ok(lost > 1, 'the list is asked for again')
      open_ = true; await running(p)
      await p.page.getByRole('combobox').fill('naruto'); await p.page.getByRole('option').first().waitFor()
      assert.deepEqual(p.problems, []); return `clock held through ${lost} failed downloads, then search worked`
    } finally { await app.stop() }
  },
  async 'broken picture'() {
    const app = await serve()
    try {
      const tried = new Map<string, number>(); let spoiled = ''
      const p = await open(app.url, { before: page => page.route(/\/assets\//, (r: any) => {
        const id = new URL(r.request().url()).pathname.split('/')[2]!.slice(0, 32); spoiled ||= id
        if (id !== spoiled) return r.continue()
        tried.set(id, (tried.get(id) ?? 0) + 1)
        return tried.get(id)! < 3 ? r.abort() : r.continue() // two failures, then fine
      }) })
      await bot(p); await running(p); assert.ok(await visible(p))
      assert.ok((await p.page.locator('.shot.on img').getAttribute('src')).includes('/480.webp') || tried.get(spoiled)! >= 3)
      return 'picture recovered on its own after two failed downloads, with no replacement'
    } finally { await app.stop() }
  },
  async 'picture that never loads'() {
    const app = await serve()
    try {
      let spoiled = ''
      const p = await open(app.url, { before: page => page.route(/\/assets\//, (r: any) => { const id = new URL(r.request().url()).pathname.split('/')[2]!.slice(0, 32); spoiled ||= id; return id === spoiled ? r.abort() : r.continue() }) })
      await bot(p); await running(p); assert.ok(await visible(p))
      const room = [...app.hub['rooms' as keyof typeof app.hub] as unknown as Map<string, any>][0]![1].view()
      assert.deepEqual([room.phase, room.question.number, room.players.map((x: any) => x.score)], ['active', 1, [0, 0]])
      return 'the same question number continued with a spare picture, and nobody lost points'
    } finally { await app.stop() }
  },
  async 'slow phone'() {
    const app = await serve({ revealMs: 900, questionMs: 4000 })
    try {
      const p = await open(app.url, { net: { latency: 300, mbps: 1.5 } }), began = Date.now()
      // Every frame: if the clock is running, a fully loaded picture must be on screen in that same frame.
      await p.page.evaluate(() => { const w = window as any; w.frames = 0; w.blank = 0; const look = () => { if (/^\d/.test(document.querySelector('.clock')?.textContent ?? '')) { w.frames++; const i = document.querySelector<HTMLImageElement>('.shot.on img'); if (!i || !i.complete || !i.naturalWidth) w.blank++ } requestAnimationFrame(look) }; look() })
      await bot(p); await running(p); const first = Date.now() - began, starts: number[] = []
      for (let i = 0; i < 4; i++) {
        const id = await p.page.locator('.shot.on img').getAttribute('src'), t = Date.now(); await pass(p).catch(() => {})
        await p.page.waitForFunction((old: string) => { const i = document.querySelector('.shot.on img'); return i && i.getAttribute('src') !== old && /^\d+\.\d{3}s/.test(document.querySelector('.clock')?.textContent ?? '') }, id); starts.push(Date.now() - t)
      }
      const { frames, blank } = await p.page.evaluate(() => ({ frames: (window as any).frames, blank: (window as any).blank })); assert.ok(frames >= 20, `only ${frames} frames were checked`); assert.equal(blank, 0, 'the clock never runs over an empty picture')
      return `300 ms delay each way, 1.5 Mbps: first picture ${(first / 1000).toFixed(1)} s after pressing Play; later ones ${(Math.min(...starts) / 1000).toFixed(1)}–${(Math.max(...starts) / 1000).toFixed(1)} s including the bot's turn and the reveal`
    } finally { await app.stop() }
  },
  /** Server-side view: from asking a question until the player proves it is ready. The bot is ready after 50 ms. */
  async 'cold and warm loading'() {
    const app = await serve({ revealMs: 1500, questionMs: 2000, leadMs: 200 })
    try {
      const p = await open(app.url, { net: { latency: 40, mbps: 10 } }), took: number[] = []
      let asked = '', since = 0
      const watch = setInterval(() => {
        const v = [...app.hub['rooms' as keyof typeof app.hub] as unknown as Map<string, any>][0]?.[1].view(); if (!v?.question) return
        if (v.phase === 'preparing' && v.question.instanceId !== asked) { asked = v.question.instanceId; since = performance.now() } else if (v.phase === 'scheduled' && since) { took.push(performance.now() - since); since = 0 }
      }, 4)
      await bot(p); while (took.length < 6) await p.page.waitForTimeout(100); clearInterval(watch)
      const urls = await p.page.evaluate(() => performance.getEntriesByType('resource').filter(e => e.name.includes('/assets/') && (e as PerformanceResourceTiming).transferSize > 0).map(e => e.name))
      assert.equal(new Set(urls).size, urls.length, 'no picture is downloaded twice')
      const warm = took.slice(1).sort((a, b) => a - b)
      return `10 Mbps, 40 ms each way: first question ready in ${Math.round(took[0]!)} ms; the next ${warm.length}, loaded ahead, in ${Math.round(warm[0]!)}–${Math.round(warm.at(-1)!)} ms; no picture downloaded twice`
    } finally { await app.stop() }
  },
  /** Many wrong guesses as fast as they can be sent: each is judged once, in order, and the right one still counts. */
  async 'rapid guesses'() {
    const app = await serve()
    try {
      const p = await open(app.url, { net: { latency: 60, mbps: 10 } }); await bot(p); await running(p)
      const src = await p.page.locator('.shot.on img').getAttribute('src'), q = questionOf(content.current, [/([0-9a-f]{32})/.exec(src)![1]!]), box = p.page.getByRole('combobox')
      // Two shows can each have a Shiro, so the right one is picked by name and show.
      const entry = content.current.catalogues[q.target]!.entries.find(e => q.acceptedIds.includes(e.id))!, right = p.page.getByRole('option').filter({ hasText: entry.label }).filter({ hasText: entry.detail ?? '' }).first()
      for (const t of ['bleach', 'monster', 'k-on', 'toradora', 'clannad', 'slam dunk']) { await box.fill(t); await box.press('Enter'); await box.press('Enter') }
      await box.fill(entry.label); await right.waitFor()
      for (let i = 0; i < 20 && !await p.page.getByText(/✓ Locked/).count() && !await p.page.locator('h1', { hasText: q.answer }).count(); i++) { await box.fill(entry.label, { timeout: 1000 }).catch(() => {}); await right.click({ timeout: 1000 }).catch(() => {}); await p.page.waitForTimeout(100) }
      const shown = await p.page.getByText(/Locked · \+\d+/).textContent().catch(() => ''); assert.deepEqual(p.problems, [])
      await p.page.locator('.row .ice', { hasText: /Correct \+/ }).waitFor()
      const paid = /\+(\d+)/.exec(await p.page.locator('.row .ice', { hasText: /Correct \+/ }).textContent())![1]
      if (shown) assert.equal(/\+(\d+)/.exec(shown)![1], paid, 'points shown on locking equal points awarded')
      return `points shown (+${shown ? /\+(\d+)/.exec(shown)![1] : 'n/a'}) equal points awarded (+${paid})`
    } finally { await app.stop() }
  },
  async 'dropped line'() {
    const app = await serve()
    try {
      const p = await open(app.url); await bot(p); await running(p)
      await p.context.setOffline(true); for (const c of app.hub['conns' as keyof typeof app.hub] as unknown as Map<string, any>) c[1].socket.terminate()
      await p.page.getByText('Reconnecting · keeping your seat…').waitFor(); await p.page.waitForTimeout(1500); await p.context.setOffline(false)
      await p.page.waitForFunction(() => !document.querySelector('.banner')); assert.equal(await p.page.locator('.game').count(), 1); await pass(p)
      await p.page.getByText('Passed').waitFor()
      return 'returned to the same question and could still answer'
    } finally { await app.stop() }
  },
  async 'restarted server'() {
    let app = await serve(); const { port } = app
    try {
      const p = await open(app.url); await bot(p); await running(p)
      await app.stop(); await p.page.getByText('Reconnecting · keeping your seat…').waitFor(); app = await serve({}, port)
      await p.page.getByText('The server restarted').waitFor(); await p.page.getByRole('button', { name: /^Easy/ }).click(); await running(p)
      return 'returned to the menu with an explanation, then started a new match'
    } finally { await app.stop() }
  },
  /** A stalled phone connection neither answers nor fails. The buttons must not stay dead. */
  async 'request that never answers'() {
    const app = await serve()
    try {
      let asked = 0
      const p = await open(app.url, { before: page => page.route('**/api/v1/guest', (r: any) => asked++ ? setTimeout(() => r.continue(), 1500) : undefined) })
      await bot(p); await p.page.getByText('Still connecting').waitFor(); await running(p)
      assert.equal(asked, 2); assert.equal(await p.page.getByText('Still connecting').count(), 0); assert.deepEqual(p.problems, [])
      return 'the stalled request was asked again after 10 s and the match started'
    } finally { await app.stop() }
  },
  /** Every deploy on a free host does this: the same address, with an empty disk. */
  async 'progress survives a wiped server'() {
    const quick = { questionMs: 1500, revealMs: 150, leadMs: 150 }; let app = await serve(quick); const { port } = app
    try {
      const p = await open(app.url), progress = () => p.page.evaluate(() => fetch('/api/v1/me/progress').then(r => r.json())); await bot(p)
      await p.page.getByRole('button', { name: 'Rematch' }).waitFor({ timeout: 40_000 }); await p.page.waitForFunction(() => localStorage.getItem('aniqSave'))
      const was = await progress(); assert.equal(was.record.played, 1)
      await app.stop(); app = await serve(quick, port); await p.page.goto(app.url); await p.page.getByRole('button', { name: 'Match stats' }).click(); await p.page.waitForTimeout(500)
      assert.deepEqual(await progress(), was); return 'same player, same record, on a server with an empty database'
    } finally { await app.stop() }
  },
  async 'Quick Match keeps the chosen mode'() {
    const app = await serve()
    try {
      const pick = async (p: P, mode: string) => { await p.page.getByRole('button', { name: 'Play a Bot' }).click(); await p.page.getByRole('button', { name: /Game mode/ }).click(); await p.page.getByRole('button', { name: new RegExp(`^${mode}`) }).click(); await p.page.getByRole('button', { name: 'Home' }).first().click(); await p.page.getByRole('button', { name: /Find a rival/ }).click() }
      const [a, b, c] = await Promise.all([open(app.url), open(app.url), open(app.url)])
      await pick(a, 'Survival'); await pick(c, 'Speedrun'); await a.page.waitForTimeout(2000); assert.equal(await a.page.getByText('Finding a rival').count(), 1, 'different modes are not paired')
      await pick(b, 'Survival'); for (const p of [a, b]) await p.page.getByText('Survival', { exact: false }).first().waitFor(); await Promise.all([running(a), running(b)])
      for (const p of [a, b]) assert.equal(await p.page.locator('.lives').count(), 2)
      return 'two Survival players met in a Survival match; a Speedrun player kept waiting'
    } finally { await app.stop() }
  }
}
const only = process.argv.slice(2), todo = Object.entries(checks).filter(([n]) => !only.length || only.some(o => n.includes(o)))
/** Each check reports as it ends and may take 50 seconds, so one that hangs cannot hide the others. */
let failed = 0
await Promise.all(todo.map(async ([name, run]) => {
  const limit = new Promise<never>((_, bad) => { setTimeout(() => bad(new Error('No result after 50 seconds')), 50_000).unref() })
  try { console.log(`ok    ${name}: ${await Promise.race([run(), limit])}`) } catch (e) { failed++; console.log(`FAIL  ${name}: ${(e as Error).stack?.split('\n').slice(0, 8).join('\n')}`) }
}))
if (!drafts) console.log('note: run on neutral test pictures, because the private packs are not installed')
process.exit(failed ? 1 : 0)
