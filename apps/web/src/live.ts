import type {Waiting} from './Discovery.tsx'
// Connects the screens to the real server. No scores, rivals or answers are invented here.
import { useSyncExternalStore } from 'react'
import { AniqError, createAniqClient } from '../../../packages/client/index.ts'
import { createSocialClient } from '../../../packages/client/social.ts'
import type { Account, Collection, Command, Invite, ContentStats, MatchReview, QueueStatus, Room, SaveReply } from '../../../packages/contracts/index.ts'
import { warmSearch } from './load.ts'
import { isPlayMode, lengths, rulesFor } from './modes.ts'
import type { Setup } from './modes.ts'

export type User = { avatarId:string; name: string; haptics?:boolean; sound: boolean; games: number; best: number } & Setup
const load = <T,>(key: string, fallback: T): T => { try { return { ...fallback, ...JSON.parse(localStorage.getItem(key) ?? '{}') } } catch { return fallback } }
const keep = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* private mode: play on without saving */ } }
const remember = (code: string | null) => { try { if (code) sessionStorage.setItem('aniqRoom', code); else sessionStorage.removeItem('aniqRoom') } catch { /* ignore */ } }
const lastRoom = () => { try { return sessionStorage.getItem('aniqRoom') } catch { return null } }

const texts: Record<string, string> = {
  room_not_found: 'That room does not exist or has closed.', room_full: 'That room is full.', match_in_progress: 'That match has already started.',
  pool_empty: 'No pictures are available for this match yet.', disconnected: 'Could not reach the server. Try again.', timeout: 'The server is not answering. Check your connection and try again.', in_match: 'Leave your current match first.'
}
export const client = createAniqClient(location.origin)
export const social = createSocialClient(client)
type State = { account: Account | null; incoming: Invite | null; /** Goes up when lists on screen should be loaded again. */ socialTick: number; waiting?: Waiting; user: User; room: Room | null; status: string; queue: QueueStatus['status']; error: string; content: ContentStats | null; review: MatchReview | null; collection: Collection | null; busy: boolean }
let state: State = {
  user: load<User>('aniq1', { avatarId:'lg-0-0-0-0', name: `Guest ${Math.floor(100 + Math.random() * 900)}`, sound: false, games: 0, best: 0, mode: 'rush', difficulty: 'mixed', pictures: 'all', series: 'one-piece', length: 8 }),
  account: null, incoming: null, socialTick: 0, room: null, status: 'offline', queue: 'idle', error: '', content: null, review: null, collection: null, busy: false
}
if (!isPlayMode(state.user.mode)) state.user.mode = 'rush'
if (!lengths.includes(state.user.length)) state.user.length = 8
const listeners = new Set<() => void>()
const patch = (p: Partial<State>) => { state = { ...state, ...p }; for (const l of [...listeners]) l() }
export const useLive = () => useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l) } }, () => state)
export const live = () => state

export const explain = (e: unknown) => e instanceof AniqError ? texts[e.code] ?? e.message : 'Something went wrong. Try again.'
export const clearError = () => patch({ error: '' })
/** Runs one user action. Shows a readable message if it fails. */
const act = async (run: () => Promise<unknown>) => {
  if (state.busy) return
  patch({ busy: true, error: '' })
  try { await run() } catch (e) { patch({ error: explain(e) }) } finally { patch({ busy: false }) }
}
export const send = (c: Command) => client.send(c)
const waking = 'Still connecting. The server may be waking up.'
/** A stalled request is asked again. The waits add up to a minute, which is how long a sleeping free server takes to wake. */
const enter = async () => {
  for (const limit of [10_000, 20_000, 30_000]) {
    try { await enterAgain(limit); break } catch (e) { if (!(e instanceof AniqError && (e.code === 'timeout' || e.code === 'storage_unreachable')) || limit === 30_000) throw e; patch({ error: waking }); if (e.code !== 'timeout') await new Promise(ok => setTimeout(ok, 4_000)) }
  }
  await client.connect()
  if (state.error === waking) patch({ error: '' })
}

let startedFor = -1, reviewed = ''
client.onStatus(status => {
  patch({ status })
  if (!state.room) return
  // A restarted server has forgotten this visitor, and refuses the socket until it is told who they are.
  if (status === 'offline') enterAgain().catch(() => {})
  if (status === 'online' && !client.room) { remember(null); patch({ room: null, review: null, error: 'The server restarted, so that match ended. Nothing was lost from your record.' }) }
})
/** This player's signed progress. A server that lost its records gets it back the next time we introduce ourselves. */
const savedPlayer = () => { try { return localStorage.getItem('aniqSave') ?? undefined } catch { return undefined } }
export const keepPlayer = () => client.get<SaveReply>('/api/v1/me/save').then(s => { if (s.save) localStorage.setItem('aniqSave', s.save); else if (state.account) localStorage.removeItem('aniqSave') }).catch(() => {})
/** An account's name and look live on the server, so every device shows the same ones. */
const adopt = (name: string, avatarId: string) => { if (name === state.user.name && avatarId === state.user.avatarId) return; const user = { ...state.user, name, avatarId }; patch({ user }); keep('aniq1', user) }
const introduce = async (limit?: number) => { const g = await client.guest(state.user.name, state.user.avatarId, savedPlayer(), limit); if (g.username) adopt(g.name, g.avatarId); return g }
let entering: ReturnType<typeof introduce> | null = null
/** Several parts of a page may ask at once. On a first visit each separate request would make another guest. */
export const enterAgain = (limit?: number) => entering ??= introduce(limit).finally(() => { entering = null })
client.subscribe(m => {
  if (m.type !== 'snapshot') return
  const room = m.room
  patch({ room }); remember(room.code)
  // Once everyone is ready the host's device starts, so nobody has to press a third button.
  if (room.phase === 'lobby' && room.hostId === m.selfId && room.eligible > 0 && room.players.length > 1 && room.players.every(p => p.ready && p.connected) && startedFor !== room.revision) {
    startedFor = room.revision
    client.send({ type: 'start', revision: room.revision }).catch(e => { if (!(e instanceof AniqError && e.retryable)) patch({ error: explain(e) }) })
  }
  if ((room.phase === 'results' || room.phase === 'cancelled') && room.matchId && reviewed !== room.matchId) {
    reviewed = room.matchId
    const me = room.players.find(p => p.id === m.selfId)
    if (room.phase === 'results' && me) save({ games: state.user.games + 1, best: Math.max(state.user.best, me.score) })
    client.get<MatchReview>(`/api/v1/matches/${room.matchId}/review`).then(review => { if(state.room?.matchId===review.matchId)patch({review}) }).catch(() => {})
    void keepPlayer()
  }
  if (room.phase === 'preparing' && state.review) patch({ review: null })
})

export const save = (p: Partial<User>) => {
  const user = { ...state.user, ...p }
  patch({ user }); keep('aniq1', user)
  if (p.name && (state.account || client.status === 'online')) client.guest(user.name, user.avatarId, undefined, undefined, true).catch(() => {})
}
export const createRoom = (hints: boolean) => act(async () => { await enter(); await send({ type: 'create', rules: rulesFor(state.user, hints) }) })
export const joinRoom = (code: string) => act(async () => { await enter(); await send({ type: 'join', code: code.trim().toUpperCase() }) })
export const setReady = (ready: boolean) => act(async () => {
  try { await send({ type: 'ready', ready, revision: state.room!.revision }) } catch (e) {
    if (!(e instanceof AniqError && e.code === 'stale_revision')) throw e // the lobby moved on; the new state is on screen
  }
})
export const rematch = () => act(() => send({ type: 'rematch', matchId: state.room!.matchId! }))
export const leave = () => act(async () => {
  if (state.queue !== 'idle') { patch({ queue: 'idle', waiting:undefined }); await client.post('/api/v1/queue', {}, 'DELETE') }
  if (state.room) { try { if (client.status === 'online') await send({ type: 'leave' }); else { client.close(); client.forgetRoom() } } finally { remember(null); patch({ room: null, review: null }) } }
})
/** Reasons that pressing Ready again cannot fix. */
const noMatch = new Set(['pool_empty', 'revenge_unavailable', 'daily_blocked'])
/** Either player may join second and reset readiness, so repeat until it holds. */
const readyUp = async () => {
  let asked = 0
  for (let i = 0; i < 40 && (!state.room || state.room.phase === 'lobby'); i++) {
    const room = state.room, me = room?.players.find(p => p.id === client.selfId)
    if (room && room.players.length === room.rules.capacity && !me?.ready) { if (asked++ && noMatch.has(room.reason ?? '')) return; await send({ type: 'ready', ready: true, revision: room.revision }).catch(() => {}) }
    await new Promise(ok => setTimeout(ok, 250))
  }
}
export type BotLevel = 'easy' | 'normal' | 'hard'
export const playBot = (level: BotLevel) => act(async () => {
  if (state.queue !== 'idle') { patch({ queue: 'idle', waiting:undefined }); await client.post('/api/v1/queue', {}, 'DELETE') }
  await enter()
  await client.post<QueueStatus>('/api/v1/practice', { level, rules: rulesFor(state.user) })
  await readyUp()
})
let searchTicket=0
export const quickMatch = () => act(async () => {
  await enter()
  let q = await client.post<QueueStatus>('/api/v1/queue', { rules: rulesFor(state.user) })
  patch({ queue: q.status, waiting:q.status==='waiting'?q:undefined })
  const ticket=++searchTicket
  void (async () => {
    try {
      while (state.queue === 'waiting' && q.status === 'waiting') {
        await new Promise(ok => setTimeout(ok,1500))
        if(state.queue!=='waiting'||ticket!==searchTicket)return
        q=await client.get<QueueStatus>('/api/v1/queue')
        if(ticket!==searchTicket||state.queue!=='waiting')return
        if(q.status==='waiting')patch({waiting:q})
      }
      if (state.queue === 'idle'||ticket!==searchTicket) return
      patch({ queue: 'idle', waiting:undefined })
      if (q.status !== 'matched') return patch({ error: 'The search ended. Try again.' })
      await send({ type: 'join', code: q.code })
      await readyUp()
    } catch (e) { if(ticket===searchTicket&&state.queue!=='idle')patch({ queue:'idle',waiting:undefined,error:explain(e) })
      else if(ticket===searchTicket&&q.status==='matched')patch({error:explain(e)}) }
  })()
})
export const loadContent = () => client.get<ContentStats>('/api/v1/content').then(content => patch({ content })).catch(() => {})
export const loadCollection = () => { client.get<Collection>('/api/v1/me/collection').then(collection => patch({ collection })).catch(() => {}) }

/** Reload returns to the same seat; an invite link opens its room. */
export const boot = async () => {
  void loadContent(); warmSearch().catch(() => {})
  void loadAccount().catch(() => {})
  if (savedPlayer()) await enterAgain().catch(() => {}) // before anything asks for progress
  const invite = new URLSearchParams(location.search).get('room'), last = lastRoom()
  if (invite) history.replaceState(null, '', '/')
  if (last && last !== invite?.toUpperCase()) {
    try { await client.connect(); await send({ type: 'resume', code: last, lastRevision: -1 }); if (!invite) return } catch { remember(null) }
  }
  if (invite) await joinRoom(invite)
}
// ---- accounts and friends ----
let stopListening: (() => void) | null = null
/** How far this phone's clock is ahead of the server's. */
let ahead = 0
const stopEvents = () => { stopListening?.(); stopListening = null }
const refresh = () => patch({ socialTick: state.socialTick + 1 })
/** Both players of an accepted invitation arrive here, once each. */
let seated = ''
const takeSeat = (code: string) => {
  if (seated === code) return
  seated = code; searchTicket++; patch({ incoming: null, queue: 'idle', waiting: undefined })
  void (async () => {
    try {
      await enter()
      if (state.room && state.room.code !== code) await send({ type: 'leave' }).catch(() => {})
      await send({ type: 'join', code }); await readyUp()
    } catch (e) { seated = ''; patch({ error: explain(e) }) }
  })()
}
const listen = () => {
  if (stopListening) return
  stopListening = social.listen(e => {
    if (e.type === 'hello') { ahead = Date.now() - e.serverAt; refresh() }
    // Counted down with this phone's clock, so its end is given in that clock too.
    else if (e.type === 'invite') patch({ incoming: { ...e.invite, expiresAt: e.invite.expiresAt + ahead } })
    else if (e.type === 'invite_closed') { if (state.incoming?.id === e.inviteId) patch({ incoming: null }); refresh() }
    else if (e.type === 'matched') takeSeat(e.code)
    else if (e.type === 'signed_out') { stopEvents(); patch({ account: null, incoming: null }); refresh() }
    else refresh()
  })
}
/** Takes on whoever the server says is signed in here. `moved` after signing in or out, when this browser became another player. */
export const setAccount = (account: Account | null, moved = true) => {
  const other = account?.playerId !== state.account?.playerId
  patch({ account, ...(other ? { incoming: null, collection: null } : {}) })
  if (other) { stopEvents(); if (moved && !state.room) client.close() } // the socket belongs to the player it was opened for
  if (account) { adopt(account.name, account.avatarId); try { localStorage.removeItem('aniqSave') } catch { /* ignore */ } listen() }
  refresh()
}
export const loadAccount = async () => { const s = await social.account.state(); if (s.account || state.account) setAccount(s.account, false); return s }
export const answerInvite = (yes: boolean) => act(async () => {
  const i = state.incoming
  if (!i) return
  if (yes) takeSeat((await social.acceptInvite(i.id)).code); else await social.declineInvite(i.id)
  patch({ incoming: null })
})
/** Challenges with the match settings chosen on the Play screen. */
export const challenge = async (player: string, source: Invite['source'] = 'friend') => { await enter(); listen(); return social.invite(player, rulesFor(state.user), source) }
export const inviteLink = (code: string) => `${location.origin}/?room=${code}`
/** Copies on HTTPS, uses the share sheet on phones, and otherwise reports that the code must be read out. */
export const invite = async (code: string): Promise<string> => {
  const url = inviteLink(code)
  try { if (navigator.share) { await navigator.share({ title: 'AniQ', text: `Join my AniQ duel: ${code}`, url }); return 'Shared' } } catch { return '' }
  try { await navigator.clipboard.writeText(url); return 'Link copied' } catch { return url }
}
