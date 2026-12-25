// A real, throwaway Postgres for the tests that need one. Skipped where Postgres is not installed.
import { execFileSync, spawnSync } from 'node:child_process'
import { chownSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'

const root = '/usr/lib/postgresql', bin = process.env.PG_BIN ?? (existsSync(root) ? readdirSync(root).sort((a, b) => Number(b) - Number(a)).map(v => join(root, v, 'bin')).find(d => existsSync(join(d, 'initdb'))) : undefined)
export const noPostgres = bin ? false : 'Postgres is not installed'
export const startPostgres = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aniq-pg-')), data = join(dir, 'data'), who: { uid?: number; gid?: number } = {}
  // Postgres refuses to run as root.
  if (process.getuid?.() === 0) { who.uid = Number(execFileSync('id', ['-u', 'postgres'])); who.gid = Number(execFileSync('id', ['-g', 'postgres'])); chownSync(dir, who.uid, who.gid) }
  const run = (cmd: string, args: string[]) => { const r = spawnSync(join(bin!, cmd), args, { ...who, cwd: dir, stdio: 'ignore' }); if (r.status) throw new Error(`${cmd} failed (${r.status})`) }
  const port = await new Promise<number>(ok => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)) }) })
  run('initdb', ['-D', data, '-U', 'aniq', '-A', 'trust', '--no-sync'])
  const up = () => run('pg_ctl', ['-D', data, '-w', '-l', join(dir, 'log'), '-o', `-p ${port} -k ${dir} -h 127.0.0.1 -c fsync=off`, 'start']), down = () => run('pg_ctl', ['-D', data, '-w', '-m', 'immediate', 'stop'])
  up()
  const url = `postgres://aniq@127.0.0.1:${port}/postgres`
  let live = true
  return {
    url, down: () => { if (live) down(); live = false }, up: () => { if (!live) up(); live = true },
    query: async (sql: string, values: unknown[] = []) => { const c = new pg.Client({ connectionString: url }); await c.connect(); try { return (await c.query(sql, values)).rows as any[] } finally { await c.end() } },
    stop: () => { if (live) down(); live = false; rmSync(dir, { recursive: true, force: true }) }
  }
}
