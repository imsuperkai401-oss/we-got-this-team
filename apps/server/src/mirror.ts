// The permanent copy. The game works on local SQLite, which a free host wipes; every lasting row is also kept in Postgres.
// Changes are noted by triggers inside the same local transaction, sent within a second, and resent until Postgres confirms.
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { lasting } from './schema.ts'
import type { Store } from './store.ts'

export class StorageError extends Error {
  /** A Postgres code such as 23505 for a value that must be unique. */
  code: string | undefined
  constructor(message: string, code?: string) { super(message); this.code = code }
}
/** Taken for every write, so revisions are handed out strictly in order even while two servers overlap during a deploy. */
const writeLock = 4_276_801
const setup = `
  CREATE TABLE IF NOT EXISTS aniq_rows(tbl text NOT NULL, key text NOT NULL, data jsonb, origin text NOT NULL, rev bigint NOT NULL, at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tbl, key));
  CREATE INDEX IF NOT EXISTS aniq_rows_rev ON aniq_rows(rev);
  CREATE UNIQUE INDEX IF NOT EXISTS aniq_rows_username ON aniq_rows((data->>'username')) WHERE tbl='accounts' AND data IS NOT NULL;`
const batchRows = 500, batchBytes = 2_000_000, page = 2_000
type Out = { seq: number; tbl: string; key: string }
export type MirrorOptions = { /** How often to look for changes, and how long to keep reading another server's changes after start. */ everyMs?: number; followMs?: number; quiet?: boolean }

export class Mirror {
  /** True once this server holds everything the permanent database had. Accounts only work from then on. */
  ready = false
  /** False while the last attempt to reach Postgres failed. */
  healthy = false
  private readonly origin = randomUUID()
  private readonly pool: pg.Pool
  private readonly store: Store
  private readonly o: Required<MirrorOptions>
  private rev = 0
  private applying = false
  private working: Promise<void> = Promise.resolve()
  private timer: NodeJS.Timeout | undefined
  private wait = 0
  private stopped = false
  private followUntil = 0
  onReady: () => void = () => {}

  constructor(store: Store, url: string, o: MirrorOptions = {}) {
    this.store = store
    this.o = { everyMs: 1_000, followMs: 300_000, quiet: false, ...o }
    const address = new URL(url), local = ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname)
    // Hosts hand out "require", which the driver treats as full verification but warns about. Say what is meant.
    if (!local) address.searchParams.set('sslmode', 'verify-full')
    this.pool = new pg.Pool({ connectionString: address.href, max: 2, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 10_000, statement_timeout: 20_000, application_name: 'aniq' })
    this.pool.on('error', () => { /* an idle connection closed; the next query opens another */ })
    this.watch()
  }
  /** Notes every change to a lasting table. Temporary triggers, so nothing is left behind in the file. */
  private watch() {
    this.store.db.function('aniq_local', () => this.applying ? 0 : 1)
    for (const [t, { key }] of Object.entries(lasting)) {
      const note = (row: string) => { const k = `json_array(${key.map(c => `${row}.${c}`).join(',')})`; return `DELETE FROM outbox WHERE tbl='${t}' AND key=${k}; INSERT INTO outbox(tbl, key) VALUES('${t}', ${k});` }
      this.store.db.exec(`
        CREATE TEMP TRIGGER keep_${t}_i AFTER INSERT ON main.${t} WHEN aniq_local() BEGIN ${note('NEW')} END;
        CREATE TEMP TRIGGER keep_${t}_u AFTER UPDATE ON main.${t} WHEN aniq_local() BEGIN ${note('OLD')} ${note('NEW')} END;
        CREATE TEMP TRIGGER keep_${t}_d AFTER DELETE ON main.${t} WHEN aniq_local() BEGIN ${note('OLD')} END;`)
    }
  }
  private say(message: string, e?: unknown) { if (!this.o.quiet) console[e ? 'error' : 'log'](message, e instanceof Error ? e.message : '') }
  private async query(sql: string, values: unknown[] = []) {
    try { const r = await this.pool.query(sql, values); this.healthy = true; return r.rows as any[] } catch (e) { throw this.failed(e) }
  }
  private failed(e: unknown) {
    const code = (e as { code?: string }).code
    // Five characters is an answer from Postgres itself; anything else means it was not reached.
    if (!code || !/^(2|4)[0-9A-Z]{4}$/.test(code)) this.healthy = false
    return new StorageError(e instanceof Error ? e.message : 'Storage failed', code)
  }
  /** One job at a time, in order. */
  private inTurn<T>(job: () => Promise<T>): Promise<T> {
    const run = this.working.then(job)
    this.working = run.then(() => {}, () => {})
    return run
  }

  /** Loads everything. Gives up waiting after `patience`, but keeps trying in the background. */
  async start(patience = 25_000): Promise<boolean> {
    const until = Date.now() + patience
    for (let n = 0; !this.stopped; n++) {
      try { await this.inTurn(() => this.load()); break } catch (e) {
        this.say('Permanent storage could not be reached; trying again.', e)
        const pause = Math.min(15_000, 500 * 2 ** n)
        if (Date.now() + pause > until) { void this.later(pause); return false }
        await new Promise(ok => setTimeout(ok, pause))
      }
    }
    return this.ready
  }
  private async later(pause: number) {
    await new Promise(ok => { const t = setTimeout(ok, pause); t.unref() })
    if (!this.stopped) await this.start(pause * 2)
  }
  private async write<T>(job: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    let c: pg.PoolClient | undefined
    // The pool only listens to idle connections. Unheard, a connection lost in use would end the whole server.
    const lost = () => {}
    try {
      c = await this.pool.connect(); c.on('error', lost)
      await c.query('BEGIN'); await c.query('SELECT pg_advisory_xact_lock($1)', [writeLock])
      const r = await job(c)
      await c.query('COMMIT'); c.off('error', lost); c.release(); this.healthy = true
      return r
    } catch (e) {
      const failure = this.failed(e)
      // A half-finished connection is thrown away rather than reused.
      if (c) { const clean = await c.query('ROLLBACK').then(() => true, () => false); if (clean) c.off('error', lost); c.release(!clean) }
      throw failure
    }
  }
  private async load() {
    await this.write(c => c.query(setup))
    const { db } = this.store, lazy = Object.keys(lasting).filter(t => lasting[t]!.lazy)
    db.exec('CREATE TEMP TABLE IF NOT EXISTS incoming(n INTEGER PRIMARY KEY, tbl TEXT NOT NULL, key TEXT NOT NULL, data TEXT); DELETE FROM incoming')
    const put = db.prepare('INSERT INTO incoming(tbl, key, data) VALUES(?,?,?)')
    let rev = 0, total = 0
    for (;;) {
      const rows = await this.query('SELECT rev, tbl, key, data::text AS data FROM aniq_rows WHERE rev>$1 AND NOT (tbl=ANY($2)) ORDER BY rev LIMIT $3', [rev, lazy, page])
      this.store.transaction(() => { for (const r of rows) put.run(r.tbl, r.key, r.data) })
      total += rows.length
      if (rows.length) rev = Number(rows.at(-1).rev)
      if (rows.length < page) break
    }
    const known = lazy.length ? await this.query('SELECT tbl, key FROM aniq_rows WHERE tbl=ANY($1)', [lazy]) : []
    this.store.transaction(() => {
      this.apply()
      // A server with a disk of its own may hold rows from before it had permanent storage. Those are sent up.
      for (const r of known) put.run(r.tbl, r.key, null)
      db.exec('CREATE INDEX temp.incoming_key ON incoming(tbl, key)')
      for (const [t, { key }] of Object.entries(lasting)) db.exec(`INSERT OR IGNORE INTO outbox(tbl, key) SELECT '${t}', k FROM (SELECT json_array(${key.join(',')}) k FROM main.${t}) WHERE NOT EXISTS(SELECT 1 FROM incoming i WHERE i.tbl='${t}' AND i.key=k)`)
      db.exec('DROP TABLE incoming')
    })
    this.rev = rev; this.ready = true; this.followUntil = Date.now() + this.o.followMs
    this.say(`Permanent storage connected: ${total} records loaded.`)
    this.onReady()
    this.schedule(this.o.everyMs)
  }
  /** Copies waiting rows into the local tables, oldest first. A row changed here since is newer, so it is left alone. */
  private apply() {
    const { db } = this.store
    this.applying = true
    try {
      db.exec('PRAGMA defer_foreign_keys=ON')
      for (const [t, { key, order }] of Object.entries(lasting)) {
        const columns = new Set((db.prepare(`PRAGMA main.table_info(${t})`).all() as { name: string }[]).map(c => c.name)), kept = new Map<string, ReturnType<typeof db.prepare>>()
        const rows = db.prepare(`SELECT key, data FROM incoming WHERE tbl=? AND NOT EXISTS(SELECT 1 FROM outbox o WHERE o.tbl=incoming.tbl AND o.key=incoming.key) ORDER BY ${order ? `json_extract(data,'$.${order}'),` : ''} n`).all(t) as { key: string; data: string | null }[]
        for (const r of rows) {
          if (r.data === null) { db.prepare(`DELETE FROM main.${t} WHERE ${key.map(c => `${c}=?`).join(' AND ')}`).run(...JSON.parse(r.key)); continue }
          const row = JSON.parse(r.data) as Record<string, any>, names = Object.keys(row).filter(c => columns.has(c)), id = names.join()
          let put = kept.get(id)
          if (!put) {
            const rest = names.filter(c => !key.includes(c))
            kept.set(id, put = db.prepare(`INSERT INTO main.${t}(${id}) VALUES(${names.map(() => '?').join()}) ON CONFLICT(${key.join()}) DO ${rest.length ? `UPDATE SET ${rest.map(c => `${c}=excluded.${c}`).join()}` : 'NOTHING'}`))
          }
          put.run(...names.map(c => row[c]))
        }
      }
    } finally { this.applying = false }
  }
  private receive(rows: { tbl: string; key: string; data: string | null }[]) {
    if (!rows.length) return
    const { db } = this.store
    this.store.transaction(() => {
      db.exec('CREATE TEMP TABLE IF NOT EXISTS incoming(n INTEGER PRIMARY KEY, tbl TEXT NOT NULL, key TEXT NOT NULL, data TEXT); DELETE FROM incoming')
      const put = db.prepare('INSERT INTO incoming(tbl, key, data) VALUES(?,?,?)')
      for (const r of rows) put.run(r.tbl, r.key, r.data)
      this.apply()
      db.exec('DELETE FROM incoming')
    })
  }
  /** Reads what another server wrote since we last looked. */
  private async catchUp() {
    const lazy = Object.keys(lasting).filter(t => lasting[t]!.lazy)
    const rows = await this.query('SELECT rev, tbl, key, origin, CASE WHEN origin=$2 THEN NULL ELSE data::text END AS data FROM aniq_rows WHERE rev>$1 AND NOT (tbl=ANY($3)) ORDER BY rev', [this.rev, this.origin, lazy])
    this.receive(rows.filter(r => r.origin !== this.origin))
    if (rows.length) this.rev = Number(rows.at(-1).rev)
  }
  get waiting(): number { return (this.store.db.prepare('SELECT COUNT(*) n FROM outbox').get() as { n: number }).n }
  private async send() {
    const { db } = this.store
    for (;;) {
      const list = db.prepare('SELECT seq, tbl, key FROM outbox ORDER BY seq LIMIT ?').all(batchRows) as Out[], rows: { tbl: string; key: string; data: unknown }[] = [], sent: number[] = []
      if (!list.length) return
      let bytes = 0
      for (const o of list) {
        const { key } = lasting[o.tbl]!, columns = (db.prepare(`PRAGMA main.table_info(${o.tbl})`).all() as { name: string }[]).map(c => c.name).filter(c => !(o.tbl === 'attempts' && c === 'seq'))
        const r = db.prepare(`SELECT json_object(${columns.map(c => `'${c}',${c}`).join()}) data FROM main.${o.tbl} WHERE ${key.map(c => `${c}=?`).join(' AND ')}`).get(...JSON.parse(o.key)) as { data: string } | undefined
        bytes += r?.data.length ?? 0
        if (sent.length && bytes > batchBytes) break
        rows.push({ tbl: o.tbl, key: o.key, data: r ? JSON.parse(r.data.replaceAll('\\u0000', '')) : null }); sent.push(o.seq)
      }
      await this.write(c => c.query(`INSERT INTO aniq_rows(tbl, key, data, origin, rev)
        SELECT x.e->>'tbl', x.e->>'key', NULLIF(x.e->'data', 'null'::jsonb), $2, (SELECT COALESCE(MAX(rev), 0) FROM aniq_rows) + x.n FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS x(e, n)
        ON CONFLICT(tbl, key) DO UPDATE SET data=excluded.data, origin=excluded.origin, rev=excluded.rev, at=now()`, [JSON.stringify(rows), this.origin]))
      // A row changed again meanwhile has a new number, so it stays in the list.
      this.store.transaction(() => { for (const seq of sent) db.prepare('DELETE FROM outbox WHERE seq=?').run(seq) })
    }
  }
  private schedule(ms: number) {
    clearTimeout(this.timer)
    if (this.stopped) return
    this.timer = setTimeout(() => void this.beat(), ms); this.timer.unref()
  }
  private async beat() {
    const follow = Date.now() < this.followUntil
    try {
      // Nothing to do costs nothing, so an idle database may go to sleep.
      if (this.waiting || follow) await this.inTurn(async () => { await this.send(); if (follow) await this.catchUp() })
      if (this.wait) this.say('Permanent storage is back; everything waiting was saved.')
      this.wait = 0
    } catch (e) {
      if (!this.wait) this.say('Could not save to permanent storage; it will be sent again.', e)
      this.wait = Math.min(30_000, Math.max(1_000, this.wait * 2))
    }
    this.schedule(this.wait || (follow ? Math.max(this.o.everyMs, 2_000) : this.o.everyMs))
  }
  /**
   * For changes nobody may be told about before they are permanent, such as a new username.
   * Reads the latest state, changes it, and returns only once Postgres has it. On failure `undo` runs and the error is thrown.
   */
  critical<T>(change: () => T, undo?: (r: T) => void): Promise<T> {
    if (!this.ready) return Promise.reject(new StorageError('Permanent storage is not ready'))
    return this.inTurn(async () => {
      await this.catchUp()
      await this.send()
      const r = change()
      try { await this.send() } catch (e) { undo?.(r); throw e }
      return r
    })
  }
  /** Reads what the other server wrote just now, for questions whose answer must not be out of date. */
  latest(): Promise<void> { return this.ready ? this.inTurn(() => this.catchUp()) : Promise.reject(new StorageError('Permanent storage is not ready')) }
  /** Fetches rows that are not loaded at start. */
  async fetch(tbl: string, keys: string[][]) {
    if (!this.ready || !keys.length) return
    this.receive((await this.query('SELECT tbl, key, data::text AS data FROM aniq_rows WHERE tbl=$1 AND key=ANY($2) AND data IS NOT NULL', [tbl, keys.map(k => JSON.stringify(k))])))
  }
  flush() { return this.ready ? this.inTurn(() => this.send()) : Promise.resolve() }
  /** Marks a row that may exist only in Postgres as deleted. */
  forget(tbl: string, key: string[]) {
    const k = JSON.stringify(key)
    this.store.db.prepare('DELETE FROM outbox WHERE tbl=? AND key=?').run(tbl, k); this.store.db.prepare('INSERT INTO outbox(tbl, key) VALUES(?,?)').run(tbl, k)
  }
  /** Sends what is left, within a limit, and lets go. */
  async stop(limit = 8_000) {
    this.stopped = true; clearTimeout(this.timer)
    let t: NodeJS.Timeout | undefined
    try { await Promise.race([this.flush(), new Promise((_, bad) => { t = setTimeout(() => bad(new Error('timed out')), limit) })]) } catch (e) { this.say(`Stopped with ${this.waiting} records not yet in permanent storage.`, e) }
    clearTimeout(t)
    await Promise.race([this.pool.end().catch(() => {}), new Promise(ok => setTimeout(ok, 1_000).unref())])
  }
}
