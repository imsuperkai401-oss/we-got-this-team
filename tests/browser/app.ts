// Plays the real web app in two isolated browsers (phone-sized and desktop) with HTTPS-only browser features removed.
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
try { playwright = createRequire(import.meta.url)('playwright') } catch { console.error('Playwright is not installed; app checks were NOT run.'); process.exit(3) }
const shots = resolve('data/screens'); mkdirSync(shots, { recursive: true })
const browser = await playwright.chromium.launch()
const serve = async (o: { fixtures: boolean; drafts: boolean }, timing: Partial<Timing> = {}) => {
  const content = new ContentStore(o), app = await startServer({ host: '0.0.0.0', port: 0, database: ':memory:', production: false, password: null, ...o, origins: [], trustProxy: false, maxRooms: 10, webRoot: resolve('apps/web/public'), timing: { ...defaultTiming, ...timing } }, content)
  return { ...app, url: `http://127.0.0.1:${app.port}` }
}
const open = async (url: string, phone: boolean) => {
  const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 800 } })
  // A phone on a home network uses plain HTTP, where these do not exist. Loopback counts as secure, so remove them.
  await context.addInitScript(() => { for (const [o, k] of [[Crypto.prototype, 'randomUUID'], [Navigator.prototype, 'clipboard'], [Navigator.prototype, 'share']] as const) Reflect.deleteProperty(o, k) })
  const page = await context.newPage(), problems: string[] = []
  page.setDefaultTimeout(20_000)
  page.on('pageerror', (e: Error) => problems.push(e.message)); page.on('console', (m: any) => { if (m.type() === 'error') problems.push(m.text()) })
  page.on('dialog', (d: any) => d.accept())
  await page.goto(url)
  return { page, problems }
}
type P = Awaited<ReturnType<typeof open>>
const answerOf = async (app: Awaited<ReturnType<typeof serve>>, p: P) => {
  const src = await p.page.locator('.shot img').first().getAttribute('src'), q = questionOf(app.content.current, [/([0-9a-f]{32})/.exec(src)![1]!])
  return { q, title: q.options ? q.options.find(o => o.id === q.acceptedIds[0])!.label : q.answer }
}
const playing = (p: P) => p.page.waitForFunction(() => /^\d+\.\d{3}s/.test(document.querySelector('.clock')?.textContent ?? ''))

const friends = async () => {
  const app = await serve({ fixtures: false, drafts: true })
  try {
    // This scripted match is written around the three landmark pictures, whatever else is installed.
    const all = app.content.current.questions; all.splice(0, all.length, ...all.filter(q => q.id.startsWith('gp-')))
    if (all.length !== 3) return 'SKIPPED the invited-friend match: put the three preview pictures in content/packs/ghibli-places/originals and ingest them'
    const a = await open(app.url, true), shot = (p: P, n: string) => p.page.screenshot({ path: `${shots}/${n}.png` })
    assert.equal(await a.page.evaluate(() => 'randomUUID' in crypto), false)
    await a.page.waitForTimeout(500); await shot(a, 'home-phone')
    await a.page.getByRole('button', { name: 'Play Versus' }).click(); await a.page.getByRole('button', { name: 'Create room' }).click()
    const code = (await a.page.locator('.code').textContent())!
    const b = await open(`${app.url}/?room=${code}`, false)
    await a.page.getByRole('button', { name: 'Ready', exact: true }).waitFor(); await a.page.waitForFunction(() => document.querySelectorAll('.item b').length === 2); await shot(a, 'lobby-phone')
    for (const p of [a, b]) await p.page.getByRole('button', { name: 'Ready', exact: true }).click()
    for (let n = 1; n <= 3; n++) {
      await Promise.all([playing(a), playing(b)])
      const { title } = await answerOf(app, a), input = a.page.getByRole('combobox')
      if (n === 1) {
        await input.fill('jjk'); await shot(a, 'typing-phone'); await input.press('Enter'); await a.page.getByText('Try again · Jujutsu Kaisen').waitFor()
        assert.equal(await input.inputValue(), ''); assert.ok(!(await b.page.locator('.scores').textContent()).includes('Locked'))
        await shot(b, 'play-desktop')
      }
      if (n === 2) { // reload mid-question: same seat, same clock
        await a.page.waitForTimeout(500); await a.page.reload(); await playing(a)
        assert.ok(parseFloat((await a.page.locator('.clock').textContent())!) < 19.5)
      }
      await a.page.getByRole('combobox').fill(title.slice(0, 7)); await a.page.getByRole('combobox').press('Enter')
      await a.page.getByText(/Locked · \+\d+ · Waiting/).waitFor(); await b.page.getByText('✓ Locked').waitFor()
      assert.ok(!(await b.page.locator('h1').textContent()).includes(title), 'no early answer')
      if (n === 3) await b.page.getByRole('button', { name: 'Pass' }).click()
      else { await b.page.getByRole('combobox').fill(title.slice(0, 7)); await b.page.getByRole('option').first().click() }
      await Promise.all([a, b].map(p => p.page.getByRole('heading', { name: title }).waitFor())); if (n === 1) await shot(a, 'reveal-phone')
    }
    await a.page.getByRole('heading', { name: 'Victory' }).waitFor(); await b.page.getByRole('heading', { name: /wins$/ }).waitFor()
    await a.page.waitForFunction(() => document.querySelectorAll('.review summary img').length === 3); await a.page.waitForTimeout(300); await shot(a, 'results-phone')
    assert.equal(await a.page.locator('.result h2').textContent(), (await b.page.locator('.result h2').textContent())!.split(' vs ').reverse().join(' vs '))
    await a.page.getByRole('button', { name: 'Rematch' }).click(); await b.page.getByRole('button', { name: 'Accept rematch' }).click(); await Promise.all([playing(a), playing(b)])
    await b.page.getByRole('button', { name: 'Leave match' }).click(); await a.page.getByText('Your rival left the match.').waitFor()
    await a.page.getByRole('button', { name: 'Home' }).click(); await a.page.getByRole('button', { name: 'Index', exact: true }).click(); await a.page.getByText('3 shows discovered').waitFor(); await shot(a, 'index-phone')
    assert.deepEqual([...a.problems, ...b.problems], [])
    return 'invite, retry, reload, reveal, result, rematch, leave and collection passed on phone-sized and desktop screens'
  } finally { await app.stop() }
}
const effects = async () => {
  const app = await serve({ fixtures: true, drafts: false }, { revealMs: 150, leadMs: 300 }), seen = new Set<string>()
  try {
    const [a, b] = await Promise.all([open(app.url, true), open(app.url, false)])
    for (const p of [a, b]) await p.page.getByRole('button', { name: /Find a rival/ }).click()
    for (let round = 0; round < 2; round++) {
      for (let n = 1; n <= 8; n++) {
        await Promise.all([a, b].map(p => p.page.waitForFunction((n: string) => document.querySelector('.row small')?.textContent?.includes(`${n} of`), String(n).padStart(2, '0')))); await Promise.all([playing(a), playing(b)])
        const { q, title } = await answerOf(app, a); seen.add(q.options ? 'choice' : q.category)
        assert.equal(await a.page.locator('.shot.on').count(), 1, 'exactly one picture is visible')
        const box = await a.page.locator('.shot.on').boundingBox(); assert.ok(box.width > 200 && box.height > 100)
        if (q.options) for (const p of [a, b]) await p.page.getByRole('button', { name: title, exact: true }).click()
        else { await a.page.getByRole('combobox').fill(q.answer); await a.page.getByRole('combobox').press('Enter'); await b.page.getByRole('button', { name: 'Pass' }).click() }
      }
      await Promise.all([a, b].map(p => p.page.locator('.result h1').waitFor()))
      if (!round) { await a.page.getByRole('button', { name: /ematch/ }).click(); await b.page.getByRole('button', { name: 'Accept rematch' }).click() }
    }
    assert.deepEqual([...a.problems, ...b.problems], [])
    return `quick match and two eight-question matches passed; formats shown: ${[...seen].sort().join(', ')}`
  } finally { await app.stop() }
}
const solo = async () => {
  const app = await serve({ fixtures: false, drafts: true }, { revealMs: 1200, leadMs: 300, questionMs: 5000 })
  try {
    if (app.content.current.questions.length < 8) return 'SKIPPED the bot match: run npm run content:friends first'
    const a = await open(app.url, true), shot = (n: string) => a.page.screenshot({ path: `${shots}/${n}.png` })
    await a.page.getByRole('button', { name: 'Play a Bot' }).waitFor(); await a.page.waitForTimeout(400); await shot('home-bot-phone')
    await a.page.getByRole('button', { name: 'Play a Bot' }).click(); await a.page.waitForTimeout(400); await shot('bot-levels-phone')
    await a.page.getByRole('button', { name: /^Hard/ }).click()
    for (let n = 1; n <= 8; n++) {
      await a.page.waitForFunction((n: string) => document.querySelector('.row small')?.textContent?.includes(`${n} of`), String(n).padStart(2, '0')); await playing(a)
      if (n === 1) await shot('bot-play-phone')
      if (n % 2) { const { q } = await answerOf(app, a); await a.page.getByRole('combobox').fill(q.answer); await a.page.getByRole('option').first().waitFor(); await a.page.getByRole('combobox').press('Enter') }
      else await a.page.getByRole('button', { name: 'Pass' }).click()
      if (n === 1) { await a.page.locator('h1', { hasNotText: 'Name the' }).waitFor(); await shot('bot-reveal-phone') }
    }
    await a.page.locator('.result h1').waitFor(); await a.page.waitForFunction(() => document.querySelectorAll('.review summary img').length >= 8); await shot('bot-results-phone')
    await a.page.waitForTimeout(1200); await a.page.getByRole('button', { name: 'Accept rematch' }).click(); await playing(a)
    await a.page.getByRole('button', { name: 'Leave match' }).click(); await a.page.getByRole('heading', { name: 'Play a Bot' }).waitFor()
    assert.equal(app.hub.counts.rooms, 0); assert.deepEqual(a.problems, [])
    return 'one person played a full match and a rematch against a bot on a phone-sized screen'
  } finally { await app.stop() }
}
const results = await Promise.allSettled([friends(), effects(), solo()])
await browser.close()
for (const r of results) console.log(r.status === 'fulfilled' ? `${r.value.startsWith('SKIPPED') ? '' : 'ok    '}${r.value}` : `FAIL  ${(r.reason as Error).stack}`)
process.exit(results.some(r => r.status === 'rejected') ? 1 : 0)
