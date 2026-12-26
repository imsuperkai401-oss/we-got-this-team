import { UserRound, UsersRound } from 'lucide-react'
import { rulesFor } from './modes.ts'
import type { AvailabilityReply } from '../../../packages/contracts/index.ts'
import {SearchActivity} from './Discovery.tsx'
import {Count,Prize,useLooks,Review,Breakdown,RecordPage} from './Record.tsx'
import { AccountPanel, FriendsPage, IncomingInvite, StatsMore } from './Social.tsx'
import {Identity,Portrait,Title} from './Identity.tsx'
import { ModeIcon } from './ModeIcon.tsx'
// AniQ production screens. Visual design by ChatGPT (Lunar Glass); live data from the AniQ server.
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowRight, BookOpen, Bot, ChartNoAxesColumn, Check, ChevronRight, Image, ScanSearch, Settings, SunMoon, Swords, User, X } from 'lucide-react'
import type { Room } from '../../../packages/contracts/index.ts'
import { Duel } from './Duel.tsx'
import { boot, clearError, client, createRoom, invite, joinRoom, leave, loadCollection, playBot, quickMatch, rematch, save, setReady, useLive } from './live.ts'
import { difficulties, focusReady, lengths, modeInfo, modeName, modes, pictures } from './modes.ts'
import type { PlayMode } from './modes.ts'
import { ping } from './sound.ts'

function Brand() { return <div className="brand">Ani<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="48" cy="48" r="36" fill="none" stroke="#a1f5ff" strokeWidth="13" strokeDasharray="192 45" /><path stroke="#a1f5ff" strokeWidth="13" d="M60 65 87 92" /><path d="M25 48Q48 21 71 48Q48 75 25 48" fill="#ffd3ae" /><circle cx="48" cy="48" r="9" fill="#0a192a" /><circle cx="51" cy="45" r="3" fill="white" /><path stroke="#ffcbab" strokeWidth="13" strokeDasharray="7 3" fill="none" d="M71 20Q87 32 84 48" /></svg></div> }
const stars = Array.from({ length: 26 }, (_, i) => <i className="particle" key={i} style={{ left: (i * 53 % 99) + '%', top: (i * 39 % 100) + '%', animationDelay: -i * .72 + 's' }} />)
const tabs = [['Play', Swords], ['Index', BookOpen], ['Stats', ChartNoAxesColumn], ['Profile', User]] as const
const rankName = { none: '', bronze: 'Bronze', silver: 'Silver', gold: 'Gold', star: 'Gold ★' }

function App() {
  const { user, room, queue, error, status, content, collection, review, busy } = useLive()
  const [page, go] = useState('Play'), [back, from] = useState('Play a Bot'), [compact, resize] = useState(false)
  useEffect(() => { void boot() }, [])
  useEffect(() => {
    const v=window.visualViewport
    function fit(){
      const h=v?.height??innerHeight
      document.documentElement.style.setProperty('--usable',Math.floor(h)+'px')
      document.documentElement.style.setProperty('--lift',(v?.offsetTop??0)+'px')
      resize(h<innerHeight*.8||h<580)
    }
    fit()
    v?.addEventListener('resize',fit);v?.addEventListener('scroll',fit);window.addEventListener('resize',fit)
    return ()=>{v?.removeEventListener('resize',fit);v?.removeEventListener('scroll',fit);window.removeEventListener('resize',fit)}
  }, [])
  useEffect(() => { if (page === 'Index' || page === 'Stats') loadCollection() }, [page])
  const on = !!room?.question, active = !!room || queue !== 'idle', home = !active && page === 'Play'
  const empty = !!content && !content.playable.questions && !content.fixtures && !content.drafts
  const close = <button aria-label="Home" className="circle" onClick={() => go('Play')}><X size={18} /></button>
  const series = (content?.series ?? []).filter(s => s.focusQuestions >= focusReady).sort((a, b) => a.label < b.label ? -1 : 1)
  const offered = (Object.keys(modes) as PlayMode[]).filter(m => m !== 'focus' || series.length)
  const selected = series.find(s => s.id === user.series)
  const rules = rulesFor(user)
  const key = JSON.stringify(rules)
  const [preview, setPreview] = useState<{key:string; data:AvailabilityReply}>()
  const setup = !active && (page === 'Play' || page === 'Play Versus' || page === 'Play a Bot')
  useEffect(() => {
    if (!setup || (rules.mode === 'focus' && !selected)) return
    let stale = false
    const timer = setTimeout(() => {
      client.availability(rules).then(data => { if (!stale) setPreview({key,data}) }).catch(() => {
        if (!stale) setPreview(undefined)
      })
    }, 150)
    return () => { stale=true; clearTimeout(timer) }
  }, [setup,key,selected?.id])
  const info = setup && preview?.key === key ? preview.data : undefined
  const counts = info?.byDifficulty ?? (user.mode === 'focus' ? selected && {...selected.byDifficulty,mixed:selected.focusQuestions} : content?.modes?.[user.mode])
  const amount = counts?.[rules.difficulty]
  const blocked = (user.mode === 'focus' && !selected) || (info ? info.deck===0 : amount===0)
  const message = user.mode==='focus' && !selected ? 'Choose a show with at least eight character pictures.'
    : info?.message ?? (amount===0 ? 'No pictures for this difficulty. Choose another tier.'
    : user.mode==='focus' && amount!==undefined ? `${amount} available · Up to ${Math.min(amount,rules.count)} rounds` : '')
  const difficulty = <div className="segments" role="group" aria-label="Difficulty">{difficulties.map(d => <button key={d} style={{minHeight:44}} aria-label={page === 'Game modes' ? undefined : 'Character difficulty ' + d} aria-pressed={user.difficulty === d} onClick={() => save({ difficulty: d })}>{d}{counts?.[d] !== undefined && <span style={{display:'block',fontSize:11,opacity:0.85}} aria-hidden="true">{counts[d]}</span>}</button>)}</div>
  const chooser = <><button className="glass level" onClick={() => { from(page); go('Game modes') }}><ModeIcon mode={user.mode} /><span><small className="over">Game mode</small>{modes[user.mode].name}{modeInfo(user.mode).fixed || user.difficulty === 'mixed' ? '' : ` · ${user.difficulty}`}{modeInfo(user.mode).pictures && user.pictures !== 'all' ? ` · ${user.pictures}` : ''}</span><ChevronRight className="end" /></button>
    {user.mode === 'focus' && <>
    <label className="glass level pick focus-setup"><small className="over">Show</small><select aria-label="Show" value={user.series} onChange={e => save({ series: e.target.value })}>
      {!series.some(s=>s.id===user.series) && <option value={user.series} disabled>Choose a show</option>}
      {series.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
    <small className="ice setup-caption">Character difficulty</small>
    {difficulty}
    </>}
    {modeInfo(user.mode).length && <>
    <small className="ice setup-caption" id="length">Number of questions</small>
    <div className="segments match-length" role="group" aria-labelledby="length">{lengths.map(n => <button key={n} aria-label={`${n} questions`} aria-pressed={user.length === n} onClick={() => save({ length: n })}>{n}</button>)}</div>
    </>}
    {message && <div role="status" className={blocked ? 'gold' : 'note'} style={{fontSize:14,lineHeight:1.4,marginBottom:10}}>{message}</div>}
    {info?.alternative && !modeInfo(user.mode).fixed && <button className="glass" onClick={()=>save({difficulty:info.alternative!.difficulty})}>Choose {info.alternative.difficulty} · {info.alternative.eligible} pictures</button>}</>
  return <div className={(active ? 'playing ' : '') + (compact && on ? 'compact' : '')} >
    <div className={'scene ' + (!home ? 'dim' : '')}>{stars}</div>
    {(error || (room && status !== 'online')) && <div className="banner" role="alert" onClick={clearError}>{status === 'replaced' ? 'AniQ is open in another tab.' : error || 'Reconnecting · keeping your seat…'}</div>}
    <header><button aria-label="AniQ home" disabled={active} onClick={() => go('Play')}><Brand /></button>{!active && <nav>{tabs.map(([label, Icon]) => <button key={label} className={page === label ? 'on' : ''} onClick={() => go(label)}><Icon size={20} />{label}</button>)}</nav>}<div className="profile">{!active && <button aria-label="Settings" className="circle" onClick={() => go('Settings')}><Settings size={20} /></button>}<button disabled={active} aria-label="Edit player" onClick={()=>go('Profile')}><Portrait id={user.avatarId}/></button></div></header>
    {!on && <IncomingInvite />}
    <main>{room ? on ? <Duel room={room} /> : <section className="panel">{room.phase === 'lobby' ? <Lobby room={room} busy={busy} /> : room.phase === 'wager' ? <Wager room={room} /> : <Results room={room} review={review} busy={busy} />}</section>
      : queue !== 'idle' ? <section className="panel search"><div className="radar"><Portrait id={user.avatarId}/></div><h2>Finding a rival</h2><SearchActivity/><button className="primary" disabled={busy} onClick={() => { ping(); void playBot('normal') }}><Bot />Play a bot instead</button><button className="glass" onClick={leave}>Cancel</button></section>
      : home ? <section className="menu"><Brand /><div className="tag">Every frame counts.</div>
        <button className="primary" onClick={() => go('Play Versus')}><Swords size={30} />Play Versus<ChevronRight /></button>
        <button className="glass solo" disabled={empty} onClick={() => go('Play a Bot')}><img className="bot-mini" src="/bot.webp" alt="" />Play a Bot</button>
        <div className="pair"><button className="glass" onClick={() => go('Index')}><BookOpen size={19} />My Index</button><button className="glass" onClick={() => go('Stats')}><ChartNoAxesColumn size={19} />Match stats</button></div>
        <button className="glass daily" disabled={busy || empty} onClick={() => { if (blocked) {go('Play Versus'); return} ping(); void quickMatch() }}><span><small>Quick match{modeInfo(user.mode).length ? ` · ${user.length} questions` : ''}</small>{blocked ? 'Review settings' : 'Find a rival'}</span><ArrowRight /></button>
        {info && !info.enough && !blocked && <div role="status" className="note">{info.message}</div>}
        <div className="note">{empty ? 'No pictures have been published yet' : content?.fixturesEnabled ? 'Test images only' : content?.drafts ? `Private game · ${content.draftPictures.toLocaleString()} pictures` : content ? `${content.playable.questions} pictures` : 'Live matches'}</div></section>
      : <section className="panel"><div className="row"><h2>{page}</h2>{page === 'Game modes' ? <button aria-label="Back" className="circle" onClick={() => go(back)}><X size={18} /></button> : close}</div>
        {page === 'Play Versus' && <><p>Create a room or enter a friend's code. You both see the same clues. Press Enter to submit the highlighted match and retry until time runs out.</p>{chooser}
          <button className="primary" disabled={busy || empty || blocked} onClick={() => { ping(); void createRoom(true) }}><ScanSearch />Create room</button><button className="glass" hidden={!modeInfo(user.mode).still} disabled={busy || empty || blocked} onClick={() => { ping(); void createRoom(false) }}><Image />Full pictures only</button>
          <form onSubmit={e => { e.preventDefault(); void joinRoom(new FormData(e.currentTarget).get('code') as string) }}><input name="code" className="join" aria-label="Room code" placeholder="Code" maxLength={6} minLength={6} required autoComplete="off" autoCapitalize="characters" /><button className="primary" aria-label="Join room" disabled={busy}><ArrowRight /></button></form></>}
        {page === 'Play a Bot' && <><div className="bot-intro"><img src="/bot.webp" alt="" /><p>Your rival sees the same clues and races the same clock.</p></div>{chooser}
          <small className="gold setup-caption">Bot skill</small>
          {([['easy', 'Easy', 'Slow, and misses a lot'], ['normal', 'Normal', 'A fair fight'], ['hard', 'Hard', 'Fast, and knows most shows']] as const).map(([level, name, about]) => <button key={level} className={'level ' + (level === 'normal' ? 'primary' : 'glass')} disabled={busy || empty || blocked} onClick={() => { ping(); void playBot(level) }}><Bot />{name}<small>{about}</small></button>)}</>}
        {page === 'Game modes' && <><p>{modeInfo(user.mode).fixed ? `${modes[user.mode].name} sets its own difficulty.` : 'Choose a difficulty, then a mode.'}</p>
          {!modeInfo(user.mode).fixed && difficulty}
          {modeInfo(user.mode).pictures && <div className="segments" role="group" aria-label="Pictures">{pictures.filter(p => p !== 'all' || user.mode !== 'mastery').map(p => <button key={p} aria-pressed={user.pictures === p || (user.mode === 'mastery' && p === 'shows' && user.pictures === 'all')} onClick={() => save({ pictures: p })}>{p === 'all' ? 'Everything' : p}</button>)}</div>}
          {offered.map(m => <button key={m} aria-pressed={user.mode === m} className={'item mode' + (user.mode === m ? ' on' : '')} onClick={() => { ping(); save({ mode: m }); go(back) }}><ModeIcon mode={m} /><span className="mode-label"><b>{modes[m].name}</b><small>{modes[m].about}</small></span>{user.mode === m && <Check size={18} />}</button>)}</>}
        {page === 'Profile' && <><div className="social-links"><button onClick={()=>go('Account')}><UserRound size={17}/>Account</button><button onClick={()=>go('Friends')}><UsersRound size={17}/>Friends &amp; rivals</button></div><Identity done={()=>go('Play')}/><button className="glass" onClick={()=>go('Stats')}>Performance &amp; history</button><button className="glass" onClick={()=>go('Index')}>Index progression</button></>}
        {page === 'Settings' && <><p>Feedback on this device</p><button className="glass" onClick={() => { save({ sound: !user.sound }); ping() }}>Sound · {user.sound ? 'On' : 'Off'}</button>{typeof navigator.vibrate==='function'&&<button className="glass" onClick={()=>{save({haptics:!user.haptics});if(!user.haptics)navigator.vibrate(24)}}>Vibration · {user.haptics?'On':'Off'}</button>}</>}
        {page === 'Index' && <><p>{collection?.cards.length ?? 0} shows discovered{collection ? ` · ${collection.lockedCount} to find` : ''}</p>{collection?.cards.map(c => <div className="item row" key={c.animeId}><span>{c.label}<br /><small>{c.next ?? 'Complete'}</small></span><b className="gold">{rankName[c.rank]}</b></div>)}{!collection?.cards.length && <div className="item row">Name a show in a match to add it here<SunMoon /></div>}{!!collection?.characters.length && <><h2>Characters · {collection.characters.length}</h2>{collection.characters.map(c => <div className="item" key={c.id}>{c.label}</div>)}</>}</>}
        {page === 'Account' && <AccountPanel/>}
        {page === 'Friends' && <FriendsPage account={()=>go('Account')}/>}
        {page === 'Stats' && <><div className="stats-jump">{[['iq','Anime IQ'],['goals','Challenges'],['matches','History']].map(([id,label])=><button key={id} onClick={()=>document.getElementById(id!)?.focus()}>{label}</button>)}</div><RecordPage/><StatsMore/></>}
      </section>}</main></div>
}
const lobbyNotes: Record<string, string> = { pool_empty: 'No pictures match this room.', prepare_timeout: 'A player’s pictures did not load in time. Ready up to try again.', boss_unavailable: 'No boss is available.', revenge_unavailable: 'Revenge needs shows you missed in an earlier match. Play a couple of matches in another mode first.', daily_blocked: 'A spoiler filter blocks today’s pictures.' }
function Lobby({ room, busy }: { room: Room; busy: boolean }) {
  const look=useLooks(room)
  const [note, say] = useState(''), me = room.players.find(p => p.id === client.selfId), full = room.players.length > 1
  return <><div className="row"><h2>Your room</h2><button aria-label="Leave room" className="circle" onClick={leave}><X size={18} /></button></div>
    <div className="code ice">{room.code}</div>
    <button className="glass" onClick={async () => say(await invite(room.code))}>Invite a friend</button>{note && <p role="status" style={{ wordBreak: 'break-all' }}>{note}</p>}
    <p>{modeName(room.rules.mode)} · {room.rules.mode === 'speedrun' ? '60 seconds in total' : `${room.rules.mode === 'survival' ? 'Up to ' : ''}${Math.min(room.rules.count, room.eligible)} rounds`}{room.rules.hints ? '' : ' · Full pictures only'}</p>
    {room.rules.mode === 'focus' && <FocusLobby room={room} />}
    {room.players.map(p => <div className="item row" key={p.id}><div className="seat"><Portrait id={p.avatarId} gear={look(p.id)?.equipped} bot={p.id.startsWith('bot:')} legacy={p.id!==client.selfId}/><div>{p.name}{p.id === client.selfId ? ' (you)' : ''}<Title id={p.avatarId} gear={look(p.id)?.equipped}/></div></div><b className={p.ready ? 'ice' : ''}>{!p.connected ? 'Offline' : p.ready ? 'Ready' : 'Not ready'}</b></div>)}
    {!full && <div className="item row">Waiting for a rival…</div>}
    {lobbyNotes[room.reason ?? ''] && <p role="status">{lobbyNotes[room.reason!]}</p>}
    <button className={me?.ready ? 'glass' : 'primary'} disabled={busy || !full || !room.eligible} onClick={() => { ping(); void setReady(!me?.ready) }}>{me?.ready ? 'Not ready' : 'Ready'}</button></>
}
function FocusLobby({ room }: { room: Room }) {
  const {content} = useLive()
  const show = content?.series.find(s => s.id === room.rules.seriesId)
  return <p className="ice">{show?.label ?? room.rules.seriesId} · {room.rules.difficulty} · {room.eligible} eligible</p>
}
function Wager({ room }: { room: Room }) {
  const me = room.players.find(p => p.id === client.selfId)!, max = Math.min(100, Math.floor(me.score / 10)), pick = (amount: number | 'skip') => { void client.send({ type: 'wager', matchId: room.matchId!, amount }).catch(() => {}) }
  return <><h2 className="gold bossTitle">Final Boss</h2><p>One hard round. Risk points for a bigger win, play free or skip. A miss costs your stake.</p>{me.locked ? <p role="status">Decision locked. Waiting for your rival…</p> : <>{max > 0 && <button className="primary" onClick={() => pick(max)}>Risk {max}</button>}<button className="glass" onClick={() => pick(0)}>Play free</button><button className="glass" onClick={() => pick('skip')}>Skip</button></>}</>
}
const endings: Record<string, string> = { opponents_left: 'Your rival left the match.', technical_fault: 'Pictures kept failing, so nobody won or lost.', everyone_left: 'The match was cancelled.' }
function Results({ room, review, busy }: { room: Room; review: ReturnType<typeof useLive>['review']; busy: boolean }) {
  const me = room.players.find(p => p.id === client.selfId)!, rival = room.players.find(p => p.id !== me.id), won = room.winnerIds.includes(me.id)
  const look=useLooks(room)
  const victor=won?me:rival, draw=room.winnerIds.length>1, contest=room.phase==='results'
  return <div className="result">{contest&&<div className="podium">{(draw?room.players:[victor]).map(p=>p&&<Portrait key={p.id} id={p.avatarId} gear={look(p.id)?.equipped} bot={p.id.startsWith('bot:')} legacy={p!==me}/>)}</div>}<h1 className={draw||!contest?'':won?'ice':'gold'}>{room.phase === 'cancelled' ? 'No contest' : won && room.winnerIds.length > 1 ? 'Draw' : won ? 'Victory' : `${rival?.name ?? 'Rival'} wins`}</h1><h2><span className="ice"><Count value={me.score} initial={0}/></span> vs <span className="gold">{rival&&<Count value={rival.score} initial={0}/>}</span></h2>{me.lives !== undefined && <p>Lives left: {me.lives} vs {rival?.lives ?? 0}</p>}<p role="status">{endings[room.reason ?? ''] ?? `${modeName(room.rules.mode)} · Round review`}</p>
    {review?.contest&&<Breakdown review={review} id={me.id}/>}{room.matchId&&<Prize id={room.matchId}/>}
    <button className="primary" disabled={busy || me.ready || !rival?.connected} onClick={() => { ping(); void rematch() }}>{me.ready ? `Waiting for ${rival?.name}` : rival?.ready ? `Accept rematch` : 'Rematch'}</button><button className="glass" onClick={leave}>Home</button>{review&&!!review.questions.length&&<Review review={review} id={me.id}/>}</div>
}
createRoot(document.getElementById('root')!).render(<App />)
