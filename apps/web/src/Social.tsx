// Plain, working screens for accounts, friends, rivalries and Anime IQ. ChatGPT owns their final design.
import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { AccountState, AnimeIq, FriendList, PlayerCard, PlayerStats, Privacy, PublicProfile, RecentOpponents, Rivalry, RivalryPage, Sessions } from '../../../packages/contracts/index.ts'
import { answerInvite, challenge, explain, loadAccount, setAccount, social, useLive } from './live.ts'
import { modeName } from './modes.ts'
import { Portrait } from './Identity.tsx'

const percent = (n: number | null) => n === null ? '–' : `${Math.round(n * 100)}%`
const seconds = (ms: number | null) => ms === null ? '–' : `${(ms / 1000).toFixed(1)} s`
const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="item row"><span>{label}</span><b>{children}</b></div>
const Person = ({ p, note, children }: { p: PlayerCard; note?: string; children?: ReactNode }) => <div className="item row"><div className="seat"><Portrait id={p.avatarId} gear={p.equipped} /><div>{p.name}<br /><small>{p.username ? '@' + p.username : 'Guest'} · Lv. {p.level}{note ? ' · ' + note : ''}</small></div></div><span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>{children}</span></div>
const Small = ({ children, onClick, label, disabled }: { children: ReactNode; onClick: () => void; label?: string; disabled?: boolean }) => <button type="button" className="circle" style={{ width: 'auto', minHeight: 44, padding: '0 12px', borderRadius: 22 }} aria-label={label} disabled={disabled} onClick={onClick}>{children}</button>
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
  if (!incoming) return null
  return <div className="banner" role="alertdialog" aria-label="Match invitation" style={{ width: 'min(92vw, 420px)' }}><p style={{ margin: '0 0 10px' }}>{incoming.from.name} invites you to {modeName(incoming.rules.mode)} · {incoming.rules.count} rounds</p><button className="circle" style={{ width: 'auto', minHeight: 44, padding: '0 14px', borderRadius: 22 }} disabled={busy} onClick={() => void answerInvite(true)}>Accept</button> <button className="circle" style={{ width: 'auto', minHeight: 44, padding: '0 14px', borderRadius: 22 }} disabled={busy} onClick={() => void answerInvite(false)}>Decline</button></div>
}

const Code = ({ code, done }: { code: string; done: () => void }) => <><p>Save this recovery code somewhere safe. It is the only way back in if you forget your password, and it is shown once.</p><div className="code ice" style={{ fontSize: 19, letterSpacing: 1, wordBreak: 'break-word' }}>{code}</div><button className="glass" onClick={() => void navigator.clipboard?.writeText(code).catch(() => {})}>Copy code</button><button className="primary" onClick={done}>I saved it</button></>
const privacyText: { [K in keyof Privacy]: [string, [Privacy[K], string][]] } = {
  profile: ['Who sees my stats', [['everyone', 'Everyone'], ['friends', 'Friends'], ['nobody', 'Nobody']]], presence: ['Who sees when I am online', [['friends', 'Friends'], ['nobody', 'Nobody']]],
  invites: ['Who can invite me', [['played', 'Friends and people I have played'], ['friends', 'Friends'], ['nobody', 'Nobody']]], requests: ['Who can send friend requests', [['everyone', 'Everyone'], ['played', 'People I have played'], ['nobody', 'Nobody']]],
  search: ['Show me in search', [[true, 'Yes'], [false, 'No']]]
}
export function AccountPanel() {
  const { account, user } = useLive(), { busy, note, run } = useAction()
  const [state, load] = useState<AccountState>(), [form, show] = useState<'register' | 'login' | 'recover'>('register'), [code, keep] = useState(''), [devices, list] = useState<Sessions>()
  useEffect(() => { loadAccount().then(load).catch(() => {}); if (account) social.account.sessions().then(list).catch(() => {}) }, [account?.playerId])
  if (code) return <Code code={code} done={() => keep('')} />
  if (!state) return <p role="status">Loading…</p>
  if (!account && !state.available) return <><p role="status">{state.reason === 'no_permanent_storage' ? 'Accounts are not switched on yet. You can keep playing as a guest, and this browser remembers your progress.' : 'Accounts are not reachable right now. Try again in a minute.'}</p></>
  const values = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string> }
  if (!account) return <>
    <p>{state.guest?.matches ? `You are a guest with ${state.guest.matches} matches and ${state.guest.xp} XP. An account keeps them on every device.` : 'An account keeps your progress on every device. Playing as a guest is always fine.'}</p>
    <div className="segments" role="group" aria-label="Account">{([['register', 'New'], ['login', 'Sign in'], ['recover', 'Forgot']] as const).map(([k, t]) => <button key={k} type="button" aria-pressed={form === k} onClick={() => show(k)}>{t}</button>)}</div>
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
    <p>Signed in as <b className="ice">@{account.username}</b></p>{note}
    {(Object.keys(privacyText) as (keyof Privacy)[]).map(k => <label key={k} className="item row"><span>{privacyText[k][0]}</span><select aria-label={privacyText[k][0]} value={String(account.privacy[k])} disabled={busy} onChange={e => { const v = e.target.value; void run(async () => { setAccount(await social.account.edit({ privacy: { [k]: k === 'search' ? v === 'true' : v } })) }) }}>{privacyText[k][1].map(([v, t]) => <option key={String(v)} value={String(v)}>{t}</option>)}</select></label>)}
    <details><summary>Username and password</summary>
      <form style={stack} onSubmit={e => { const v = values(e); void run(async () => { setAccount(await social.account.edit({ username: v.username! })); return 'Username changed.' }) }}><Field label="New username" name="username" defaultValue={account.username} minLength={3} maxLength={20} /><button className="glass" disabled={busy}>Change username</button></form>
      <form style={stack} onSubmit={e => { const v = values(e), f = e.currentTarget; void run(async () => { await social.account.password({ current: v.current!, password: v.password! }); f.reset(); return 'Password changed. Other devices were signed out.' }) }}><Field label="Current password" name="current" type="password" autoComplete="current-password" /><Field label="New password" name="password" type="password" autoComplete="new-password" minLength={8} /><button className="glass" disabled={busy}>Change password</button></form>
      <form style={stack} onSubmit={e => { const v = values(e); void run(async () => { keep((await social.account.recoveryCode(v.password!)).recoveryCode) }) }}><Field label="Password" name="password" type="password" autoComplete="current-password" /><button className="glass" disabled={busy}>Get a new recovery code</button></form>
    </details>
    <details><summary>Devices</summary>{devices?.sessions.map(s => <Row key={s.id} label={s.device + (s.current ? ' (this one)' : '')}>{!s.current && <Small disabled={busy} onClick={() => void run(async () => { await social.account.endSession(s.id); list(await social.account.sessions()) })}>Sign out</Small>}</Row>)}<button className="glass" disabled={busy} onClick={() => void run(async () => { await social.account.logoutOthers(); list(await social.account.sessions()); return 'Other devices were signed out.' })}>Sign out other devices</button></details>
    <button className="glass" disabled={busy} onClick={() => void run(async () => { await social.account.logout(); setAccount(null); load(await loadAccount()) })}>Sign out</button>
    <details><summary>Delete account</summary><form style={stack} onSubmit={e => { const v = values(e); void run(async () => { await social.account.remove(v.password!); setAccount(null); load(await loadAccount()); return 'Your account and record were deleted.' }) }}><p>This removes your progress, statistics and friends for good. It cannot be undone.</p><Field label="Password" name="password" type="password" autoComplete="current-password" /><button className="glass" disabled={busy}>Delete for ever</button></form></details>
  </>
}

export function FriendsPage({ account: toAccount }: { account: () => void }) {
  const { account, socialTick } = useLive(), { busy, note, run } = useAction()
  const [lists, set] = useState<FriendList>(), [found, results] = useState<PlayerCard[]>(), [recent, setRecent] = useState<RecentOpponents>(), [rivals, setRivals] = useState<RivalryPage>(), [open, setOpen] = useState<Rivalry>(), [person, setPerson] = useState<PublicProfile>()
  useEffect(() => { social.friends().then(set).catch(() => {}) }, [account?.playerId, socialTick])
  useEffect(() => { social.opponents().then(setRecent).catch(() => {}); social.rivalries().then(setRivals).catch(() => {}) }, [account?.playerId])
  const change = (job: () => Promise<FriendList>, said?: string) => void run(async () => { set(await job()); results(undefined); return said })
  const play = (p: string, source: 'friend' | 'rivalry' = 'friend') => void run(async () => { const i = await challenge(p, source); return `Invitation sent to ${i.to.name}. It lasts a minute.` })
  const act = (p: PlayerCard) => p.relation === 'none' && p.username ? <Small label={`Add ${p.name}`} disabled={busy} onClick={() => change(() => social.request(p.id), 'Request sent.')}>Add</Small> : p.relation === 'incoming' ? <Small label={`Accept ${p.name}`} disabled={busy} onClick={() => change(() => social.accept(p.id))}>Accept</Small> : <small>{{ friend: 'Friend', outgoing: 'Asked', blocked: 'Blocked', self: 'You', none: '', incoming: '' }[p.relation]}</small>
  const look = (p: PlayerCard) => <Small label={`View ${p.name}`} disabled={busy} onClick={() => void run(async () => setPerson(await social.player(p.id)))}>View</Small>
  if (person) return <><button className="glass" onClick={() => setPerson(undefined)}>Back to friends</button><Person p={person} note={person.status === 'in_match' ? 'in a match' : person.status ?? undefined} />{note}
    {person.details ? <><Row label="Anime IQ">{person.details.iq.value ?? '–'}{person.details.iq.provisional ? ' (provisional)' : ''}</Row><Row label="Wins against people">{person.details.human.wins} of {person.details.human.matches}</Row><Row label="Accuracy">{percent(person.details.accuracy)}</Row>{person.details.genres.map(g => <Row key={g.genre} label={g.genre}>{percent(g.accuracy)}</Row>)}</> : <p>This player keeps their stats private.</p>}
    {person.relation === 'friend' && <button className="glass" disabled={busy} onClick={() => { change(() => social.unfriend(person.id), 'Removed.'); setPerson(undefined) }}>Remove friend</button>}
    {person.relation !== 'self' && <button className="glass" disabled={busy} onClick={() => { change(() => social.block(person.id), 'Blocked.'); setPerson(undefined) }}>Block</button>}</>
  if (open) return <><button className="glass" onClick={() => setOpen(undefined)}>Back to friends</button><h3>You {open.wins} – {open.losses} {open.rival.name}</h3>{note}
    <Row label="Matches">{open.encounters}{open.draws ? ` (${open.draws} drawn)` : ''}</Row><Row label="Points">{open.score.mine} – {open.score.theirs}</Row><Row label="Current streak">{open.streak ? `${open.streak.holder === 'me' ? 'You' : open.rival.name}, ${open.streak.count}` : '–'}</Row><Row label="Biggest win">{open.biggestWin ? `${open.biggestWin.holder === 'me' ? 'You' : open.rival.name}, by ${open.biggestWin.margin}` : '–'}</Row><Row label="Closest match">{open.closest ? `${open.closest.margin} points` : '–'}</Row>
    <Row label="Your best genre">{open.genres.mine[0]?.genre ?? '–'}</Row><Row label="Their best genre">{open.genres.theirs[0]?.genre ?? '–'}</Row><button className="primary" disabled={busy || !open.canChallenge} onClick={() => play(open.rival.id, 'rivalry')}>{open.canChallenge ? 'Challenge' : 'Not available now'}</button></>
  const waiting = lists?.incoming ?? []
  return <>
    {!account ? <><p>Friends need a free account, so they can find you again.</p><button className="primary" onClick={toAccount}>Make an account</button></> : <>
      <form onSubmit={e => { e.preventDefault(); const q = String(new FormData(e.currentTarget).get('q')); void run(async () => { const r = await social.search(q); results(r.players); return r.players.length ? undefined : 'Nobody found.' }) }} style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}><div style={{ flex: 1 }}><Field label="Find a player" name="q" placeholder="Username" minLength={3} /></div><button className="glass" style={{ width: 'auto' }} disabled={busy}>Search</button></form>
      {note}{found?.map(p => <Person key={p.id} p={p}>{act(p)}{look(p)}</Person>)}
      {waiting.map(p => <Person key={p.id} p={p} note="wants to be friends">{act(p)}<Small label={`Decline ${p.name}`} disabled={busy} onClick={() => change(() => social.dismiss(p.id))}>Decline</Small></Person>)}
      <h3>Friends</h3>{lists?.friends.map(p => <Person key={p.id} p={p} note={p.status === 'in_match' ? 'in a match' : p.status}>{p.status === 'online' && <Small label={`Invite ${p.name}`} disabled={busy} onClick={() => play(p.id)}>Invite</Small>}{look(p)}</Person>)}{lists && !lists.friends.length && <p>No friends yet. Search for a username above.</p>}
      {lists?.outgoing.map(p => <Person key={p.id} p={p} note="asked"><Small label={`Cancel ${p.name}`} disabled={busy} onClick={() => change(() => social.dismiss(p.id))}>Cancel</Small></Person>)}
      {!!lists?.blocked.length && <details><summary>Blocked</summary>{lists.blocked.map(p => <Person key={p.id} p={p}><Small label={`Unblock ${p.name}`} disabled={busy} onClick={() => change(() => social.unblock(p.id))}>Unblock</Small></Person>)}</details>}</>}
    {!!rivals?.rivalries.length && <><h3>Rivals</h3>{rivals.rivalries.map(r => <Row key={r.rival.id} label={r.rival.name}>{r.wins} – {r.losses} <Small label={`Rivalry with ${r.rival.name}`} disabled={busy} onClick={() => void run(async () => setOpen(await social.rivalry(r.rival.id)))}>Open</Small></Row>)}</>}
    {account && !!recent?.opponents.some(o => o.relation === 'none' && o.username) && <><h3>Played lately</h3>{recent.opponents.filter(o => o.relation === 'none' && o.username).map(p => <Person key={p.id} p={p}>{act(p)}</Person>)}</>}
  </>
}

export function StatsMore() {
  const { account } = useLive(), [iq, setIq] = useState<AnimeIq>(), [stats, set] = useState<PlayerStats>(), [vs, choose] = useState<'human' | 'bot'>('human')
  useEffect(() => { social.iq().then(setIq).catch(() => {}) }, [account?.playerId]); useEffect(() => { social.stats({ vs }).then(set).catch(() => {}) }, [account?.playerId, vs])
  return <>
    {iq && <><h3>Anime IQ</h3><div className="code ice" data-iq>{iq.value ?? '–'}</div><p>{iq.value === null ? 'Answer a few questions to get a first estimate.' : `${iq.provisional ? 'Provisional: ' : ''}probably between ${iq.low} and ${iq.high}. 100 means getting about half of middling pictures right without clues.`}</p>{iq.provisional && iq.needs.map(n => <Row key={n.text} label={n.text}>{n.have} / {n.goal}</Row>)}</>}
    <h3>In detail</h3><div className="segments" role="group" aria-label="Opponents">{(['human', 'bot'] as const).map(v => <button key={v} aria-pressed={vs === v} onClick={() => choose(v)}>{v === 'human' ? 'People' : 'Bots'}</button>)}</div>
    {stats && <><Row label="Won">{stats.matches.wins} of {stats.matches.matches}</Row><Row label="Longest win streak">{stats.matches.longestWinStreak}</Row><Row label="Accuracy">{percent(stats.answers.answered ? stats.answers.accuracy : null)}</Row><Row label="Average answer">{seconds(stats.answers.averageMs)}</Row>{(['easy', 'medium', 'hard'] as const).map(t => <Row key={t} label={t[0]!.toUpperCase() + t.slice(1)}>{stats.difficulty[t].answered ? percent(stats.difficulty[t].accuracy) : '–'}</Row>)}{stats.records.map(r => <Row key={r.kind} label={r.label}>{r.unit === 'ms' ? seconds(r.value) : r.unit === 'share' ? percent(r.value) : r.value}</Row>)}</>}
  </>
}
