import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SearchCatalogue } from '../packages/contracts/index.ts'
import { normalize, prepare, search } from '../packages/search/index.ts'
import { fixtures } from './support/world.ts'

const small: SearchCatalogue = { version: 'v', kind: 'anime', entries: [
  { id: 'aot', label: 'Attack on Titan', aliases: ['Shingeki no Kyojin', '進撃の巨人', 'AoT'] },
  { id: 'nar', label: 'Naruto', aliases: ['ナルト'] },
  { id: 'nsh', label: 'Naruto Shippuden', aliases: ['ナルト 疾風伝'] },
  { id: 'jjk', label: 'Jujutsu Kaisen', aliases: ['JJK', '呪術廻戦'] },
  { id: 'kny', label: 'Demon Slayer', aliases: ['Kimetsu no Yaiba', '鬼滅の刃'] },
  { id: 'k', label: 'K', aliases: [] }, { id: 'kon', label: 'K-On!', aliases: ['けいおん!'] },
  { id: 'pkm', label: 'Pokémon', aliases: [] }, { id: 'hxh1', label: 'Hunter x Hunter', aliases: [], detail: '1999' },
  { id: 'hxh2', label: 'Hunter x Hunter', aliases: [], detail: '2011' }
] }
const real = () => fixtures().current.catalogues.anime!
const top = (c: SearchCatalogue, q: string) => search(c, q)[0]?.label

for (const [name, catalogue] of [['brief fixture', () => small], ['full catalogue', real]] as const) test(`brief examples: ${name}`, () => {
  assert.equal(top(catalogue(), 'attac'), 'Attack on Titan')
  assert.equal(top(catalogue(), 'jjk'), 'Jujutsu Kaisen')
  assert.match(top(catalogue(), 'kimetsu no yaiba')!, /^Demon Slayer/)
  assert.equal(top(catalogue(), 'narutp'), 'Naruto')
  assert.ok(search(catalogue(), 'narutp').some(e => e.label === 'Naruto Shippuden'))
})
test('accents, width, punctuation and Japanese', () => {
  assert.equal(top(small, 'pokemon'), 'Pokémon')
  assert.equal(top(small, 'ＮＡＲＵＴＯ'), 'Naruto')
  assert.equal(top(small, 'hunter×hunter'), 'Hunter x Hunter')
  assert.equal(top(small, 'kon'), 'K-On!')
  assert.equal(top(small, '進撃'), 'Attack on Titan')
  assert.equal(top(small, 'ナルト'), 'Naruto')
  assert.notEqual(normalize('が'), normalize('か'), 'voicing marks carry meaning')
  assert.equal(normalize('Kōtarō'), 'kotaro')
  assert.equal(normalize('ｶﾞ'), normalize('ガ'))
})
test('one-character title, transposition, typos, no match', () => {
  assert.equal(top(small, 'k'), 'K')
  assert.equal(top(small, 'nartuo'), 'Naruto')
  assert.equal(top(small, 'atack on titn'), 'Attack on Titan')
  assert.equal(top(small, 'jujustu kaisen'), 'Jujutsu Kaisen')
  assert.deepEqual(search(small, 'zzzzqq'), [])
  assert.deepEqual(search(small, 'nrx'), [], 'three characters allow no typo')
  for (const blank of ['', '   ', '!!!']) assert.deepEqual(search(small, blank), [])
})
test('grouping, limit and collisions', () => {
  assert.ok(search(real(), 'a').length === 5)
  const hits = search(small, 'naruto')
  assert.equal(new Set(hits.map(h => h.id)).size, hits.length)
  assert.deepEqual(search(small, 'hunter x hunter').slice(0, 2).map(h => h.detail), ['1999', '2011'])
})
test('order never depends on catalogue order or on anything but the query', () => {
  const reversed = { ...small, entries: [...small.entries].reverse() }
  for (const q of ['a', 'n', 'naruto', 'hunter', 'k', 'kai', 'shingeki', 'narutp']) assert.deepEqual(search(small, q).map(e => e.id), search(reversed, q).map(e => e.id))
  assert.equal(search.length, 2, 'no answer or match parameter exists')
})
test('server-side timing guard on a 2,000-title catalogue', () => {
  const words = ['sky', 'blade', 'academy', 'dragon', 'moon', 'story', 'hero', 'garden', 'night', 'city', 'spirit', 'music']
  const big: SearchCatalogue = { version: 'b', kind: 'anime', entries: Array.from({ length: 2000 }, (_, i) => ({ id: `e${i}`, label: `${words[i % 12]} ${words[(i * 7 + 3) % 12]} ${i}`, aliases: [`alias ${words[(i * 5) % 12]} ${i}`, `別名 ${i}`] })) }
  prepare(big)
  const times: number[] = []
  for (let n = 0; n < 20; n++) for (const q of ['d', 'dra', 'dragno', 'moon stry', 'acadmey nihgt', 'zzzzzzzzzz']) { const t = performance.now(); search(big, q); times.push(performance.now() - t) }
  times.sort((a, b) => a - b)
  const p95 = times[Math.floor(times.length * .95)]!
  console.log(`search p95 in Node, 2,000 titles: ${p95.toFixed(1)} ms`)
  assert.ok(p95 < 50)
})
