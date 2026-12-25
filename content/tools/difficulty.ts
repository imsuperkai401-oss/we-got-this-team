// npm run content:difficulty [-- <database>] : the administrator's report from a local database, as JSON. The server offers the same at /api/v1/admin/report.
import { existsSync } from 'node:fs'
import { calibrate, shiftsFrom, usablePlays } from '../../apps/server/src/calibrate.ts'
import { ContentStore } from '../../apps/server/src/content.ts'
import { difficultyReport } from '../../apps/server/src/report.ts'
import { Store } from '../../apps/server/src/store.ts'

const file = process.argv[2] ?? process.env.ANIQ_DB ?? 'data/aniq.sqlite'
if (!existsSync(file)) { console.error(`No database at ${file}`); process.exit(2) }
const store = new Store(file), content = new ContentStore({ drafts: true }), base = content.current
content.calibrate(shiftsFrom(calibrate(usablePlays(store.plays()).plays, new Map(base.questions.map(q => [q.id, q.difficulty.score]))), base.questions))
console.log(JSON.stringify(difficultyReport(store, content.current, content.stats().modes), null, 2))
store.close()
