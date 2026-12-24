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
test('order depends only on the shared catalogue and the query, never on the question', () => {
  const copy = structuredClone(small)
  for (const q of ['a', 'n', 'naruto', 'hunter', 'k', 'kai', 'shingeki', 'narutp']) assert.deepEqual(search(small, q).map(e => e.id), search(copy, q).map(e => e.id))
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

const first = (kind: 'anime' | 'character', cases: string) => {
  const c = fixtures().current.catalogues[kind]!, wrong: string[] = []
  for (const line of cases.trim().split('\n')) { const [queries, id] = line.split('>').map(s => s.trim()); for (const q of queries!.split(',')) if (search(c, q)[0]?.id !== id) wrong.push(`${q.trim()} gave ${search(c, q)[0]?.id}, not ${id}`) }
  assert.deepEqual(wrong, [])
}
test('shows: abbreviations, other languages, punctuation and mistakes', () => first('anime', `
  aot, snk, titan, shingeki, atack on titan, attack titan, 進撃 > attack-on-titan
  fma, fullmetal, fullmetl alchemist, alchemist > fullmetal-alchemist
  fmab, brotherhood > fullmetal-alchemist-brotherhood
  jjk, jujitsu kaisen, jujutsu > jujutsu-kaisen
  mha, bnha, boku no hero, my hero > my-hero-academia
  op, one peice, onepiece > one-piece
  sao, sword art > sword-art-online
  hq, haikyuu, haikyu!!, haikyū > haikyu
  cg, code geas, code-geass > code-geass
  dbz > dragon-ball-z
  ubw, fsn, fate stay night > fate-stay-night-unlimited-blade-works
  steins;gate, steinsgate, steins gate > steins-gate
  re:zero, rezero, re zero > re-zero
  kon, k-on, k on > k-on
  owari, ons > seraph-of-the-end-vampire-reign
  bokumachi, erased > erased
  oregairu, snafu > my-teen-romantic-comedy-snafu
  kimi no na wa, your name > your-name
  spirited, sen to chihiro > spirited-away
  higurashi, ひぐらし > higurashi-when-they-cry
  danmachi > is-it-wrong-to-try-to-pick-up-girls-in-a-dungeon
  naruto, naurto, ナルト > naruto`))
test('characters: first names, surnames, nicknames and romanisation', () => first('character', `
  eren, eren jaeger, eren yaeger > eren-yeager
  gon > gon-freecss
  gojo, gojou, satoru, gojo satoru > satoru-gojo
  hinata > shoyo-hinata
  kageyama > tobio-kageyama
  uchiha, sasuke, sasuke uchiha > sasuke-uchiha
  todoroki, shoto, shouto > shouto-todoroki
  yagami, light, kira > light-yagami
  luffy, monkey d luffy, ルフィ > monkey-d-luffy
  zoro, roronoa > roronoa-zoro
  l > l-lawliet
  deku, midoriya, izuku > izuku-midoriya
  bakugo, bakugou, katsuki > katsuki-bakugou
  lawliet > l-lawliet
  mikasa akerman, mikasa > mikasa-ackerman
  tanjiro, tanjirou, kamado tanjiro > tanjiro-kamado`))
test('every name in both lists can be found by typing it', () => {
  for (const kind of ['anime', 'character'] as const) {
    const c = fixtures().current.catalogues[kind]!
    for (const e of c.entries) assert.ok(search(c, e.label).some(x => x.label === e.label), e.label)
  }
})
