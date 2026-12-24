// node content/tools/sets.ts <pack directory>
// Builds Guess the Show, Anime DNA and Connecting Images questions from pictures already in an ingested pack.
// Repeatable: sets made earlier by this tool (IDs starting "set-") are replaced.
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { contentRoot } from '../../apps/server/src/content.ts'
import { hamming } from '../../apps/server/src/content-schema.ts'
import type { Pack, PackSource, Presentation, QuestionSource } from '../../apps/server/src/content-schema.ts'

const dir = resolve(process.argv[2] ?? ''), file = join(dir, 'pack.json')
const source = JSON.parse(readFileSync(file, 'utf8')) as PackSource
const built = JSON.parse(readFileSync(join(contentRoot, 'build', source.pack, 'pack.json'), 'utf8')) as Pack
// A title question is about the show, so Revenge can later ask for it with another picture.
const singles = source.questions.filter(q => !q.id.startsWith('set-')).map(q => q.target === 'anime' ? { ...q, subjectId: q.animeId } : q), look = new Map(built.assets.map(a => [a.id, a.dhash]))
const at = [0, 7000, 14000]
const present = (kind: 'ladder' | 'dna' | 'connect', a: string[]): Presentation => ({
  id: kind, version: 1, kind, notes: kind === 'connect' ? ['Three scenes together'] : ['A scene', 'Another scene', kind === 'dna' ? 'Key art' : 'A third scene'],
  stages: kind === 'connect' ? [{ atMs: 0, assetIds: a, effect: 'still' }] : at.map((atMs, i) => ({ atMs, assetIds: kind === 'dna' ? a.slice(0, i + 1) : [a[i]!], effect: 'still' as const }))
})
const sets: QuestionSource[] = []
for (const animeId of new Set(source.assets.map(a => a.animeId))) {
  const model = singles.find(q => q.animeId === animeId)
  if (!model) continue
  // Lookalike frames would waste a clue.
  const pick: string[] = []
  for (const a of source.assets) if (a.animeId === animeId && look.has(a.id) && pick.every(p => hamming(look.get(p)!, look.get(a.id)!) > 8)) pick.push(a.id)
  const art = pick.filter(i => i.endsWith('-c')), scenes = pick.filter(i => !i.endsWith('-c'))
  const add = (category: 'show' | 'dna' | 'connect', kind: 'ladder' | 'dna' | 'connect', ids: string[]) => sets.push({
    id: `set-${category}-${animeId}`, category, target: 'anime', acceptedIds: [animeId], answer: model.answer, explanation: model.explanation, animeId,
    subjectId: animeId, tier: model.tier, rationale: 'Popularity of the show; set assembled automatically', spoilerScope: model.spoilerScope,
    ...(category === 'connect' && model.tier === 'hard' ? { boss: true } : {}), presentations: [present(kind, ids)],
    review: { status: 'draft', notes: 'Assembled automatically from pictures checked one by one. The set itself was not reviewed. For private play only.' }
  })
  if (scenes.length >= 3) { add('show', 'ladder', scenes.slice(0, 3)); add('connect', 'connect', scenes.slice(-3)) }
  if (scenes.length >= 2 && art.length) add('dna', 'dna', [scenes[1]!, scenes[0]!, art[0]!])
}
const rows = (xs: unknown[]) => xs.map(x => JSON.stringify(x)).join(',\n')
writeFileSync(file, `{"pack":${JSON.stringify(source.pack)},"version":${source.version},\n"assets":[\n${rows(source.assets)}\n],\n"questions":[\n${rows([...singles, ...sets])}\n]}\n`)
const n = (c: string) => sets.filter(q => q.category === c).length
console.log(`${singles.length} single pictures; sets: ${n('show')} show, ${n('dna')} DNA, ${n('connect')} connect, ${sets.filter(q => q.boss).length} usable as a boss`)
