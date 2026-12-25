// Friends, blocks, presence and invitations. Lists live in the database; who is online and who is inviting whom lives here.
import { randomUUID } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import type { Friend, FriendList, Invite, Invites, PlayerCard, PresenceStatus, PublicProfile, RecentOpponents, Relation, Rivalry, RivalryPage, RivalrySummary, Rules, SocialEvent } from '../../../packages/contracts/index.ts'
import { feats, levelOf } from '../../../packages/rules/progression.ts'
import type { Accounts } from './accounts.ts'
import { checkRules } from './room.ts'
import type { Hub } from './hub.ts'
import { HttpError } from './http.ts'
import type { Limiter } from './http.ts'
import { lookOf } from './progress.ts'
import type { Stats } from './stats.ts'
import type { Store } from './store.ts'

type Stream = { res: ServerResponse; key: string }
type Held = Omit<Invite, 'from' | 'to'> & { from: string; to: string; code: string | null }
export const socialLimits = {
  friends: 200, openRequests: 50, blocks: 500, streams: 4,
  /** A declined request cannot be repeated for this long. */
  declinedMs: 7 * 86_400_000,
  inviteMs: 60_000,
  /** Phones drop and reopen connections all the time, so nobody goes offline at once. */
  offlineMs: 8_000
} as const
const pair = (a: string, b: string): [string, string] => a < b ? [a, b] : [b, a]
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v)
const missing = () => new HttpError(404, 'player_not_found', 'No player found')

export class Social {
  private readonly store: Store; private readonly hub: Hub; private readonly accounts: Accounts; private readonly stats: Stats; private readonly limit: Limiter
  private readonly streams = new Map<string, Set<Stream>>()
  private readonly status = new Map<string, PresenceStatus>()
  private readonly seen = new Map<string, number>()
  private readonly invites = new Map<string, Held>()
  private readonly timer: NodeJS.Timeout
  private readonly pulse: NodeJS.Timeout
  constructor(o: { store: Store; hub: Hub; accounts: Accounts; stats: Stats; limit: Limiter }) {
    this.store = o.store; this.hub = o.hub; this.accounts = o.accounts; this.stats = o.stats; this.limit = o.limit
    this.timer = setInterval(() => this.tick(), 1_000); this.timer.unref()
    this.pulse = setInterval(() => { for (const s of this.streams.values()) for (const { res } of s) res.write(': still here\n\n') }, 25_000); this.pulse.unref()
  }
  close() { clearInterval(this.timer); clearInterval(this.pulse); for (const s of this.streams.values()) for (const { res } of s) res.end() }

  // ---- event stream ----
  open(player: string, key: string, res: ServerResponse) {
    const own = this.streams.get(player) ?? new Set<Stream>(), stream = { res, key }
    this.streams.set(player, own)
    if (own.size >= socialLimits.streams) { const oldest = own.values().next().value!; own.delete(oldest); oldest.res.end() }
    own.add(stream)
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
    res.write(`retry: 3000\ndata: ${JSON.stringify({ type: 'hello', playerId: player, serverAt: Date.now() } satisfies SocialEvent)}\n\n`)
    res.on('error', () => {})
    res.on('close', () => { own.delete(stream); if (!own.size && this.streams.get(player) === own) this.streams.delete(player) })
    this.tick()
    for (const i of this.pending()) if (i.to === player) this.tell(player, { type: 'invite', invite: this.show(i, player) })
  }
  tell(player: string, e: SocialEvent) { for (const { res } of this.streams.get(player) ?? []) res.write(`data: ${JSON.stringify(e)}\n\n`) }
  /** Closes the streams of ended sessions. `keep` is the session that stays. */
  signedOut(player: string, gone: (key: string) => boolean) {
    for (const s of [...this.streams.get(player) ?? []]) if (gone(s.key)) { s.res.write(`data: ${JSON.stringify({ type: 'signed_out' } satisfies SocialEvent)}\n\n`); s.res.end() }
  }

  // ---- presence ----
  private truth(id: string): PresenceStatus { return this.hub.inMatch(id) ? 'in_match' : this.streams.has(id) || this.hub.connected(id) ? 'online' : 'offline' }
  /** Works out who changed, and tells only their friends. */
  private tick() {
    const now = Date.now()
    for (const id of new Set([...this.streams.keys(), ...this.hub.people(), ...this.status.keys()])) {
      const real = this.truth(id), had = this.status.get(id)
      if (real !== 'offline') this.seen.set(id, now)
      const next = real === 'offline' && now - (this.seen.get(id) ?? 0) < socialLimits.offlineMs ? had === 'in_match' ? 'online' : had ?? 'offline' : real
      if (next === (had ?? 'offline')) { if (next === 'offline') this.status.delete(id); continue }
      if (next === 'offline') this.status.delete(id); else this.status.set(id, next)
      if (this.accounts.privacy(id).presence === 'friends') for (const f of this.friendIds(id)) this.tell(f, { type: 'presence', playerId: id, status: next })
    }
    for (const i of this.invites.values()) if (now >= i.expiresAt) { this.invites.delete(i.id); if (!i.code) this.closeInvite(i, 'expired') }
    if (this.seen.size > 5_000) for (const [id, at] of this.seen) if (now - at > 86_400_000) this.seen.delete(id)
  }
  private sharedStatus(id: string, viewer: string): PresenceStatus | null {
    return this.areFriends(id, viewer) && this.accounts.privacy(id).presence === 'friends' ? this.status.get(id) ?? this.truth(id) : null
  }

  // ---- who is who ----
  friendIds(id: string) { return this.store.all('SELECT CASE WHEN a=? THEN b ELSE a END id FROM friends WHERE a=? OR b=?', id, id, id).map(r => r.id as string) }
  areFriends(a: string, b: string) { return !!this.store.one('SELECT 1 FROM friends WHERE a=? AND b=?', ...pair(a, b)) }
  private near(a: string, b: string) { return this.areFriends(a, b) || this.stats.met(a, b) }
  relation(me: string, id: string): Relation {
    if (me === id) return 'self'
    if (this.store.one('SELECT 1 FROM blocks WHERE player=? AND target=?', me, id)) return 'blocked'
    if (this.areFriends(me, id)) return 'friend'
    if (this.store.one("SELECT 1 FROM friend_requests WHERE sender=? AND target=? AND state='open'", id, me)) return 'incoming'
    return this.store.one("SELECT 1 FROM friend_requests WHERE sender=? AND target=? AND state='open'", me, id) ? 'outgoing' : 'none'
  }
  card(id: string, viewer: string): PlayerCard | null {
    const r = this.store.one('SELECT p.id, p.name, p.avatar, a.username FROM players p LEFT JOIN accounts a ON a.player=p.id WHERE p.id=?', id)
    if (!r) return null
    const profile = this.store.profile(id)
    return { id, username: r.username, name: r.name, avatarId: r.avatar, level: levelOf(profile.xp).level, equipped: lookOf(profile), relation: this.relation(viewer, id) }
  }
  /** The player asked about, unless they do not exist or have blocked the one asking. Both look the same from outside. */
  private find(id: unknown, me: string): PlayerCard {
    const c = isId(id) ? this.card(id, me) : null
    if (!c || this.store.one('SELECT 1 FROM blocks WHERE player=? AND target=?', c.id, me)) throw missing()
    return c
  }
  private member(me: string) { if (!this.store.isAccount(me)) throw new HttpError(403, 'account_required', 'Make a free account first, so friends can find you again') }

  search(me: string, q: string): PlayerCard[] {
    this.member(me)
    const text: string = q.trim().toLowerCase().replace(/^@/, ''), exact: boolean = isId(text)
    if (exact) { try { return [this.find(text, me)] } catch { return [] } }
    if (!/^[a-z0-9_]{3,20}$/.test(text)) return []
    return this.store.all(`SELECT a.player FROM accounts a WHERE substr(a.username, 1, ?)=? AND a.player<>? AND COALESCE(json_extract(a.settings,'$.search'), 1) AND NOT EXISTS(SELECT 1 FROM blocks b WHERE b.player=a.player AND b.target=?)
      ORDER BY a.username<>?, length(a.username), a.username LIMIT 10`, text.length, text, me, me, text).flatMap(r => this.card(r.player, me) ?? [])
  }
  profile(me: string, id: string): PublicProfile {
    const c = this.find(id, me), { profile } = this.accounts.privacy(c.id), open = me === c.id || profile === 'everyone' || profile === 'friends' && c.relation === 'friend'
    const created = this.store.one('SELECT created FROM players WHERE id=?', c.id)!.created as number
    const s = open ? this.stats.view(c.id, 'human', 'week', Date.now()) : null, all = open ? this.stats.view(c.id, 'all', 'week', Date.now()) : null, iq = open ? this.stats.iqView(c.id) : null, p = this.store.profile(c.id)
    const summary = this.stats.rivalry(me, c.id)
    return {
      ...c, createdAt: created, status: me === c.id ? this.truth(me) : this.sharedStatus(c.id, me),
      details: s && all && iq ? {
        human: s.matches, accuracy: all.answers.answered ? all.answers.accuracy : null, averageMs: all.answers.averageMs, bestStreak: all.answers.bestStreak,
        genres: Object.entries(all.genres).filter(([, g]) => g.answered >= 10).sort((a, b) => b[1].accuracy - a[1].accuracy).slice(0, 5).map(([genre, g]) => ({ genre, accuracy: g.accuracy, answered: g.answered })),
        iq: { value: iq.value, low: iq.low, high: iq.high, provisional: iq.provisional },
        achievements: feats.filter(f => f.id in p.achievements).map(f => ({ id: f.id, name: f.name, earnedAt: p.achievements[f.id]! }))
      } : null,
      rivalry: summary && this.summarise(c.id, me, summary)
    }
  }
  opponents(me: string): RecentOpponents {
    return { opponents: this.store.all("SELECT rival, COUNT(*) n, MAX(finished) last FROM facts WHERE player=? AND rival IS NOT NULL AND result<>'void' GROUP BY rival ORDER BY last DESC LIMIT 20", me).flatMap(r => {
      const c = this.card(r.rival, me)
      return c && c.relation !== 'blocked' ? [{ ...c, matches: r.n as number, lastAt: r.last as number, lastMatchId: this.store.one('SELECT match FROM facts WHERE player=? AND rival=? AND finished=?', me, r.rival, r.last)!.match as string, status: this.sharedStatus(c.id, me) }] : []
    }) }
  }

  // ---- friends ----
  list(me: string): FriendList {
    const cards = (sql: string, ...v: string[]) => this.store.all(sql, ...v).flatMap(r => { const c = this.card(r.id, me); return c ? [{ ...c, at: r.at as number }] : [] })
    const friends = cards('SELECT CASE WHEN a=? THEN b ELSE a END id, since at FROM friends WHERE a=? OR b=?', me, me, me).map(({ at, ...c }): Friend => {
      const status = this.sharedStatus(c.id, me)
      return { ...c, since: at, status: status ?? 'offline', seenAt: status === 'offline' ? this.seen.get(c.id) ?? null : null }
    }), order = { in_match: 1, online: 0, offline: 2 }
    return {
      friends: friends.sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name)),
      incoming: cards("SELECT sender id, at FROM friend_requests WHERE target=? AND state='open' ORDER BY at DESC", me), outgoing: cards("SELECT target id, at FROM friend_requests WHERE sender=? AND state='open' ORDER BY at DESC", me),
      blocked: cards('SELECT target id, at FROM blocks WHERE player=? ORDER BY at DESC', me).map(({ at: _, ...c }) => c)
    }
  }
  private count(sql: string, ...v: string[]) { return this.store.one(sql, ...v)!.n as number }
  private full(id: string) { return this.count('SELECT COUNT(*) n FROM friends WHERE a=? OR b=?', id, id) >= socialLimits.friends }
  /** Asking twice changes nothing. Asking someone who already asked you makes you friends. */
  request(me: string, id: unknown): FriendList {
    this.member(me)
    const c = this.find(id, me)
    if (c.relation === 'self') throw new HttpError(400, 'that_is_you', 'That is you')
    if (c.relation === 'friend' || c.relation === 'outgoing') return this.list(me)
    if (c.relation === 'blocked') throw new HttpError(409, 'blocked', 'Unblock this player first')
    if (!c.username) throw new HttpError(409, 'not_an_account', 'That player is a guest. They need an account before you can be friends')
    if (c.relation === 'incoming') return this.accept(me, c.id)
    const { requests } = this.accounts.privacy(c.id), old = this.store.one('SELECT at FROM friend_requests WHERE sender=? AND target=?', me, c.id)
    if (requests === 'nobody' || requests === 'played' && !this.stats.met(me, c.id)) throw new HttpError(403, 'requests_closed', 'This player is not taking friend requests')
    if (old && Date.now() - old.at < socialLimits.declinedMs) throw new HttpError(429, 'asked_recently', 'You asked this player recently. Try again in a few days')
    this.limit(`friend:${me}`, 20, 3_600_000)
    if (this.count("SELECT COUNT(*) n FROM friend_requests WHERE sender=? AND state='open'", me) >= socialLimits.openRequests) throw new HttpError(409, 'too_many', 'Too many open requests. Cancel some first')
    if (this.full(me)) throw new HttpError(409, 'too_many', 'Your friends list is full')
    this.store.run("INSERT INTO friend_requests(sender, target, state, at) VALUES(?,?,'open',?) ON CONFLICT DO UPDATE SET state='open', at=excluded.at", me, c.id, Date.now())
    this.tell(c.id, { type: 'friends_changed', reason: 'request' })
    return this.list(me)
  }
  accept(me: string, id: unknown): FriendList {
    const c = this.find(id, me)
    if (c.relation === 'friend') return this.list(me)
    if (c.relation !== 'incoming') throw new HttpError(404, 'no_request', 'That request is no longer there')
    if (this.full(me) || this.full(c.id)) throw new HttpError(409, 'too_many', 'One of your friends lists is full')
    this.store.transaction(() => {
      this.store.run('DELETE FROM friend_requests WHERE sender=? AND target=? OR sender=? AND target=?', c.id, me, me, c.id)
      this.store.run('INSERT OR IGNORE INTO friends(a, b, since) VALUES(?,?,?)', ...pair(me, c.id), Date.now())
    })
    for (const x of [me, c.id]) this.tell(x, { type: 'friends_changed', reason: 'accepted' })
    return this.list(me)
  }
  /** Declines their request or takes back yours. The other side is not told. */
  dismiss(me: string, id: unknown): FriendList {
    if (isId(id)) {
      this.store.run("UPDATE friend_requests SET state='declined', at=? WHERE sender=? AND target=? AND state='open'", Date.now(), id, me)
      if (this.store.run("DELETE FROM friend_requests WHERE sender=? AND target=? AND state='open'", me, id).changes) this.tell(id, { type: 'friends_changed', reason: 'removed' })
    }
    return this.list(me)
  }
  unfriend(me: string, id: unknown): FriendList {
    if (isId(id) && this.store.run('DELETE FROM friends WHERE a=? AND b=?', ...pair(me, id)).changes) this.tell(id, { type: 'friends_changed', reason: 'removed' })
    return this.list(me)
  }
  block(me: string, id: unknown): FriendList {
    if (!isId(id) || id === me || !this.card(id, me)) throw missing()
    if (this.count('SELECT COUNT(*) n FROM blocks WHERE player=?', me) >= socialLimits.blocks) throw new HttpError(409, 'too_many', 'Your blocked list is full')
    const were = this.areFriends(me, id)
    this.store.transaction(() => {
      this.store.run('INSERT OR IGNORE INTO blocks(player, target, at) VALUES(?,?,?)', me, id, Date.now())
      this.store.run('DELETE FROM friends WHERE a=? AND b=?', ...pair(me, id))
      this.store.run('DELETE FROM friend_requests WHERE sender=? AND target=? OR sender=? AND target=?', me, id, id, me)
    })
    for (const i of this.pending()) if (i.from === me && i.to === id || i.from === id && i.to === me) { this.invites.delete(i.id); this.closeInvite(i, 'unavailable') }
    if (were) this.tell(id, { type: 'friends_changed', reason: 'removed' })
    return this.list(me)
  }
  unblock(me: string, id: unknown): FriendList { if (isId(id)) this.store.run('DELETE FROM blocks WHERE player=? AND target=?', me, id); return this.list(me) }
  /** Everyone who should reload their lists after a player leaves for good. */
  left(friends: string[]) { for (const f of friends) this.tell(f, { type: 'friends_changed', reason: 'removed' }) }

  // ---- rivalries ----
  private summarise(rival: string, me: string, r: NonNullable<ReturnType<Stats['rivalry']>>): RivalrySummary {
    const c = this.card(rival, me)
    return { rival: c ?? { id: rival, username: null, name: r.name, gone: true }, encounters: r.encounters, wins: r.wins, losses: r.losses, draws: r.draws, score: r.score, streak: r.streak, lastAt: r.lastAt, lastMatchId: r.lastMatchId }
  }
  rivalries(me: string, limit: number, cursor: string | null): RivalryPage | null {
    const page = this.stats.rivals(me, { limit, cursor })
    return page && { rivalries: page.rows.flatMap(({ rival }) => { const r = this.stats.rivalry(me, rival); return r ? [this.summarise(rival, me, r)] : [] }), next: page.next }
  }
  rivalry(me: string, rival: string): Rivalry | null {
    const r = this.stats.rivalry(me, rival)
    if (!r) return null
    return { ...this.summarise(rival, me, r), biggestWin: r.biggestWin, closest: r.closest, longestStreak: r.longestStreak, genres: r.genres, recent: r.recent, canChallenge: this.whyNot(me, rival) === null }
  }

  // ---- invitations ----
  private pending() { return [...this.invites.values()].filter(i => !i.code) }
  private show(i: Held, viewer: string): Invite { const { code: _, ...rest } = i; return { ...rest, from: this.card(i.from, viewer)!, to: this.card(i.to, viewer)! } }
  private closeInvite(i: Held, reason: Extract<SocialEvent, { type: 'invite_closed' }>['reason']) { for (const x of [i.from, i.to]) this.tell(x, { type: 'invite_closed', inviteId: i.id, reason }) }
  /** Null when this player can be invited now. */
  private whyNot(me: string, id: string): HttpError | null {
    if (!isId(id)) return missing()
    try { this.find(id, me) } catch (e) { return e as HttpError }
    if (me === id) return new HttpError(400, 'that_is_you', 'That is you')
    if (this.relation(me, id) === 'blocked') return new HttpError(409, 'blocked', 'Unblock this player first')
    const { invites } = this.accounts.privacy(id)
    if (invites === 'nobody' || !(invites === 'friends' ? this.areFriends(me, id) : this.near(me, id))) return new HttpError(403, 'invites_closed', 'This player is not taking invitations from you')
    const real = this.truth(id)
    // An invitation travels over the event stream, so there must be one.
    return real === 'in_match' ? new HttpError(409, 'player_busy', 'That player is in a match') : !this.streams.has(id) ? new HttpError(409, 'player_offline', 'That player is offline') : null
  }
  invitesOf(me: string): Invites { const all = this.pending(); return { incoming: all.filter(i => i.to === me).map(i => this.show(i, me)), outgoing: all.filter(i => i.from === me).map(i => this.show(i, me)) } }
  invite(me: string, id: unknown, asked: Rules, source: Invite['source']): Invite {
    const why = this.whyNot(me, String(id)), to = String(id), rules = { ...asked, capacity: 2 }
    if (this.hub.inMatch(me)) throw new HttpError(409, 'in_match', 'Finish your current match first')
    if (why) throw why
    checkRules(rules, this.hub.content.current)
    const twin = this.pending().find(i => i.from === me && i.to === to && JSON.stringify(i.rules) === JSON.stringify(rules))
    if (twin) return this.show(twin, me) // a second tap
    this.limit(`invite:${me}`, 10); this.limit(`invite:${me}:${to}`, 4)
    this.hub.playable([me, to], rules)
    // One open invitation at a time, so accepting two can never pull a player into two matches.
    for (const i of this.pending()) if (i.from === me) { this.invites.delete(i.id); this.closeInvite(i, 'cancelled') }
    const now = Date.now(), i: Held = { id: randomUUID(), from: me, to, rules, source, createdAt: now, expiresAt: now + socialLimits.inviteMs, code: null }
    this.invites.set(i.id, i)
    this.tell(to, { type: 'invite', invite: this.show(i, to) })
    return this.show(i, me)
  }
  private held(id: string, me: string, side: 'from' | 'to') {
    const i = this.invites.get(id)
    if (!i || i[side] !== me || Date.now() >= i.expiresAt) throw new HttpError(404, 'invite_gone', 'That invitation has ended')
    return i
  }
  /** Seats both players, once. A repeated tap gets the same room. */
  acceptInvite(me: string, id: string): { status: 'matched'; code: string } {
    const i = this.held(id, me, 'to')
    if (i.code) return { status: 'matched', code: i.code }
    const end = (e: HttpError) => { this.invites.delete(i.id); this.closeInvite(i, 'unavailable'); return e }
    if (this.hub.inMatch(me)) throw new HttpError(409, 'in_match', 'Finish your current match first')
    if (this.hub.inMatch(i.from)) throw end(new HttpError(409, 'player_busy', 'That player has started another match'))
    if (this.truth(i.from) === 'offline') throw end(new HttpError(409, 'player_offline', 'That player has gone offline'))
    const guests = [i.from, me].map(p => { const c = this.card(p, me)!; return { id: p, name: c.name, avatarId: c.avatarId } })
    try { i.code = this.hub.seat(guests, i.rules) } catch (e) { this.invites.delete(i.id); this.closeInvite(i, 'unavailable'); throw e }
    for (const x of [i.from, me]) this.tell(x, { type: 'matched', inviteId: i.id, code: i.code })
    for (const o of this.pending()) if ([o.from, o.to].some(x => x === me || x === i.from)) { this.invites.delete(o.id); this.closeInvite(o, 'unavailable') }
    return { status: 'matched', code: i.code }
  }
  endInvite(me: string, id: string, how: 'declined' | 'cancelled') {
    const i = this.held(id, me, how === 'declined' ? 'to' : 'from')
    if (i.code) throw new HttpError(409, 'invite_accepted', 'That invitation was already accepted')
    this.invites.delete(id); this.closeInvite(i, how)
  }
  /** Ends every trace of a player who signs out everywhere or leaves for good. */
  dropInvites(player: string) { for (const i of this.pending()) if (i.from === player || i.to === player) { this.invites.delete(i.id); this.closeInvite(i, 'unavailable') } }
}
