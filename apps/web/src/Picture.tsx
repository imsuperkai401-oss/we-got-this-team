import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { Question, Stage } from '../../../packages/contracts/index.ts'
import { pictureVisible } from '../../../packages/rules/index.ts'
import { decodeInto } from './load.ts'

const supported = new Set<Stage['effect']>(['still', 'zoom', 'tiles', 'pixel', 'spotlight', 'flash', 'blur'])
const cropStyle = ([x, y, w, h]: readonly number[], zoom: boolean): CSSProperties => {
  const s = zoom ? Math.min(1 / w!, 1 / h!) : 1, pc = (n: number) => `${n * 100}%`
  return { transform: zoom ? `translate(${pc(.5 - (x! + w! / 2) * s)},${pc(.5 - (y! + h! / 2) * s)}) scale(${s})` : 'none', clipPath: `inset(${pc(y!)} ${pc(1 - x! - w!)} ${pc(1 - y! - h!)} ${pc(x!)})` }
}
function Pixels({ image, width }: { image: HTMLImageElement | null; width: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => { const c = ref.current; if (c && image) { c.width = width; c.height = Math.max(1, Math.round(width * image.naturalHeight / image.naturalWidth)); c.getContext('2d')!.drawImage(image, 0, 0, c.width, c.height) } }, [image, width])
  return <canvas ref={ref} />
}
/** Mounts every image of the question once, decodes those elements, and only then reports ready. */
export function Picture({ question: q, picks, choose, stage, elapsed, open, reveal, onReady, onFault }: {
  picks?: string[]; choose?: (row: number, id: string) => void
  question: Question; stage: number; elapsed: number; open: boolean; reveal: boolean; onReady: () => void; onFault: () => void
}) {
  // Holding a tile only enlarges it. A timer, because touch screens drop :active during a long press.
  const [big, enlarge] = useState<string | null>(null), hold = useRef<ReturnType<typeof setTimeout>>(undefined), wasHeld = useRef(false)
  const release = () => { clearTimeout(hold.current); enlarge(null) }
  useEffect(() => () => clearTimeout(hold.current), [])
  const images = useRef(new Map<string, HTMLImageElement>()), [picked, pick] = useState<string | null>(null), [attempt, again] = useState(0)
  useEffect(() => {
    let off = false
    if (q.stages.some(s => !supported.has(s.effect))) { onFault(); return }
    Promise.all(q.assets.map(async a => { const i = images.current.get(a.id)!; await decodeInto(i, a, () => !off); if (!i.parentElement!.clientWidth) throw new Error('No layout') }))
      .then(() => { if (!off) onReady() }).catch(() => { if (off) return; onFault(); if (!attempt) again(1) })
    return () => { off = true }
  }, [attempt])
  const s = reveal ? { ...q.stages.at(-1)!, effect: 'still' as const, crop: undefined, tiles: undefined } : q.stages[stage]!
  const together = q.stages.length === 1 && s.assetIds.length > 1
  const main = together || reveal ? (picked && q.assets.some(a => a.id === picked) ? picked : s.assetIds.at(-1)!) : s.assetIds.at(-1)!
  const others = (reveal ? q.assets.map(a => a.id) : s.assetIds).filter(id => id !== main)
  const visible = open && (reveal || pictureVisible(q.stages, elapsed))
  const next = q.stages[stage + 1]
  if (q.category === 'connect' && q.assets.length === 9) {
    return <div className="frame pic link-grid" role="group" aria-label="Find one picture from the same anime in each row">
      {q.assets.map((a, i) => {
        const row = Math.floor(i / 3), marked = picks?.[row] === a.id
        return <button type="button" key={a.id} aria-label={`Row ${row + 1}, column ${i % 3 + 1}`}
          style={{'--preview': `url("${a.url}")`, visibility: visible ? 'visible' : 'hidden'} as CSSProperties} aria-pressed={marked}
          onContextMenu={e=>e.preventDefault()} disabled={!visible || reveal} className={big === a.id ? 'held' : ''}
          onPointerDown={() => { clearTimeout(hold.current); wasHeld.current = false; hold.current = setTimeout(() => { wasHeld.current = true; enlarge(a.id) }, 250) }}
          onPointerUp={release} onPointerCancel={release} onPointerLeave={release}
          onClick={e => { if (e.detail && wasHeld.current) return; choose?.(row, a.id) }}>
          <img ref={e => { if(e) images.current.set(a.id, e) }} draggable={false} src={a.url} fetchPriority="high" alt="" />
          {marked && <b aria-hidden="true">{reveal ? '✓' : row + 1}</b>}
        </button>
      })}
    </div>
  }
  return <><div className="frame pic">{visible&&<i key={stage} className="clue-edge"/>}
    {q.assets.map(a => {
      const on = visible && a.id === main, pixel = s.effect === 'pixel' && !!s.pixelWidth && s.pixelWidth < a.width
      const style: CSSProperties = s.crop ? cropStyle(s.crop, s.effect !== 'spotlight') : {}
      if (s.effect === 'blur' && s.blurFraction) style.filter = `blur(${s.blurFraction * 100}cqw)`
      return <div key={a.id} className={'shot' + (on ? ' on' : '')} style={{ '--ratio': a.width / a.height } as CSSProperties}>
        <img ref={e => { if (e) images.current.set(a.id, e) }} src={a.url} fetchPriority="high" alt={on ? 'Picture clue' : ''} style={pixel ? { ...style, opacity: 0 } : style} />
        {pixel && on && <Pixels image={images.current.get(a.id) ?? null} width={s.pixelWidth!} />}
        {s.tiles && Array.from({ length: 16 }, (_, i) => <i key={i} style={{ left: `${i % 4 * 25}%`, top: `${Math.floor(i / 4) * 25}%`, opacity: s.tiles!.includes(i) ? 0 : 1 }} />)}
      </div>
    })}
    {!visible && <div className="cover">{open && next ? `Next look in ${Math.max(1, Math.ceil((next.atMs - elapsed) / 1000))}` : open ? '' : 'Get ready…'}</div>}
  </div>
  {visible && others.length > 0 && <div className="thumbs">{others.map(id => { const a = q.assets.find(a => a.id === id)!; return together || reveal
    ? <button key={id} type="button" aria-label="Enlarge this picture" onPointerDown={e => e.preventDefault()} onClick={() => pick(id)}><img src={a.url} alt="" /></button>
    : <span key={id} style={{position:'relative'}}><img src={a.url} alt="Earlier clue" />
      {q.stages.find(step => step.assetIds.at(-1) === id)?.tiles?.length &&
        Array.from({length:16}, (_,i) => q.stages.find(step=>step.assetIds.at(-1)===id)?.tiles?.includes(i) ? null :
          <i key={i} style={{position:'absolute',background:'#0b223f',width:'25.2%',height:'25.2%',left:(i%4)*25+'%',top:Math.floor(i/4)*25+'%'}} />)}
      </span> })}</div>}</>
}
