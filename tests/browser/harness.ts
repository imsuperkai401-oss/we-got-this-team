// Bare browser harness for readiness, keyboard and network tests. NOT the production UI.
import { createAniqClient } from '../../packages/client/index.ts'
import type { Question, Room, SearchCatalogue, SearchEntry } from '../../packages/contracts/index.ts'
import { stageAt } from '../../packages/rules/index.ts'
import { prepare, search } from '../../packages/search/index.ts'

const $ = (id: string) => document.getElementById(id)!
const input = $('q') as HTMLInputElement, list = $('list'), pic = $('pic'), note = $('note')
const client = createAniqClient(location.origin)
const metrics = { search: [] as number[], compute: [] as number[], start: [] as number[], stages: [] as { stage: number; late: number; width: number }[], prepare: [] as number[], sent: [] as string[], replies: [] as string[] }
let catalogue: SearchCatalogue | null = null, question: Question | null = null, room: Room | null = null
let images = new Map<string, HTMLImageElement>(), rows: SearchEntry[] = [], active = 0, manual = false, shown = -1, sending = false
const cache = new Map<string, Promise<HTMLImageElement>>()

const load = (url: string) => {
  let hit = cache.get(url)
  if (!hit) { const i = new Image(); i.alt = ''; i.src = url; hit = i.decode().then(() => i); hit.catch(() => cache.delete(url)); cache.set(url, hit) }
  return hit
}
const render = () => {
  list.replaceChildren(...rows.map((r, i) => {
    const d = document.createElement('div')
    d.id = `o${i}`; d.role = 'option'; d.ariaSelected = String(i === active); d.textContent = r.label + (r.detail ? ` (${r.detail})` : '')
    d.onpointerdown = e => { e.preventDefault(); void submit(r) }
    return d
  }))
  input.setAttribute('aria-expanded', String(rows.length > 0))
  if (rows.length) input.setAttribute('aria-activedescendant', `o${active}`); else input.removeAttribute('aria-activedescendant')
}
const find = () => { rows = catalogue ? search(catalogue, input.value) : []; active = 0; manual = false }
const submit = async (picked?: SearchEntry) => {
  if (!picked) { const kept = manual ? rows[active] : undefined; if (!kept) find(); picked = kept ?? rows[0] } // recompute against the current text
  if (!input.value.trim()) return
  if (!picked) { note.textContent = 'No match — keep typing'; return }
  if (!question || sending) return
  const typed = input.value, asked = question.instanceId
  sending = true; metrics.sent.push(picked.id)
  try {
    const r = await client.send({ type: 'guess', selectedId: picked.id, matchId: room!.matchId!, instanceId: asked })
    if (question?.instanceId !== asked || r.type !== 'ack') return
    metrics.replies.push(r.status)
    note.textContent = r.status === 'retry' ? `Not ${picked.label}. Try again.` : 'Locked in'
    if (input.value === typed) { input.value = ''; rows = []; render() } // keep anything typed since
  } catch (e) { metrics.replies.push((e as { code?: string }).code ?? 'error') } finally { sending = false }
}
input.addEventListener('input', () => {
  const t = performance.now()
  find(); metrics.compute.push(performance.now() - t); render()
  requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => metrics.search.push(performance.now() - t); c.port2.postMessage(0) })
})
input.addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return
  if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) void submit() }
  if (e.key === 'Escape') { rows = []; render() }
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows.length) { e.preventDefault(); active = (active + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length; manual = true; render() }
})
const present = (stage: number) => {
  const s = question!.stages[stage]!, img = images.get(s.assetIds.at(-1)!)!, [x, y, w, h] = s.crop ?? [0, 0, 1, 1]
  for (const i of images.values()) if (i !== img) i.style.visibility = 'hidden'
  img.style.width = `${100 / w}%`; img.style.left = `${-x / w * 100}%`; img.style.top = `${-y / h * 100}%`; img.style.visibility = 'visible'
}
const loop = () => {
  if (question && room?.startAt && ['scheduled', 'active'].includes(room.phase)) {
    const t = client.serverNow() - room.startAt
    if (t >= 0) {
      const s = stageAt(question.stages, t)
      if (s !== shown) {
        shown = s; present(s)
        const due = room.startAt + question.stages[s]!.atMs, width = pic.clientWidth
        requestAnimationFrame(() => { const late = client.serverNow() - due; if (s === 0) metrics.start.push(late); metrics.stages.push({ stage: s, late, width }) })
      }
      $('clock').textContent = Math.max(0, (question.durationMs - t) / 1000).toFixed(3)
    }
  }
  requestAnimationFrame(loop)
}
client.subscribe(async m => {
  if (m.type !== 'snapshot') return
  room = m.room; $('phase').textContent = room.phase
  if (room.phase !== 'preparing' || !room.question || room.question.instanceId === question?.instanceId) return
  const q = question = room.question, matchId = room.matchId!, began = performance.now()
  shown = -1; note.textContent = ''; input.value = ''; rows = []; render(); input.focus()
  if (q.input.kind === 'search') { const c = await client.catalogue(q.input.target, q.input.catalogueVersion); prepare(c); catalogue = c }
  try {
    const ready = await Promise.all(q.assets.map(async a => [a.id, await load(a.url)] as const))
    if (question !== q) return
    images = new Map(ready)
    for (const i of images.values()) i.style.visibility = 'hidden'
    pic.replaceChildren(...images.values())
    metrics.prepare.push(performance.now() - began)
    await client.send({ type: 'prepared', matchId, instanceId: q.instanceId, hashes: q.assets.map(a => a.hash) })
    for (const a of (await client.upcoming()).assets) load(a.url).catch(() => {})
  } catch { if (question === q) await client.send({ type: 'fault', reason: 'decode', matchId, instanceId: q.instanceId }).catch(() => {}) }
})
requestAnimationFrame(loop)
Object.assign(globalThis, { aniq: { client, metrics, get question() { return question }, get room() { return room } } })
