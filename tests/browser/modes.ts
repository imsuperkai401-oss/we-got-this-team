// Plays every selectable mode against a bot, from the menu to the result, on a phone-sized screen with the installed pictures.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { modes } from '../../apps/web/src/modes.ts'
import type { PlayMode } from '../../apps/web/src/modes.ts'
import { defaultTiming } from '../../apps/server/src/config.ts'
import { ContentStore } from '../../apps/server/src/content.ts'
import { startServer } from '../../apps/server/src/server.ts'

const playwright = createRequire(import.meta.url)('playwright'), shots = resolve('data/screens'); mkdirSync(shots, { recursive: true })
const content = new ContentStore({ drafts: true })
if (content.current.questions.length < 100) { console.log('SKIPPED: run npm run content:friends first'); process.exit(0) }
const timing = { ...defaultTiming, leadMs: 500, revealMs: 500, questionMs: 6000, connectMs: 6000, speedrunMs: 9000, mindMs: 6000 }
const app = await startServer({ host: '127.0.0.1', port: 0, database: ':memory:', production: false, password: null, fixtures: false, drafts: true, origins: [], trustProxy: false, maxRooms: 20, webRoot: resolve('apps/web/public'), timing }, content)
const browser = await playwright.chromium.launch()
const answers = new Map(content.current.questions.flatMap(q => q.presentations.flatMap(p => p.stages.flatMap(s => s.assetIds.map(a => [content.current.assets.get(a)!.hash, { text: q.answer, detail: content.current.catalogues[q.target]!.entries.find(e => e.id === q.acceptedIds[0])!.detail ?? '' }] as const)))))

/** `solve` decides which questions are answered; the rest are passed. */
const run = async (list: [PlayMode, (n: number) => boolean][]) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), page = await context.newPage(), problems: string[] = [], out: string[] = []
  page.setDefaultTimeout(15_000); page.on('pageerror', (e: Error) => problems.push(e.message)); page.on('console', (m: any) => { if (m.type() === 'error') problems.push(m.text()) })
  await page.goto(`http://127.0.0.1:${app.port}`); await page.getByRole('button', { name: 'Play a Bot' }).click()
  for (const [mode, solve] of list) {
    await page.getByRole('button', { name: /^Game mode/ }).click()
    if (mode === 'rush') await page.screenshot({ path: `${shots}/modes.png`, fullPage: true })
    await page.locator('.mode', { has: page.getByText(modes[mode].name, { exact: true }) }).click(); await page.getByText(modes[mode].name).first().waitFor()
    if (mode === 'focus') { await page.getByRole('combobox', { name: 'Show' }).selectOption('attack-on-titan'); await page.screenshot({ path: `${shots}/focus-pick.png` }) }
    await page.getByRole('button', { name: /^Easy/ }).click()
    let n = 0, last = '', boss = false
    for (;;) {
      const now = await page.waitForFunction((last: string) => {
        if (document.querySelector('.result h1')) return 'result'
        const h = [...document.querySelectorAll('h2')].some(h => h.textContent === 'Final Boss'); if (h && last !== 'boss') return 'boss'
        const at = document.querySelector('.game small')?.textContent ?? ''
        return document.querySelector('.dial') && /^\d/.test(document.querySelector('.clock')?.textContent ?? '') && !document.querySelector('.away') && at !== last ? at : false
      }, last, { timeout: 15_000 }).then((h: any) => h.jsonValue()) as string
      if (now === 'result') break
      last = now
      if (now === 'boss') { boss = true; await page.screenshot({ path: `${shots}/mode-boss.png` }); await page.getByRole('button', { name: /^Risk|Play free/ }).first().click(); continue }
      if (++n === (mode === 'survival' ? 3 : 1)) { await page.waitForTimeout(250); await page.screenshot({ path: `${shots}/mode-${mode}.png` }) }
      if (solve(n) && mode === 'connect') {
        const id = await page.evaluate(() => fetch('/api/v1/me/progress').then(r => r.json()).then(p => p.playerId)), room = (app.hub as any).roomOf(id)
        for (const l of room.solutionLinks(id)) await page.locator('.link-grid button').nth(room.view().question.assets.findIndex((a: any) => a.id === l)).click()
        const { answer: text, acceptedIds } = room.match.live.card.question, detail = content.current.catalogues.anime!.entries.find(e => e.id === acceptedIds[0])!.detail ?? ''
        await page.getByRole('combobox', { name: /anime/ }).fill(text); await page.getByRole('option').filter({ hasText: text }).filter({ hasText: detail }).first().click()
      } else if (solve(n)) {
        const hash = /([0-9a-f]{32})/.exec((await page.locator('.shot img').first().getAttribute('src'))!)![1]!
        const { text, detail } = answers.get(hash)!; await page.getByRole('combobox', { name: /^Name/ }).fill(text)
        await page.getByRole('option').filter({ hasText: text }).filter({ hasText: detail }).first().click()
      } else await page.getByRole('button', { name: 'Pass' }).click()
    }
    if (mode === 'focus') assert.equal(n, 8)
    const title = await page.locator('.result h1').textContent(); assert.notEqual(title, 'No contest')
    if (mode === 'survival') await page.screenshot({ path: `${shots}/mode-survival-result.png` })
    if (mode === 'mixed') assert.ok(boss, 'the wager screen appeared')
    if (mode === 'tower') { assert.ok(n >= 3); assert.equal(title, 'Victory') /* ends early if the bot falls */ }
    if (mode === 'mastery') assert.ok(n >= 3 && n <= 8)
    out.push(`${modes[mode].name}: ${n} questions, ${title}`)
    await page.getByRole('button', { name: 'Home', exact: true }).click(); await page.getByRole('heading', { name: 'Play a Bot' }).waitFor()
  }
  assert.deepEqual(problems, []); await context.close()
  return out
}
const all = () => true, none = () => false, some = (n: number) => n % 3 !== 0
const plan: [PlayMode, (n: number) => boolean][][] = [
  [['rush', none], ['connect', some], ['revenge', all]], [['show', some], ['dna', some], ['adaptive', all]], [['memory', some], ['survival', none], ['speedrun', all]], [['tower', all], ['mastery', all]], [['mixed', all], ['daily', some]], [['focus', some], ['mindgames', none]]
]
assert.equal(new Set(plan.flat().map(p => p[0])).size, Object.keys(modes).length, 'every mode in the menu is played')
const results = await Promise.allSettled(plan.map(run))
await browser.close(); await app.stop()
for (const r of results) console.log(r.status === 'fulfilled' ? r.value.map(x => `ok    ${x}`).join('\n') : `FAIL  ${(r.reason as Error).stack}`)
process.exit(results.some(r => r.status === 'rejected') ? 1 : 0)
