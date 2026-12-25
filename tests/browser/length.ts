// The 8 / 12 / 16 / 20 choice on a phone-sized screen: full bot matches at every length, a private room, Quick Match, and where it must not appear.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { lengths, modeInfo, modes } from '../../apps/web/src/modes.ts'
import type { PlayMode } from '../../apps/web/src/modes.ts'
import { defaultTiming } from '../../apps/server/src/config.ts'
import { ContentStore } from '../../apps/server/src/content.ts'
import { startServer } from '../../apps/server/src/server.ts'

const playwright = createRequire(import.meta.url)('playwright'), shots = resolve('data/screens'); mkdirSync(shots, { recursive: true })
const content = new ContentStore({ drafts: true })
if (content.current.questions.length < 100) { console.log('SKIPPED: run npm run content:friends first'); process.exit(0) }
const app = await startServer({ host: '127.0.0.1', port: 0, database: ':memory:', production: false, password: null, fixtures: false, drafts: true, origins: [], trustProxy: false, maxRooms: 20, webRoot: resolve('apps/web/public'), timing: { ...defaultTiming, leadMs: 400, revealMs: 400, questionMs: 5000, connectMs: 5000 } }, content)
const browser = await playwright.chromium.launch(), rank = { easy: 0, medium: 1, hard: 2 }
const open = async (prefs: object, path = '', height = 844) => {
  const page = await (await browser.newContext({ viewport: { width: 390, height }, isMobile: true, hasTouch: true })).newPage(), problems: string[] = []
  page.setDefaultTimeout(20_000); page.on('pageerror', (e: Error) => problems.push(e.message)); page.on('console', (m: any) => { if (m.type() === 'error') problems.push(m.text()) })
  await page.addInitScript((p: string) => { if (!localStorage.getItem('aniq1')) localStorage.setItem('aniq1', p) }, JSON.stringify(prefs)); await page.goto(`http://127.0.0.1:${app.port}/${path}`); await page.locator('header').waitFor()
  return { page, problems }
}
const wide = async (page: any) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sticks out sideways')
const roomOf = async (page: any) => (app.hub as any).roomOf((await page.evaluate(() => fetch('/api/v1/me/progress').then(r => r.json()))).playerId)
const play = (length: number, mode: PlayMode) => async () => {
  const { page, problems } = await open({ mode }); await page.getByRole('button', { name: 'Play a Bot' }).click()
  assert.equal(await page.getByRole('button', { name: '8 questions', exact: true }).getAttribute('aria-pressed'), 'true', '8 unless chosen otherwise')
  const pick = page.getByRole('button', { name: `${length} questions`, exact: true }); await pick.click(); assert.equal(await pick.getAttribute('aria-pressed'), 'true')
  const box = await pick.boundingBox(); assert.ok(box.height >= 44); await wide(page); if (length === 12) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${shots}/length-setup.png` }))
  await page.getByRole('button', { name: /^Easy/ }).click(); let n = 0, last = '', tiers: number[] = []
  for (;;) {
    const now = await page.waitForFunction((last: string) => { if (document.querySelector('.result h1')) return 'result'; const at = document.querySelector('.game small')?.textContent ?? ''; return /^\d/.test(document.querySelector('.clock')?.textContent ?? '') && !document.querySelector('.away') && at !== last ? at : false }, last).then((h: any) => h.jsonValue()) as string
    if (now === 'result') break
    last = now; n++; assert.match(now, new RegExp(`${String(n).padStart(2, '0')} of ${String(length).padStart(2, '0')}`))
    if (n === 1) tiers = (await roomOf(page)).match.deck.map((c: any) => rank[c.question.tier as 'easy']); if (n === length - 1) { await wide(page); await page.waitForTimeout(500); await page.screenshot({ path: `${shots}/length-${length}.png` }) }
    // On a busy computer the short round can end by itself during the tap. That is fine, as long as the match has moved on.
    await page.getByRole('button', { name: 'Pass' }).click({ timeout: 6000 }).catch(async (e: Error) => {
      const at = await page.evaluate(() => document.querySelector('.result h1') ? 'result' : document.querySelector('.game small')?.textContent ?? ''); if (at === now) throw e
    })
  }
  assert.equal(n, length); assert.ok(tiers.slice(0, length * 3 / 4).every(t => t < 2)); assert.deepEqual(tiers, [...tiers].sort())
  await wide(page); await page.screenshot({ path: `${shots}/length-${length}-result.png`, fullPage: true }); assert.deepEqual(problems, []); return `${n} questions played to the result, only the last ${length / 4} hard`
}
const checks: Record<string, () => Promise<string>> = {
  'bot match, 8': play(8, 'rush'), 'bot match, 12': play(12, 'show'), 'bot match, 16': play(16, 'connect'), 'bot match, 20': play(20, 'rush'),
  async 'private room'() {
    const a = await open({ mode: 'dna' }); await a.page.getByRole('button', { name: 'Play Versus' }).click(); await a.page.getByRole('button', { name: '16 questions' }).click()
    await a.page.getByRole('button', { name: 'Create room' }).click(); await a.page.getByText('16 rounds').waitFor(); const code = await a.page.locator('.code').textContent()
    const b = await open({}, `?room=${code}`); await b.page.getByText('16 rounds').waitFor()
    await a.page.getByRole('button', { name: 'Ready', exact: true }).click(); await b.page.getByRole('button', { name: 'Ready', exact: true }).click()
    await b.page.getByText('01 of 16').waitFor(); await a.page.reload(); await a.page.getByText(/of 16/).waitFor(); assert.deepEqual([...a.problems, ...b.problems], []); return 'both players see 16, also after a reload'
  },
  async 'quick match'() {
    const ps = await Promise.all([20, 12, 20].map(length => open({ mode: 'rush', length })))
    for (const p of ps) { await p.page.getByText(/Quick match · (20|12) questions/).waitFor(); await p.page.getByRole('button', { name: /Find a rival/ }).click(); await p.page.waitForTimeout(300) }
    for (const p of [ps[0]!, ps[2]!]) await p.page.getByText('01 of 20').waitFor()
    assert.ok(await ps[1]!.page.getByText('Finding a rival').isVisible()); for (const p of ps) assert.deepEqual(p.problems, []); return 'two players who chose 20 met; the one who chose 12 kept waiting'
  },
  async 'where the choice appears'() {
    const { page, problems } = await open({ length: 20 }), seen: string[] = []; await page.getByRole('button', { name: 'Play a Bot' }).click()
    for (const mode of Object.keys(modes) as PlayMode[]) {
      await page.getByRole('button', { name: /^Game mode/ }).click(); await page.locator('.mode', { has: page.getByText(modes[mode].name, { exact: true }) }).click(); await page.getByRole('button', { name: /^Game mode/ }).filter({ hasText: modes[mode].name }).waitFor()
      const shown = await page.getByText('Number of questions').isVisible(); assert.equal(shown, !!modeInfo(mode).length, mode); if (shown) seen.push(mode)
    }
    assert.deepEqual(lengths, [8, 12, 16, 20]); assert.deepEqual(problems, []); return seen.join(', ')
  },
  async 'too few pictures'() {
    const all = content.current.questions, few = all.filter(q => q.category === 'dna' && q.tier === 'hard').slice(0, 10), rest = all.filter(q => !(q.category === 'dna' && q.tier === 'hard')); all.splice(0, all.length, ...rest, ...few)
    const { page, problems } = await open({ mode: 'dna', difficulty: 'hard', length: 20 }); await page.getByText('Only 10 of 20 pictures are available on Hard.').first().waitFor()
    await page.getByRole('button', { name: 'Play a Bot' }).click(); await page.getByText('Only 10 of 20 pictures are available on Hard.').first().waitFor(); await page.screenshot({ path: `${shots}/length-short.png` })
    await page.getByRole('button', { name: '8 questions', exact: true }).click(); await page.getByText('Only 10 of 20').waitFor({ state: 'detached' }); assert.deepEqual(problems, []); return 'said on the home and setup screens before starting; gone at 8'
  }
}
const names = Object.keys(checks), short = names.pop()! // this one shrinks the shared pool, so it runs last
const out = await Promise.allSettled(names.map(n => checks[n]!())); names.push(short); out.push(...await Promise.allSettled([checks[short]!()]))
for (const [i, r] of out.entries()) console.log(r.status === 'fulfilled' ? `ok    ${names[i]}: ${r.value}` : `FAIL  ${names[i]}: ${(r.reason as Error).stack}`)
await browser.close(); await app.stop(); process.exit(out.some(r => r.status === 'rejected') ? 1 : 0)
