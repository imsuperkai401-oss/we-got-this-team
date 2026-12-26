import { ShieldCheck, KeyRound, UsersRound, Swords, Copy, Check, Search, ChevronRight, LockKeyhole, UserRound, Clock3 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { AccountState, FriendList, PlayerCard, Privacy, PublicProfile, RecentOpponents, Rivalry, RivalryPage, Sessions } from '../../../packages/contracts/index.ts'
import { answerInvite, challenge, enterAgain, explain, loadAccount, setAccount, social, useLive } from './live.ts'
import { modeName } from './modes.ts'
import { Portrait } from './Identity.tsx'

const percent = (n: number | null) => n === null ? '–' : `${Math.round(n * 100)}%`
const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="item row"><span>{label}</span><b>{children}</b></div>
function Person({ p, note, children }: { p: PlayerCard; note?: string; children?: ReactNode }) {
  return <div className="friend-line">
    <div className="friend-id"><Portrait id={p.avatarId} gear={p.equipped} />
      <div><strong>{p.name}</strong><div>{p.username ? '@' + p.username : 'Guest'} · Lv. {p.level}</div>
        {note && <span className="presence" data-online={note === 'online'}>{note}</span>}
      </div>
    </div>
    {children && <div className="friend-actions">{children}</div>}
  </div>
}
const Small = ({ children, onClick, label, disabled }: { children: ReactNode; onClick: () => void; label?: string; disabled?: boolean }) =>
  <button type="button" className="friend-button" aria-label={label} disabled={disabled} onClick={onClick}>{children}</button>
const stack = { display: 'block' } as const
const input = { width: '100%', minHeight: 46, marginTop: 6, fontSize: 16 }
const Field = ({ label, ...rest }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) => <label style={{ display: 'block', marginTop: 10 }}>{label}<input required style={input} autoCapitalize="none" autoCorrect="off" spellCheck={false} {...rest} /></label>
/** Runs one request at a time and shows what went wrong in words. */
const useAction = () => {
  const [busy, set] = useState(false), [note, say] = useState('')
  const run = async (job: () => Promise<string | void>) => { if (busy) return; set(true); say(''); try { say(await job() ?? '') } catch (e) { say(explain(e)) } finally { set(false) } }
  return { busy, note: note && <p role="status">{note}</p>, run }
}

export function IncomingInvite() {
  const { incoming, busy } = useLive()
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    if (!incoming) return
    tick(Date.now())
    const timer = window.setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [incoming])
  if (!incoming || now >= incoming.expiresAt) return null
  const {from, rules, expiresAt} = incoming
  return <div className="banner social-invite" role="alertdialog" aria-label="Match invitation">
    <div className="social-cap"><Swords size={16}/>Match invitation <span><Clock3 size={14}/> {Math.ceil((expiresAt-now)/1000)}s</span></div>
    <div className="friend-id"><Portrait id={from.avatarId} gear={from.equipped}/>
      <div><strong>{from.name}</strong><div>{modeName(rules.mode)} · {rules.mode==='speedrun'?'60 seconds':rules.count+' rounds'}</div></div>
    </div>
    <div className="invite-actions">{[true,false].map(yes=><button key={String(yes)} disabled={busy} onClick={()=>void answerInvite(yes)}>{yes?'Accept':'Decline'}</button>)}</div>
  </div>
}

function Code({code,done}:{code:string;done:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const [message,set]=useState('')
  useEffect(()=>{
    const el=dialog.current!
    el.showModal()
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true}
    // Browsers let a second Escape close any dialog, so the key itself is stopped.
    const stay=(e:KeyboardEvent)=>{if(e.key==='Escape')e.preventDefault()}
    window.addEventListener('beforeunload',warn)
    window.addEventListener('keydown',stay)
    return ()=>{window.removeEventListener('beforeunload',warn);window.removeEventListener('keydown',stay);el.close()}
  },[])
  return <dialog className="panel recovery-sheet" ref={dialog} aria-labelledby="save-code" onCancel={e=>e.preventDefault()}
    onClose={()=>{if(dialog.current?.isConnected)dialog.current.showModal()}}>{/* a repeated Back gesture closes it regardless */}
    <KeyRound className="gold" size={34}/><h2 id="save-code">Save your recovery code</h2>
    <p>This is the only time you’ll see this code. Store it somewhere private. If you forget your password, you’ll need it to get back in. There’s no email reset.</p>
    <div className="code ice">{code}</div>
    <button className="glass" onClick={async()=>{try{await navigator.clipboard.writeText(code);set('Copied. Keep it somewhere safe.')}catch{set('Select the code above to copy it manually.')}}}><Copy size={16}/> Copy code</button>
    <div role="status">{message}</div>
    <button className="primary" onClick={done}><Check size={18}/> I saved it</button>
  </dialog>
}
const privacyText: { [K in keyof Privacy]: [string, [Privacy[K], string][]] } = {
  profile: ['Who sees my stats', [['everyone', 'Everyone'], ['friends', 'Friends'], ['nobody', 'Nobody']]], presence: ['Who sees when I am online', [['friends', 'Friends'], ['nobody', 'Nobody']]],
  invites: ['Who can invite me', [['played', 'Friends and people I have played'], ['friends', 'Friends'], ['nobody', 'Nobody']]], requests: ['Who can send friend requests', [['everyone', 'Everyone'], ['played', 'People I have played'], ['nobody', 'Nobody']]],
  search: ['Show me in search', [[true, 'Yes'], [false, 'No']]]
}
export function AccountPanel() {
  return <div className="social-ui account-ui"><AccountBody/></div>
}
function AccountBody() {
  const { account, user } = useLive(), { busy, note, run } = useAction()
  const [state, load] = useState<AccountState>(), [form, show] = useState<'register' | 'login' | 'recover'>('register'), [code, keep] = useState(''), [devices, list] = useState<Sessions>()
  const [failed,fail]=useState(false), [attempt,retry]=useState(0)
  useEffect(() => {
    let active=true
    fail(false)
    loadAccount().then(s=>{if(active)load(s)}).catch(()=>{if(active)fail(true)})
    if (account) social.account.sessions().then(s=>{if(active)list(s)}).catch(()=>{if(active)list(undefined)})
    return ()=>{active=false}
  }, [account?.playerId,attempt])
  if (code) return <Code code={code} done={() => keep('')} />
  if (failed) return <><p role="status">We couldn’t load your account. You can still play as a guest.</p><button className="glass" onClick={()=>retry(attempt+1)}>Try again</button></>
  if (!state) return <p role="status">Loading…</p>
  if (!account && !state.available) return <><p role="status">{state.reason === 'no_permanent_storage' ? 'Accounts are not switched on yet. You can keep playing as a guest, and this browser remembers your progress.' : 'Accounts are temporarily unavailable. Keep playing as a guest and try again later.'}</p></>
  const values = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string> }
  if (!account) return <>
    <div className="social-cover"><Portrait id={user.avatarId}/><div><small>Guest profile</small><strong>{user.name}</strong>
      {!!state.guest?.matches && <span>{state.guest.matches} matches · {state.guest.xp} XP</span>}</div></div>
    <p>{form==='recover'?'Enter your one-time code and choose a new password. This signs out other devices. There’s no email reset.':form==='login'?'Pick up where you left off on any device.':'Keep your progress across devices and invite friends. You can also keep playing as a guest.'}</p>
    <div className="segments" role="group" aria-label="Account">{([['register', 'New'], ['login', 'Sign in'], ['recover', 'Forgot']] as const).map(([k, t]) => <button key={k} type="button" aria-pressed={form === k} disabled={busy} onClick={() => show(k)}>{t}</button>)}</div>
    <form key={form} style={stack} onSubmit={e => { const v = values(e); void run(async () => {
      if (form === 'login') { const r = await social.account.login({ username: v.username!, password: v.password!, mergeGuest: v.merge === 'on' }); setAccount(r.account); return r.merged ? `${r.merged.matches} guest matches joined your account.` : undefined }
      const r = form === 'register' ? await social.account.register({ username: v.username!, password: v.password!, ...(/^Guest \d+$/.test(user.name) ? { name: v.username! } : {}) }) : await social.account.recover({ username: v.username!, code: v.code!, password: v.password! })
      keep(r.recoveryCode); setAccount(r.account)
    }) }}>
      <Field label="Username" name="username" autoComplete="username" minLength={3} maxLength={20} />
      {form === 'recover' && <Field label="Recovery code" name="code" autoComplete="off" />}
      <Field label={form === 'recover' ? 'New password' : 'Password'} name="password" type="password" autoComplete={form === 'login' ? 'current-password' : 'new-password'} minLength={form === 'login' ? 1 : 8} />
      {form !== 'login' && <p style={{ margin: '8px 0' }}>At least 8 characters. Do not reuse the game password.</p>}
      {form === 'login' && !!state.guest?.matches && <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44 }}><input type="checkbox" name="merge" defaultChecked />Add this guest’s progress to my account</label>}
      {note}<button className="primary" style={{ width: '100%', fontSize: 18 }} disabled={busy}>{form === 'register' ? 'Make account' : form === 'login' ? 'Sign in' : 'Reset password'}</button>
    </form></>
  return <>
    <div className="social-cover"><Portrait id={account.avatarId}/><div><span>Signed in as</span> <strong>@{account.username}</strong></div></div>{note}
    <h3><ShieldCheck/>Privacy</h3>
    {(Object.keys(privacyText) as (keyof Privacy)[]).map(k => <label key={k} className="privacy-row"><span>{privacyText[k][0]}</span><select aria-label={privacyText[k][0]} value={String(account.privacy[k])} disabled={busy} onChange={e => { const v = e.target.value; void run(async () => { setAccount(await social.account.edit({ privacy: { [k]: k === 'search' ? v === 'true' : v } })) }) }}>{privacyText[k][1].map(([v, t]) => <option key={String(v)} value={String(v)}>{t}</option>)}</select></label>)}
    <details><summary>Username and password</summary>
      <form style={stack} onSubmit={e => { const v = values(e); void run(async () => { setAccount(await social.account.edit({ username: v.username! })); return 'Username changed.' }) }}><Field label="New username" name="username" defaultValue={account.username} minLength={3} maxLength={20} /><button className="glass" disabled={busy}>Change username</button></form>
      <form style={stack} onSubmit={e => { const v = values(e), f = e.currentTarget; void run(async () => { await social.account.password({ current: v.current!, password: v.password! }); f.reset(); list(await social.account.sessions()); return 'Password changed. Other devices were signed out.' }) }}><Field label="Current password" name="current" type="password" autoComplete="current-password" /><Field label="New password" name="password" type="password" autoComplete="new-password" minLength={8} /><button className="glass" disabled={busy}>Change password</button></form>
      <form style={stack} onSubmit={e => { const v = values(e); void run(async () => { keep((await social.account.recoveryCode(v.password!)).recoveryCode) }) }}><Field label="Password" name="password" type="password" autoComplete="current-password" /><button className="glass" disabled={busy}>Get a new recovery code</button></form>
    </details>
    <details><summary>Devices</summary>{devices?.sessions.map(s => <Row key={s.id} label={s.device + (s.current ? ' (this one)' : '')}>{!s.current && <Small disabled={busy} onClick={() => void run(async () => { await social.account.endSession(s.id); list(await social.account.sessions()) })}>Sign out</Small>}</Row>)}<button className="glass" disabled={busy} onClick={() => void run(async () => { await social.account.logoutOthers(); list(await social.account.sessions()); return 'Other devices were signed out.' })}>Sign out other devices</button></details>
    <button className="glass" disabled={busy} onClick={() => void run(async () => { await social.account.logout(); setAccount(null); load(await loadAccount()) })}>Sign out</button>
    <details className="danger"><summary>Delete account</summary><form style={stack} onSubmit={e => { const v = values(e); void run(async () => { await social.account.remove(v.password!); setAccount(null); load(await loadAccount()); return 'Your account and record were deleted.' }) }}><p>This removes your progress, statistics and friends for good. It cannot be undone.</p><Field label="Password" name="password" type="password" autoComplete="current-password" /><button className="glass" disabled={busy}>Delete for ever</button></form></details>
  </>
}

export function FriendsPage(props:{account:()=>void}) {
  const {account}=useLive()
  return <div className="social-ui"><SocialHub key={account?.playerId ?? 'guest'} {...props}/></div>
}
function SocialHub({ account: toAccount }: { account: () => void }) {
  const { account, socialTick, user } = useLive(), { busy, note, run } = useAction()
  const [lists, set] = useState<FriendList>(), [found, results] = useState<PlayerCard[]>(), [recent, setRecent] = useState<RecentOpponents>(), [rivals, setRivals] = useState<RivalryPage>(), [open, setOpen] = useState<Rivalry>(), [person, setPerson] = useState<PublicProfile>()
  const [error,fail]=useState(''), [retry,refresh]=useState(0)
  useEffect(() => {
    let active=true
    fail('')
    const report=(e:unknown)=>{if(active)fail(explain(e))}
    if(account) social.friends().then(v=>{if(active)set(v)}).catch(report)
    // A first visitor has no session until they are introduced.
    const ready=account?Promise.resolve():enterAgain()
    ready.then(()=>social.opponents()).then(v=>{if(active)setRecent(v)}).catch(report)
    ready.then(()=>social.rivalries()).then(v=>{if(active)setRivals(v)}).catch(report)
    return ()=>{active=false}
  }, [account?.playerId,socialTick,retry])
  useEffect(()=>{window.scrollTo(0,0)},[open?.rival.id,person?.id])
  const change = (job: () => Promise<FriendList>, said?: string) => void run(async () => { set(await job()); results(undefined); return said })
  const play = (p: string, source: 'friend' | 'rivalry' = 'friend') => void run(async () => { const i = await challenge(p, source); return `Invitation sent to ${i.to.name}. It lasts a minute.` })
  const act = (p: PlayerCard) => p.relation === 'none' && p.username ? <Small label={`Add ${p.name}`} disabled={busy} onClick={() => change(() => social.request(p.id), 'Request sent.')}>Add</Small> : p.relation === 'incoming' ? <Small label={`Accept ${p.name}`} disabled={busy} onClick={() => change(() => social.accept(p.id))}>Accept</Small> : <small>{{ friend: 'Friend', outgoing: 'Asked', blocked: 'Blocked', self: 'You', none: '', incoming: '' }[p.relation]}</small>
  const look = (p: PlayerCard) => <Small label={`View ${p.name}`} disabled={busy} onClick={() => void run(async () => setPerson(await social.player(p.id)))}>View</Small>
  if (person) return <><button className="glass" onClick={() => setPerson(undefined)}>Back to friends</button><Person p={person} note={person.status === 'in_match' ? 'in a match' : person.status ?? undefined} />{note}
    {person.details ? <><Row label="Anime IQ">{person.details.iq.value ?? '–'}{person.details.iq.low !== null && person.details.iq.high !== null ? ' · '+person.details.iq.low+'–'+person.details.iq.high : ''}{person.details.iq.provisional ? ' (provisional)' : ''}</Row><Row label="Wins against people">{person.details.human.wins} of {person.details.human.matches}</Row><Row label="Accuracy">{percent(person.details.accuracy)}</Row>{person.details.genres.map(g => <Row key={g.genre} label={g.genre}>{percent(g.accuracy)}</Row>)}</> : <p><LockKeyhole size={14}/> This player keeps their stats private.</p>}
    {person.relation === 'friend' && <button className="glass" disabled={busy} onClick={() => { change(() => social.unfriend(person.id), 'Removed.'); setPerson(undefined) }}>Remove friend</button>}
    {person.relation !== 'self' && <button className="glass" disabled={busy} onClick={() => { change(() => social.block(person.id), 'Blocked.'); setPerson(undefined) }}>Block</button>}</>
  if (open) {
    const rival=open.rival, share=open.encounters ? 100/open.encounters : 0
    return <>
      <button className="friend-button" onClick={()=>setOpen(undefined)}>Back to friends</button>
      <section className="duel-record">
        <div className="social-cap"><Swords size={17}/>Head to head</div>
        <div className="duel-players"><Portrait id={user.avatarId}/><span>VS</span>{'gone' in rival ? <UserRound/>:<Portrait id={rival.avatarId} gear={rival.equipped}/>}</div>
        <h3>You {open.wins} – {open.losses} {rival.name}</h3>
        <div className="duel-bar"><i style={{width:open.wins*share+'%'}}/><i style={{width:open.losses*share+'%'}}/></div>
        <span>{open.encounters} {open.encounters===1?'match':'matches'} · {open.draws} {open.draws===1?'draw':'draws'}</span>
      </section>
      {note}
      <button className="primary" disabled={busy || !open.canChallenge} onClick={() => play(rival.id, 'rivalry')}>{open.canChallenge ? 'Challenge' : 'Not available now'}</button>
      <Row label="Points">{open.score.mine} – {open.score.theirs}</Row>
      <Row label="Current streak">{open.streak ? `${open.streak.holder === 'me' ? 'You' : rival.name}, ${open.streak.count}` : '–'}</Row>
      <Row label="Biggest win">{open.biggestWin ? `${open.biggestWin.holder === 'me' ? 'You' : rival.name}, by ${open.biggestWin.margin}` : '–'}</Row>
      <Row label="Closest match">{open.closest ? `${open.closest.margin} points` : '–'}</Row>
      {(['mine','theirs'] as const).map(side=>{
        const g=open.genres[side][0]
        return g && <Row key={side} label={side==='mine'?'Your best genre':'Their best genre'}>{g.genre} · {percent(g.accuracy)}</Row>
      })}
      {!!open.recent.length && <h3><Clock3/>Recent duels</h3>}
      {open.recent.map(m=><Row key={m.matchId} label={new Date(m.finishedAt).toLocaleDateString()+' · '+modeName(m.mode)}><span className={m.result==='win'?'ice':'gold'}>{m.score} – {m.rival?.score ?? '–'}</span></Row>)}
    </>
  }
  const waiting = lists?.incoming ?? []
  return <>
    {error && <p role="status">{error} <Small onClick={()=>refresh(retry+1)}>Retry</Small></p>}
    {!account && note}
    {!account ? <><p>Friends need a free account, so they can find you again.</p><button className="primary" onClick={toAccount}>Make an account</button></> : <>
      <form onSubmit={e => { e.preventDefault(); const q = String(new FormData(e.currentTarget).get('q')); void run(async () => { const r = await social.search(q); results(r.players); return r.players.length ? undefined : 'Nobody found.' }) }} className="find-player"><div style={{ flex: 1 }}><Field label="Find a player" name="q" placeholder="Username" minLength={3} /></div><button className="glass" style={{ width: 'auto' }} disabled={busy}><Search size={17}/> Search</button></form>
      {note}{found?.map(p => <Person key={p.id} p={p}>{act(p)}{look(p)}</Person>)}
      {!!waiting.length && <h3>Friend requests</h3>}
      {waiting.map(p => <Person key={p.id} p={p} note="wants to be friends">{act(p)}<Small label={`Decline ${p.name}`} disabled={busy} onClick={() => change(() => social.dismiss(p.id))}>Decline</Small></Person>)}
      <h3><UsersRound/>Friends <small>{lists?.friends.length}</small></h3>{lists?.friends.map(p => <Person key={p.id} p={p} note={p.status === 'in_match' ? 'in a match' : p.status}>{p.status === 'online' && <Small label={`Invite ${p.name}`} disabled={busy} onClick={() => play(p.id)}>Invite</Small>}{look(p)}</Person>)}{lists && !lists.friends.length && <p>No friends yet. Search for a username above.</p>}
      {lists?.outgoing.map(p => <Person key={p.id} p={p} note="asked"><Small label={`Cancel ${p.name}`} disabled={busy} onClick={() => change(() => social.dismiss(p.id))}>Cancel</Small></Person>)}
      {!!lists?.blocked.length && <details><summary>Blocked</summary>{lists.blocked.map(p => <Person key={p.id} p={p}><Small label={`Unblock ${p.name}`} disabled={busy} onClick={() => change(() => social.unblock(p.id))}>Unblock</Small></Person>)}</details>}</>}
    {!!rivals?.rivalries.length && <><h3><Swords/>Rivals</h3>{rivals.rivalries.map(r => <Row key={r.rival.id} label={r.rival.name}>{r.wins} – {r.losses} <Small label={`Rivalry with ${r.rival.name}`} disabled={busy} onClick={() => void run(async () => setOpen(await social.rivalry(r.rival.id)))}><ChevronRight size={16}/></Small></Row>)}{rivals.next && <button className="glass" disabled={busy} onClick={()=>void run(async()=>{const next=await social.rivalries({cursor:rivals.next});setRivals({...next,rivalries:[...rivals.rivalries,...next.rivalries]})})}>More rivals</button>}</>}
    {account && !!recent?.opponents.some(o => o.relation === 'none' && o.username) && <><h3>Played lately</h3>{recent.opponents.filter(o => o.relation === 'none' && o.username).map(p => <Person key={p.id} p={p}>{act(p)}</Person>)}</>}
  </>
}

export { StatsMore } from './StatsMore.tsx'
