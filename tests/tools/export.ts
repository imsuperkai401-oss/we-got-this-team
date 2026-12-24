// Portable source archive: everything needed to install, test and run. No dependencies, builds, data or secrets.
import { execFileSync } from 'node:child_process'
import { copyFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const out = join(tmpdir(), `aniq-${process.pid}.tar.gz`)
execFileSync('tar', ['--exclude=./node_modules', '--exclude=./data', '--exclude=./content/build', '--exclude=./.git', '--exclude=./.env', '--exclude=./aniq-source.tar.gz', '--exclude=./content/packs/*/originals', '--exclude=./apps/web/public/app.js', '--exclude=*.log', '-czf', out, '.'])
copyFileSync(out, 'aniq-source.tar.gz'); rmSync(out)
console.log('aniq-source.tar.gz')
