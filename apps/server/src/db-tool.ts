// Looks after the permanent database. Reads DATABASE_URL, and never prints it.
//   npm run db -- check               is it reachable, and what does it hold
//   npm run db -- backup <file>       writes everything to one file. It holds password hashes, so keep it private
//   npm run db -- restore <file>      loads a backup into an empty database, for example at another provider
//   npm run db -- rollback <sqlite>   takes a local database file back to the version before accounts, keeping a copy
import { chmodSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import pg from 'pg'
import { rollbacks } from './schema.ts'

const connect = async (url: string | undefined) => {
  if (!url) throw new Error('Set DATABASE_URL first')
  const at = new URL(url)
  if (!['localhost', '127.0.0.1', '[::1]'].includes(at.hostname)) at.searchParams.set('sslmode', 'verify-full')
  const c = new pg.Client({ connectionString: at.href, connectionTimeoutMillis: 20_000 })
  await c.connect(); return c
}
export const dbTool = async (args: string[], url = process.env.DATABASE_URL): Promise<string> => {
  const [command, file] = args
  if (command === 'rollback') {
    if (!file || !existsSync(file)) throw new Error('Name an existing SQLite file. Stop the server first')
    const db = new DatabaseSync(file), at = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, sql = rollbacks[at]
    if (!sql) { db.close(); throw new Error(`No way back is known from version ${at}`) }
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    const copy = `${file}.v${at}.bak`
    if (existsSync(copy)) { db.close(); throw new Error(`${copy} already exists. Move it away first`) }
    copyFileSync(file, copy)
    try { db.exec(`PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE; ${sql}; PRAGMA user_version=${at - 1}; COMMIT`) } finally { db.close() }
    return `${file} is back at version ${at - 1}. Accounts, friends and longer statistics are only in ${copy} now.`
  }
  if (!['check', 'backup', 'restore'].includes(command ?? '') || (command !== 'check' && !file)) throw new Error('Use: check | backup <file> | restore <file> | rollback <sqlite file>')
  const c = await connect(url)
  try {
    const there = (await c.query("SELECT to_regclass('aniq_rows') IS NOT NULL AS here")).rows[0].here as boolean
    if (command === 'check') {
      if (!there) return 'Connected. The database is empty; the server fills it at its first start.'
      const rows = (await c.query('SELECT tbl, COUNT(*)::int n FROM aniq_rows WHERE data IS NOT NULL GROUP BY tbl ORDER BY tbl')).rows, size = (await c.query("SELECT pg_size_pretty(pg_total_relation_size('aniq_rows')) s")).rows[0].s
      return ['Connected.', ...rows.map(r => `${r.tbl.padEnd(16)} ${r.n}`), `Size on disk     ${size}`].join('\n')
    }
    if (command === 'backup') {
      if (existsSync(file!)) throw new Error(`${file} already exists`)
      const rows = there ? (await c.query('SELECT tbl, key, data FROM aniq_rows WHERE data IS NOT NULL ORDER BY rev')).rows : []
      writeFileSync(file!, rows.map(r => JSON.stringify(r) + '\n').join(''), { mode: 0o600 }); chmodSync(file!, 0o600)
      return `${rows.length} records written to ${file}. Keep this file private.`
    }
    if (there && (await c.query('SELECT 1 FROM aniq_rows LIMIT 1')).rowCount) throw new Error('This database already holds records. Restore only into an empty one')
    const rows = readFileSync(file!, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as { tbl: string; key: string; data: unknown })
    await c.query('BEGIN')
    await c.query('CREATE TABLE IF NOT EXISTS aniq_rows(tbl text NOT NULL, key text NOT NULL, data jsonb, origin text NOT NULL, rev bigint NOT NULL, at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tbl, key))')
    for (let i = 0; i < rows.length; i += 500) await c.query("INSERT INTO aniq_rows(tbl, key, data, origin, rev) SELECT x.e->>'tbl', x.e->>'key', x.e->'data', 'restore', $2::bigint + x.n FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS x(e, n)", [JSON.stringify(rows.slice(i, i + 500)), i])
    await c.query('COMMIT')
    return `${rows.length} records restored.`
  } finally { await c.end() }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) dbTool(process.argv.slice(2)).then(console.log, e => { console.error(e instanceof Error ? e.message : e); process.exit(1) })
