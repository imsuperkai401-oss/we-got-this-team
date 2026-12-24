import { loadConfig } from './config.ts'
import { startServer } from './server.ts'

const config = loadConfig()
const app = await startServer(config)
const stats = app.content.stats()
console.log(`AniQ listening on http://localhost:${app.port}`)
console.log(`Playable pictures: ${stats.playable.questions}${stats.fixturesEnabled ? ` (plus ${stats.fixtures} neutral TEST FIXTURES, integration use only)` : ''}${stats.drafts ? ` (plus ${stats.drafts} UNAPPROVED DRAFTS, preview only)` : ''}`)
for (const i of app.content.issues.filter(i => i.level === 'error')) console.warn(`content error ${i.where}: ${i.message}`)
process.on('SIGHUP', () => {
  try { app.content.reload(); console.log(`Content reloaded: ${app.content.stats().playable.questions} playable`) } catch (e) { console.error('Content reload failed; keeping the current version', e) }
})
let stopping = false
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { if (!stopping) { stopping = true; void app.stop().then(() => process.exit(0)) } })
