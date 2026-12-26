// Mind Games: a plain, working interface for testing. ChatGPT designs the real one; docs/MIND-GAMES-HANDOFF.md lists every state.
import { useEffect, useRef, useState } from 'react'
import type { EvidenceClue, MindReveal, Opened, Question, Room, Sealed } from '../../../packages/contracts/index.ts'
import { AniqError } from '../../../packages/client/index.ts'
import { createEvidence } from '../../../packages/client/evidence.ts'
import { affordable, mindRules, shareAt } from '../../../packages/rules/mind.ts'
import { client, send } from './live.ts'
import { ping } from './sound.ts'

const evidence = createEvidence()
export const categoryName: Record<EvidenceClue['category'], string> = {
  environment: 'Environment', location: 'Location', object: 'Object', equipment: 'Equipment', symbol: 'Symbol', 'supporting-character': 'Side character', 'main-character': 'Main character', clothing: 'Clothing', creature: 'Creature', food: 'Food', technology: 'Technology', decisive: 'Decisive clue'
}
const refusals: Record<string, string> = { too_soon: 'Wait a moment', too_expensive: 'Your reward no longer covers it', already_open: 'Already open', already_yours: 'You can see that one', no_private_left: 'None left', late: 'Too late' }

function Shot({ sealed, picture, className, alt }: { sealed: Sealed; picture: Opened | undefined; className?: string; alt: string }) {
  const [url, set] = useState('')
  useEffect(() => {
    let off = false
    set('')
    if (picture) evidence.show(sealed, picture).then(u => { if (!off) set(u) }).catch(() => { if (!off) set(picture.url) })
    return () => { off = true }
  }, [picture?.id])
  return url ? <img className={className} src={url} alt={alt} draggable={false} /> : null
}

/** The opening picture, the clues and what they cost. Stays mounted for one question. */
export function Investigation({ room, question: q, elapsed, onReady, onFault }: { room: Room; question: Question; elapsed: number; onReady: () => void; onFault: () => void }) {
  const mind = room.mind!, me = room.players.find(p => p.id === client.selfId)!, open = elapsed >= 0
  const [slot, look] = useState(0), [offer, consider] = useState(0), [note, say] = useState(''), seen = useRef(new Set<number>()), busy = useRef(false)
  useEffect(() => {
    let off = false
    evidence.keep([mind.opening.sealed.id, ...mind.clues.map(c => c.sealed.id), ...mind.next.map(s => s.id)])
    evidence.load(mind.opening.sealed).then(() => { if (!off) onReady() }).catch(() => { if (!off) onFault() })
      .then(() => evidence.ahead([...mind.clues.map(c => c.sealed), ...mind.next], () => !off))
    return () => { off = true }
  }, [q.instanceId])
  // The newest clue comes to the front, so nobody has to look for it.
  const visible = mind.clues.filter(c => c.picture)
  useEffect(() => {
    const fresh = visible.filter(c => !seen.current.has(c.slot))
    for (const c of fresh) seen.current.add(c.slot)
    if (fresh.length) { look(fresh.at(-1)!.slot); consider(0); ping(520) }
  }, [visible.length])
  const share = shareAt(mind.decay, Math.max(0, elapsed)), base = Math.max(Math.round(q.base * mindRules.floor), Math.round(q.base * share) - mind.you.spent)
  const next = mind.decay.find(d => d.atMs > elapsed), chosen = mind.clues.find(c => c.slot === offer && c.state === 'locked'), shown = mind.clues.find(c => c.slot === slot)
  const waiting = Math.max(0, mind.you.buyAt - client.serverNow()), selling = open && !me.locked && mind.kind !== 'sudden_death' && room.phase === 'active'
  const can = (c: EvidenceClue) => affordable(q.base, share, mind.you.spent, c.cost)
  const buy = async (c: EvidenceClue, hidden: boolean) => {
    if (busy.current) return
    busy.current = true; say('')
    try { await send({ type: 'investigate', slot: c.slot, private: hidden, matchId: room.matchId!, instanceId: q.instanceId }); consider(0) } catch (e) { say(e instanceof AniqError ? refusals[e.code] ?? e.message : 'Not sent') } finally { busy.current = false }
  }
  const main = slot && shown?.picture ? { sealed: shown.sealed, picture: shown.picture, name: categoryName[shown.category] } : { sealed: mind.opening.sealed, picture: mind.opening.picture, name: 'Opening evidence' }
  return <div className="mind">
    <div className="mind-main">{open && <Shot key={main.sealed.id} sealed={main.sealed} picture={main.picture} alt={main.name} />}<small>{open ? main.name : 'Get ready…'}</small></div>
    <div className="mind-clues" role="group" aria-label="Evidence">
      <button type="button" aria-pressed={slot === 0} onPointerDown={e => e.preventDefault()} onClick={() => look(0)}>{open && <Shot sealed={mind.opening.sealed} picture={mind.opening.picture} alt="" />}<small>Opening</small></button>
      {mind.clues.map(c => <button type="button" key={c.slot} data-state={c.state} data-slot={c.slot} aria-pressed={c.picture ? slot === c.slot : offer === c.slot} disabled={!c.picture && (!selling || c.state === 'opening')}
        aria-label={`${categoryName[c.category]}, ${c.picture ? c.state === 'private' ? 'only you can see it' : 'open' : `locked, ${c.cost} points`}`}
        onPointerDown={e => e.preventDefault()} onClick={() => { say(''); if (c.picture) look(c.slot); else consider(offer === c.slot ? 0 : c.slot) }}>
        {c.picture ? <Shot sealed={c.sealed} picture={c.picture} alt="" /> : <b>{c.state === 'opening' ? '…' : `−${c.cost}`}</b>}<small>{c.state === 'private' ? 'Private' : categoryName[c.category]}</small></button>)}
    </div>
    {selling && chosen && <div className="mind-offer">
      <button type="button" className="glass" disabled={waiting > 0 || !can(chosen)} onPointerDown={e => e.preventDefault()} onClick={() => buy(chosen, false)}>Open for both · −{chosen.cost}</button>
      {!chosen.decisive && mind.you.privateLeft > 0 && <button type="button" className="glass" disabled={waiting > 0 || !can(chosen)} onPointerDown={e => e.preventDefault()} onClick={() => buy(chosen, true)}>Private · −{chosen.cost} ({mind.you.privateLeft})</button>}
    </div>}
    <p className="mind-line" role="status">
      {note || (me.locked ? '' : mind.kind === 'sudden_death' ? 'First right answer wins' : `Worth ${base}${mind.you.spent ? ` · ${mind.you.spent} spent` : ''}${open && next ? ` · next clue in ${Math.max(1, Math.ceil((next.atMs - elapsed) / 1000))}s` : ''}`)}
      {mind.rival?.locked ? ' · Rival has it' : mind.rival?.privateUsed ? ` · Rival investigated privately ×${mind.rival.privateUsed}` : ''}
    </p>
  </div>
}
/** All pictures of a finished question, with what each player did. */
export function CaseFile({ mind, names, self }: { mind: MindReveal; names: Map<string, string>; self: string }) {
  const [at, look] = useState(mind.pictures.length - 1), p = mind.pictures[at]!
  return <div className="mind">
    <div className="mind-main"><img src={p.asset.url} alt={p.about} /><small>{at ? categoryName[p.category] : 'Opening evidence'}</small></div>
    <div className="mind-clues">{mind.pictures.map((x, i) => <button type="button" key={x.slot} aria-pressed={i === at} aria-label={x.about} onClick={() => look(i)}><img src={x.asset.url.replace('.webp', '/480.webp')} alt="" /><small>{i ? categoryName[x.category] : 'Opening'}</small></button>)}</div>
    {mind.players.map(x => <p className="mind-line" key={x.playerId}>{x.playerId === self ? 'You' : names.get(x.playerId) ?? 'Rival'}: {x.award ? `${x.award.total} points · ${(x.award.elapsedMs / 1000).toFixed(1)}s${x.award.refund ? ` · ${x.award.refund} refunded` : ''}` : 'no answer'} · {x.purchases.length ? `bought ${x.purchases.map(b => `#${b.slot}${b.private ? ' privately' : ''}`).join(', ')}` : 'bought nothing'}{x.assisted ? ' · helped by the rival’s clue' : ''}</p>)}
  </div>
}
