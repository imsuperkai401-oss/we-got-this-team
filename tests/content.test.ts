import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import sharp from 'sharp'
import { ContentStore, contentRoot, loadCatalogueSources, loadPacks } from '../apps/server/src/content.ts'
import { validatePacks } from '../apps/server/src/content-schema.ts'
import type { Pack, PackSource } from '../apps/server/src/content-schema.ts'
import { loadConfig } from '../apps/server/src/config.ts'
import { ingest } from '../content/tools/ingest.ts'

const { anime, named } = loadCatalogueSources(), base = loadPacks(undefined, true).find(p => p.fixture)!
const broken = (change: (p: Pack) => void) => { const p = structuredClone(base); change(p); return validatePacks([p], anime, named).filter(i => i.level === 'error').map(i => i.message).join('|') }
const pick = (p: Pack, c: string) => p.questions.find(q => q.category === c)!
let root: string
before(() => { root = mkdtempSync(join(tmpdir(), 'aniq-c-')); cpSync(join(contentRoot, 'catalogue'), join(root, 'catalogue'), { recursive: true }); mkdirSync(join(root, 'in')) })
after(() => rmSync(root, { recursive: true }))

test('validator accepts the fixtures and rejects each kind of defect', () => {
  assert.equal(broken(() => {}), '')
  assert.match(broken(p => { p.questions[1]!.id = p.questions[0]!.id }), /Duplicate question ID/)
  assert.match(broken(p => { p.questions[0]!.acceptedIds = [] }), /Empty answer/)
  assert.match(broken(p => { p.questions[0]!.acceptedIds = ['nope'] }), /not in the anime catalogue/)
  assert.match(broken(p => { p.questions[0]!.presentations[1]!.stages[0]!.crop = [.8, .8, .5, .5] }), /outside the image/)
  assert.match(broken(p => { pick(p, 'show').presentations[0]!.stages[2]!.assetIds = pick(p, 'show').presentations[0]!.stages[0]!.assetIds }), /three separate source frames/)
  assert.match(broken(p => { delete p.assets.find(a => a.id === pick(p, 'posters').presentations[0]!.stages[0]!.assetIds[0])!.masks }), /baked title masks/)
  assert.match(broken(p => { p.questions[0]!.presentations[0]!.stages[0]!.assetIds = ['missing'] }), /Missing image/)
  assert.match(broken(p => { delete p.questions[0]!.review.inspectedBy }), /without a named visual inspection/)
  assert.match(broken(p => { const q = p.questions.find(q => q.options)!; q.options![1]!.label = q.options![0]!.label }), /distinct/)
  assert.match(broken(p => { p.assets[1]!.hash = p.assets[0]!.hash }), /Identical image/)
})
test('import bakes masks into every size, verifies hashes and refuses corrupt files', async () => {
  const image = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="800"><defs><pattern id="p" width="60" height="60" patternUnits="userSpaceOnUse"><rect width="60" height="60" fill="#f00"/><rect width="30" height="30" fill="#ff0"/></pattern></defs><rect width="1400" height="800" fill="url(#p)"/></svg>')).png().toBuffer()
  writeFileSync(join(root, 'in/a.png'), image); writeFileSync(join(root, 'in/bad.png'), image.subarray(0, 200))
  const source: PackSource = { pack: 'demo', version: 1, assets: [{ id: 'd1', file: 'a.png', frameId: 'd1', subjectId: 'naruto', animeId: 'naruto', source: 's', credit: 'c', masks: [[0, .5, 1, .5]] }], questions: [{
    id: 'dq1', category: 'posters', target: 'anime', acceptedIds: ['naruto'], answer: 'Naruto', explanation: 'x', animeId: 'naruto', subjectId: 'naruto', tier: 'easy', rationale: 'r', spoilerScope: ['naruto'],
    presentations: [{ id: 'still', version: 1, kind: 'still', stages: [{ atMs: 0, assetIds: ['d1'], effect: 'still' }], notes: ['x'] }], review: { status: 'draft' }
  }] }
  const pack = await ingest(source, join(root, 'in'), root), a = pack.assets[0]!
  assert.deepEqual([a.width, a.variants], [1200, [480, 768]])
  for (const f of ['full', '480', '768']) {
    const { data, info } = await sharp(join(root, 'build/assets', a.hash, `${f}.webp`)).raw().toBuffer({ resolveWithObject: true })
    const at = (y: number) => data[Math.floor(info.height * y) * info.width * info.channels + 30]!
    assert.ok(at(.25) > 200 && at(.75) < 60, `${f} is masked`)
  }
  assert.equal(createHash('sha256').update(readFileSync(join(root, 'build/assets', a.hash, 'full.webp'))).digest('hex').slice(0, 32), a.hash)
  assert.equal(new ContentStore({ root }).current.questions.length, 0, 'drafts are not playable')
  await ingest({ ...source, questions: source.questions.map(q => ({ ...q, review: { status: 'published', inspectedBy: 'Test' } })) }, join(root, 'in'), root)
  const store = new ContentStore({ root }); assert.equal(store.stats().playable.questions, 1); assert.ok(store.intact(a.hash))
  const old = store.current.catalogues.anime!.version
  writeFileSync(join(root, 'catalogue/anime.tsv'), readFileSync(join(root, 'catalogue/anime.tsv'), 'utf8') + 'new-show\tNew Show\t2026\tnew-show\taction\t\n'); store.reload()
  assert.notEqual(store.current.catalogues.anime!.version, old); assert.ok(store.catalogue('anime', old), 'running matches keep their pinned catalogue')
  await assert.rejects(ingest({ ...source, assets: [{ ...source.assets[0]!, file: 'bad.png' }] }, join(root, 'in'), root), /corrupt/)
  await assert.rejects(ingest({ ...source, assets: [{ ...source.assets[0]!, file: '../catalogue/anime.tsv' }] }, join(root, 'in'), root), /outside the originals/)
})
test('fixtures never count as playable and cannot run in production', () => {
  assert.equal(new ContentStore().current.questions.length, 0)
  const saved = { ...process.env }; Object.assign(process.env, { NODE_ENV: 'production', ANIQ_FIXTURES: '1' })
  try { assert.throws(loadConfig, /cannot be enabled/) } finally { process.env = saved }
})

test('draft pictures are off by default and never count as playable', () => {
  const draft = new ContentStore({ drafts: true }), normal = new ContentStore()
  assert.equal(normal.current.questions.filter(q => q.draft).length, 0)
  assert.equal(normal.stats().drafts, 0)
  assert.deepEqual(draft.stats().playable, normal.stats().playable)
  const env = { ...process.env, NODE_ENV: 'production', ANIQ_DRAFTS: '1', ANIQ_PASSWORD: '', ANIQ_DB: ':memory:', PORT: '0' }
  const run = spawnSync(process.execPath, ['apps/server/src/main.ts'], { env, encoding: 'utf8', timeout: 10_000 })
  assert.notEqual(run.status, 0); assert.match(run.stderr, /cannot be enabled in production/)
})
