// Two isolated Chromium contexts against real servers. Prints a JSON report and exits non-zero on failure.
import assert from 'node:assert/strict'
import { mkdirSync, copyFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { duel } from '../../packages/contracts/index.ts'
import type { Rules } from '../../packages/contracts/index.ts'
import { fixtures } from '../support/world.ts'
import { serve } from '../support/live.ts'
import { ContentStore } from '../../apps/server/src/content.ts'
import { startServer } from '../../apps/server/src/server.ts'
import { defaultTiming } from '../../apps/server/src/config.ts'

let playwright: any
try { playwright = createRequire(import.meta.url)('playwright') } catch { console.error('Playwright is not installed; browser checks were NOT run.'); process.exit(3) }
const out = resolve(import.meta.dirname, '../../data/harness')
mkdirSync(out, { recursive: true })
await build({ entryPoints: [join(import.meta.dirname, 'harness.ts')], bundle: true, format: 'esm', outfile: join(out, 'harness.js'), logLevel: 'error' })
copyFileSync(join(import.meta.dirname, 'index.html'), join(out, 'index.html'))
const browser = await playwright.chromium.launch()
const profile = '390x844, 4x CPU slowdown, 10 Mbps, 80 ms latency (emulated in desktop Chromium)'

const player = async (url: string, name: string, slow: boolean) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), page = await context.newPage()
  if (slow) {
    const cdp = await context.newCDPSession(page)
    await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 80, downloadThroughput: 10e6 / 8, uploadThroughput: 10e6 / 8 })
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  }
  const requests: string[] = []
  page.on('request', (r: any) => { if (r.url().includes('/assets/')) requests.push(new URL(r.url()).pathname) })
  await page.goto(url)
  await page.evaluate(async (n: string) => { const { client } = (globalThis as any).aniq; await client.guest(n, 'fox'); await client.connect() }, name)
  const send = (c: object) => page.evaluate((c: object) => (globalThis as any).aniq.client.send(c).then((r: any) => r.status, (e: any) => e.code), c)
  const read = (f: string) => page.evaluate(`(() => { const { client, metrics, question, room } = aniq; return ${f} })()`)
  const until = (f: string, timeout = 30_000) => page.waitForFunction(`(() => { const { client, metrics, question, room } = aniq; return ${f} })()`, null, { timeout })
  return { context, page, requests, send, read, until }
}
type Player = Awaited<ReturnType<typeof player>>
const versus = async (url: string, rules: Rules, slow = false): Promise<[Player, Player]> => {
  const [a, b] = await Promise.all([player(url, 'Ada', slow), player(url, 'Bo', slow)])
  await a.send({ type: 'create', rules }); await b.send({ type: 'join', code: await a.read('room.code') })
  await a.until('room.players.length === 2')
  for (const p of [a, b]) await p.send({ type: 'ready', ready: true, revision: await p.read('room.revision') })
  await a.until('room.players.every(p => p.ready)')
  await a.send({ type: 'start', revision: await a.read('room.revision') })
  return [a, b]
}
const p95 = (xs: number[]) => Math.round([...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil(xs.length * .95) - 1)]! * 10) / 10
const p50 = (xs: number[]) => Math.round([...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]! * 10) / 10

const keyboard = async () => {
  // Both pages are read one after the other, so the answer must stay up for longer than that takes.
  const app = await serve({ revealMs: 3_000 }, { webRoot: out })
  try {
    const [a, b] = await versus(app.url, { ...duel, seriesId: 'attack-on-titan', categories: ['scenes'], count: 1 }), k = a.page.keyboard
    await a.until("room.phase === 'active'")
    assert.equal(await a.page.evaluate(() => document.activeElement?.id), 'q', 'field is focused')
    await k.press('Enter'); await k.type('zzzzqq'); await k.press('Enter'); assert.match(await a.page.textContent('#note'), /No match/); assert.deepEqual(await a.read('metrics.sent'), [])
    await a.page.fill('#q', 'narutp'); assert.match(await a.page.textContent('[aria-selected=true]'), /^Naruto \(/)
    await k.press('Escape'); assert.equal(await a.page.locator('[role=option]').count(), 0)
    // Composition: Enter that confirms IME text must not submit.
    await a.page.evaluate(() => document.getElementById('q')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))); assert.deepEqual(await a.read('metrics.sent'), [])
    await a.page.fill('#q', 'naruto'); await k.press('ArrowDown'); const manual = await a.page.textContent('[aria-selected=true]'); assert.match(manual, /Naruto Shippuden|Boruto/)
    await k.press('Enter'); await a.until('metrics.replies.length === 1')
    assert.notEqual((await a.read('metrics.sent'))[0], 'naruto', 'manual highlight wins')
    await k.type('jjk'); await k.press('Enter'); await a.until('metrics.replies.length === 2')
    assert.match(await a.page.textContent('#note'), /Not Jujutsu Kaisen/); assert.equal(await a.page.inputValue('#q'), '')
    await k.type('attac'); await a.page.evaluate(() => { for (let i = 0; i < 3; i++) document.getElementById('q')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: i > 0, bubbles: true })) })
    await a.until('metrics.replies.length === 3')
    assert.deepEqual((await a.read('metrics.sent')).slice(1), ['jujutsu-kaisen', 'attack-on-titan']); assert.deepEqual(await a.read('metrics.replies'), ['retry', 'retry', 'locked'])
    assert.equal(await b.read('room.reveal'), null); await b.page.fill('#q', 'aot'); await b.page.tap('[role=option]')
    await b.until('room.reveal'); await a.until('room.reveal'); assert.deepEqual(await a.read('room.reveal'), await b.read('room.reveal'))
    return 'keyboard, touch, IME and private retry passed'
  } finally { await app.stop() }
}
const transitions = async () => {
  const app = await serve({ revealMs: 50, leadMs: 300 }, { webRoot: out })
  try {
    const players = await versus(app.url, { ...duel, count: 30 }, true)
    for (let i = 0; i < 30; i++) await Promise.all(players.map(async p => {
      await p.until(`metrics.start.length === ${i + 1}`)
      await p.send({ type: 'pass', matchId: await p.read('room.matchId'), instanceId: await p.read('question.instanceId') })
    }))
    const all = async (f: string) => (await Promise.all(players.map(p => p.read(f)))).flat() as number[]
    const start = await all('metrics.start'), prep = await all('metrics.prepare')
    assert.ok(start.every(v => v >= 0), 'nothing appears before the shared start')
    return {
      profile, startToVisibleCallbackMs: { samples: start.length, p50: p50(start), p95: p95(start), target: 100 },
      prepareMs: { samples: prep.length, p50: p50(prep), p95: p95(prep), firstQuestion: Math.round(Math.max(...await Promise.all(players.map(p => p.read('metrics.prepare[0]'))))) , target: 2000 },
      note: 'Measured in requestAnimationFrame callbacks, not on a physical display. Fixture images are far smaller than real artwork.'
    }
  } finally { await app.stop() }
}
/** Runs alone, after everything else, so other tabs cannot distort it. */
const typing = async () => {
  const app = await serve({}, { webRoot: out })
  try {
    const [a, b] = await versus(app.url, { ...duel, seriesId: 'attack-on-titan', categories: ['scenes'], count: 1 }, true)
    await a.until("room.phase === 'active'"); await b.context.close()
    for (const q of ['attack on titn', 'shingeki no', 'narutp shipp', 'fullmetl alch', 'kimetsu no y', 'hunter x hun', 'sword art onl', 'cowboy bebpo']) { await a.page.fill('#q', ''); await a.page.type('#q', q, { delay: 40 }) }
    const shown = await a.read('metrics.search') as number[], compute = await a.read('metrics.compute') as number[]
    return { profile, titles: 120, samples: shown.length, inputToResultsMs: { p50: p50(shown), p95: p95(shown), target: 50 }, searchOnlyMs: { p50: p50(compute), p95: p95(compute) } }
  } finally { await app.stop() }
}
const zoom = async () => {
  const content = new ContentStore({ fixtures: true })
  content.current = { ...content.current, questions: content.current.questions.filter(q => q.category === 'places' && q.target === 'anime').map(q => ({ ...q, presentations: q.presentations.filter(p => p.kind === 'zoom') })) }
  const app = await startServer({ host: '127.0.0.1', port: 0, database: ':memory:', production: false, fixtures: true, drafts: false, password: null, origins: [], trustProxy: false, maxRooms: 10, webRoot: out, timing: { ...defaultTiming, leadMs: 300, revealMs: 60 } }, content)
  try {
    const [a, b] = await versus(`http://127.0.0.1:${app.port}`, { ...duel, count: 1 })
    await a.until("room.phase === 'active'")
    const before = a.requests.length; assert.equal(a.requests.filter((u, i, all) => all.indexOf(u) !== i).length, 0); assert.equal(before, 1, 'one transfer for the cold question')
    await a.until('metrics.stages.length === 2', 10_000)
    await a.page.setViewportSize({ width: 844, height: 390 }) // rotate mid-clue
    await a.until('metrics.stages.length === 3', 10_000)
    assert.equal(a.requests.length, before, 'no image request at either reveal')
    const stages = await a.read('metrics.stages') as { stage: number; late: number }[]
    assert.deepEqual(stages.map(s => s.stage), [0, 1, 2]); assert.ok(stages.every(s => s.late >= 0 && s.late < 100))
    await b.context.close()
    return { imageRequests: before, revealDelaysMs: stages.map(s => Math.round(s.late)) }
  } finally { await app.stop() }
}
fixtures()
const names = ['keyboard', 'transitions', 'zoom', 'typing']
const results: PromiseSettledResult<unknown>[] = await Promise.allSettled([keyboard(), transitions(), zoom()])
results.push(...await Promise.allSettled([typing()]))
await browser.close()
const report = Object.fromEntries(results.map((r, i) => [names[i], r.status === 'fulfilled' ? r.value : `FAILED: ${(r.reason as Error).stack}`]))
writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
process.exit(results.some(r => r.status === 'rejected') ? 1 : 0)
