// Writes an offline review page: every question, every stage, with the exact game crop.
//   npm run content:contact-sheet -- <pack> [--blind]      (--blind hides labels and answers)
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { contentRoot, loadPacks } from '../../apps/server/src/content.ts'
import type { Stage } from '../../packages/contracts/index.ts'

const name = process.argv[2], blind = process.argv.includes('--blind')
const pack = loadPacks(undefined, true).find(p => p.pack === name)
if (!pack) { console.error('Unknown pack. Build it first with content:ingest.'); process.exit(2) }
const esc = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)
const assets = new Map(pack.assets.map(a => [a.id, a]))
const picture = (id: string, s: Omit<Stage, 'baseFactor'>) => {
  const a = assets.get(id)!, [x, y, w, h] = s.crop ?? [0, 0, 1, 1]
  const src = 'data:image/webp;base64,' + readFileSync(join(contentRoot, 'build/assets', a.hash, 'full.webp')).toString('base64')
  const tiles = s.tiles ? [...Array(16).keys()].filter(i => !s.tiles!.includes(i)).map(i => `<i style="left:${i % 4 * 25}%;top:${Math.floor(i / 4) * 25}%"></i>`).join('') : ''
  const blur = s.blurFraction ? `filter:blur(${s.blurFraction * 320}px);` : ''
  return `<div class=f style="aspect-ratio:${a.width * w}/${a.height * h}"><img alt="" src="${src}" style="${blur}width:${100 / w}%;left:${-x / w * 100}%;top:${-y / h * 100}%">${tiles}</div>`
}
const html = `<!doctype html><meta charset=utf-8><title>Contact sheet</title><style>body{font:14px system-ui;margin:16px;background:#fff;color:#111}section{border-top:1px solid #ccc;padding:12px 0}.r{display:flex;gap:8px;flex-wrap:wrap}.f{position:relative;width:320px;overflow:hidden;background:#000}.f img{position:absolute}.f i{position:absolute;width:25%;height:25%;background:#222}</style>` +
  pack.questions.map((q, n) => `<section><b>${blind ? `#${n + 1}` : esc(`${q.id} — ${q.answer} · ${q.category} · ${q.tier} · ${q.review.status}`)}</b>${q.presentations.map(p =>
    `<p>${blind ? '' : esc(p.kind)}</p><div class=r>${p.stages.map((s, i) => `<div>${s.assetIds.map(a => picture(a, s)).join('')}${blind ? '' : `<small>${s.atMs / 1000}s — ${esc(p.notes[i] ?? '')}${s.pixelWidth ? ` (pixel ${s.pixelWidth})` : ''}</small>`}</div>`).join('')}</div>`).join('')}</section>`).join('')
const out = join(contentRoot, 'build', `${name}${blind ? '-blind' : ''}.html`)
writeFileSync(out, html)
console.log(out)
