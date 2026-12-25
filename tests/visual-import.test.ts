import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import {readCuration} from '../apps/server/src/evidence.ts'
import {questionAssets} from '../apps/server/src/content-schema.ts'
import type {PackSource} from '../apps/server/src/content-schema.ts'

test('the visual review imports cleanly and orders only complete existing sets',()=>{
 const load=(name:string)=>JSON.parse(readFileSync(new URL('../content/'+name,import.meta.url),'utf8'))
 const {issues,curation}=readCuration(load('curation/20-visual-review.json'),'visual')
 assert.deepEqual(issues,[])
 const packs:PackSource[]=['anime-wide','anime-cast'].map(p=>load('packs/'+p+'/pack.json'))
 const ids=new Set(packs.flatMap(p=>p.assets.map(a=>a.id)))
 const questions=new Map(packs.flatMap(p=>p.questions).map(q=>[q.id,q]))
 assert.equal(Object.keys(curation.assets).length,150)
 assert.equal(Object.values(curation.assets).filter(a=>a.exclude).length,11)
 for(const id of Object.keys(curation.assets))assert.ok(ids.has(id),id)
 for(const [id,note] of Object.entries(curation.questions)){
   const q=questions.get(id)!
   assert.deepEqual(new Set(note.clueOrder),new Set(questionAssets(q)))
   if(q.category==='dna')assert.ok(note.clueOrder!.at(-1)!.endsWith('-c'))
   assert.ok(note.clueOrder!.every(k=>!curation.assets[k]?.exclude))
 }
})
