// Downloads a pack's originals from the address recorded for each picture, so no artwork is stored in the repository.
// node content/tools/fetch.ts <pack directory>
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import type { AssetSource, PackSource } from '../../apps/server/src/content-schema.ts'

const hosts = new Set(['media.kitsu.app', 's4.anilist.co', 'img1.ak.crunchyroll.com'])
/** Fetches what is not there yet and returns the pictures that could not be fetched. */
export const download = <A extends AssetSource>(dir: string, assets: A[]): A[] => {
  const out = resolve(dir, 'originals')
  mkdirSync(out, { recursive: true })
  const todo = assets.filter(a => {
    const u = new URL(a.source), at = resolve(out, a.file)
    if (u.protocol !== 'https:' || !hosts.has(u.hostname) || /["\\\r\n]/.test(a.source + a.file) || !at.startsWith(out + sep)) throw new Error(`Refusing ${a.id}: not an allowed picture address`)
    return !existsSync(at) || !statSync(at).size
  })
  if (todo.length) {
    const list = join(out, '.download')
    writeFileSync(list, todo.map(a => `url = "${a.source}"\noutput = "${resolve(out, a.file)}"`).join('\n'))
    // Six at a time, to be a considerate client. curl also honours any proxy settings.
    try { execFileSync('curl', ['-sfLg', '--proto', '=https', '--retry', '4', '--parallel', '--parallel-max', '6', '--max-filesize', '12000000', '-K', list], { stdio: 'inherit' }) } catch { /* reported below */ }
  }
  const missing = assets.filter(a => !existsSync(resolve(out, a.file)))
  console.log(`${assets.length - missing.length} of ${assets.length} pictures ready${missing.length ? `; missing: ${missing.slice(0, 10).map(a => a.id).join(', ')}` : ''}`)
  return missing
}

if (import.meta.main) {
  const dir = process.argv[2]
  if (!dir || !existsSync(join(dir, 'pack.json'))) { console.error('Usage: npm run content:fetch -- <pack directory>'); process.exit(2) }
  process.exit(download(dir, (JSON.parse(readFileSync(join(dir, 'pack.json'), 'utf8')) as PackSource).assets).length ? 1 : 0)
}
