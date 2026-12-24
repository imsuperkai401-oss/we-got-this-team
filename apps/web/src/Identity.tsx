import { useState } from 'react'
import type { CSSProperties } from 'react'
import { Check } from 'lucide-react'
import { save, useLive } from './live.ts'

const faces = ['you','ren','face0','face1','face2','face3']
const names = ['Frost','Ren','Iris','Ember','Kitsune','Rose']
const colors = ['#95f4ff','#ffc399','#c4afff','#ff9abb','#89ffd2','#ffde82']
const hues = ['Glacier','Sunset','Violet','Sakura','Mint','Solar']
const titles = ['Moon Chaser','Frame Hunter','Night Owl','Scene Scout','Rival','Quiet Storm','No title']
const frames = ['Halo','Orbit','Pulse']
const code = (n:number[]) => 'lg-' + n.join('-')
function parse(id:string) {
  const parts = id.split('-').slice(1).map(Number)
  return /^lg-[0-5]-[0-5]-[0-6]-[0-2]$/.test(id) ? parts : [0,0,0,0]
}
export function Portrait({id,bot=false,legacy=false}:{id:string;bot?:boolean;legacy?:boolean}){
  if(bot || !id.startsWith('lg-'))return <img className="avatar" alt="" src={bot?'/bot.webp':legacy?'/ren.webp':'/you.webp'}/>
  const [face,hue,,ring]=parse(id)
  return <span className={'portrait ring'+ring} style={{'--hue':colors[hue!]} as CSSProperties}><img alt="" src={'/'+faces[face!]+'.webp'}/></span>
}
export function Title({id}:{id:string}){
  if(!id.startsWith('lg-'))return null
  const [,hue,title]=parse(id)
  return title===6?null:<span className="alias" style={{color:colors[hue!]}}>{titles[title!]}</span>
}
export function Identity({done}:{done:()=>void}){
  const {user}=useLive()
  const [look,setLook]=useState(()=>parse(user.avatarId)),[name,rename]=useState(user.name)
  const update=(slot:number,value:number)=>setLook(old=>old.map((v,i)=>i===slot?value:v))
  const id=code(look)
  return <form className="identity" onSubmit={e=>{e.preventDefault();if(name.trim()){save({name:name.trim(),avatarId:id});done()}}}>
    <div className="player-card"><Portrait id={id}/><div><strong>{name.trim()||'Your name'}</strong><Title id={id}/></div></div>
    <label>Player name<input aria-label="Player name" required value={name} maxLength={12} onChange={e=>rename(e.target.value)}/></label>
    <fieldset><legend>Portrait</legend>{faces.map((f,i)=><button key={f} type="button" aria-label={names[i]} aria-pressed={look[0]===i} onClick={()=>update(0,i)}><img alt="" src={'/'+f+'.webp'}/></button>)}</fieldset>
    <fieldset><legend>Accent</legend>{colors.map((h,i)=><button key={h} aria-label={hues[i]} aria-pressed={look[1]===i} type="button" onClick={()=>update(1,i)}><span style={{background:h}}>{look[1]===i&&<Check size={16}/>}</span></button>)}</fieldset>
    <fieldset><legend>Frame</legend>{frames.map((x,i)=><button type="button" key={x} aria-pressed={look[3]===i} onClick={()=>update(3,i)}>{x}</button>)}</fieldset>
    <label>Player title<select value={look[2]} onChange={e=>update(2,Number(e.target.value))}>{titles.map((s,i)=><option key={s} value={i}>{s}</option>)}</select></label>
    <button className="primary" disabled={!name.trim()}><Check/>Save profile</button>
  </form>
}
