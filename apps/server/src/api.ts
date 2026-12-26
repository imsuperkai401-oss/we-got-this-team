// Routes for accounts, statistics, friends, rivalries, invitations and Anime IQ. docs/SOCIAL-FRONTEND-HANDOFF.md lists them with examples.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isRules } from '../../../packages/contracts/index.ts'
import type { AccountCreated, AccountSignedIn, AccountState, Invite, Sessions, Versus } from '../../../packages/contracts/index.ts'
import { levelOf } from '../../../packages/rules/progression.ts'
import { checkPassword, cleanUsername, hashPassword, hashRecovery, isPrivacy, newRecoveryCode, passwordProblem, sameHash } from './accounts.ts'
import type { Accounts } from './accounts.ts'
import { sameSecret } from './gate.ts'
import { HttpError, cleanName, deviceOf, readJson } from './http.ts'
import type { Limiter } from './http.ts'
import type { Hub } from './hub.ts'
import { StorageError } from './mirror.ts'
import type { Mirror } from './mirror.ts'
import { rankedStatus } from './ranked.ts'
import type { Guest } from './room.ts'
import type { Social } from './social.ts'
import type { Stats } from './stats.ts'
import type { Store } from './store.ts'

type Context = {
  store: Store; hub: Hub; accounts: Accounts; stats: Stats; social: Social; mirror: Mirror | null; limit: Limiter
  /** Whether accounts may be made without a permanent database, because this disk is one. */
  localAccounts: boolean
  sitePassword: string | null
  address(req: IncomingMessage): string
  tokenOf(req: IncomingMessage): string | undefined
  guestOf(req: IncomingMessage): Guest | null
  need(req: IncomingMessage): Guest
  reply(res: ServerResponse, body: unknown, headers?: Record<string, string>, status?: number): void
  cookie(token: string): Record<string, string>
}
const quarter = 900_000
const lostStorage = () => new HttpError(503, 'storage_unreachable', 'Accounts are not reachable right now. Try again in a minute')
const wrongLogin = () => new HttpError(403, 'wrong_login', 'That username or password is not right')

export const createApi = (x: Context) => {
  const { store, hub, accounts, stats, social, mirror, limit, reply } = x
  const available = (): AccountState['reason'] => mirror ? mirror.ready ? null : 'storage_unreachable' : x.localAccounts ? null : 'no_permanent_storage'
  const open = () => {
    const why = available()
    if (why) throw new HttpError(503, why, why === 'no_permanent_storage' ? 'Accounts are not switched on for this server yet. You can keep playing as a guest' : lostStorage().message)
  }
  /** Makes a change that must be permanent before anyone hears about it. */
  const commit = async <T>(change: () => T, undo?: (r: T) => void): Promise<T> => {
    if (!mirror) return change()
    try { return await mirror.critical(change, undo) } catch (e) {
      if (!(e instanceof StorageError)) throw e
      if (e.code === '23505') throw new HttpError(409, 'username_taken', 'That username is taken')
      console.error('A permanent change failed', e.message); throw lostStorage()
    }
  }
  /** During a deploy two servers overlap, and an account may have been made or its password changed on the other one a moment ago. */
  const latest = async () => { try { await mirror?.latest() } catch (e) { console.error('Could not read the latest accounts', e instanceof Error ? e.message : ''); throw lostStorage() } }
  const newUsername = (v: unknown) => { const u = cleanUsername(v); if (!u) throw new HttpError(400, 'bad_username', 'Usernames need 3 to 20 letters, numbers or single underscores'); return u }
  const newPassword = async (v: unknown, username: string) => {
    const wrong = passwordProblem(v, username) ?? (x.sitePassword && sameSecret(String(v), x.sitePassword) ? 'Do not reuse the game password. Everyone here knows it' : null)
    if (wrong) throw new HttpError(400, 'bad_password', wrong)
    return hashPassword(v as string)
  }
  const member = (req: IncomingMessage) => {
    const me = x.need(req), row = accounts.row(me.id)
    if (!row) throw new HttpError(403, 'account_required', 'Sign in to an account first')
    return { me, row, key: store.keyOf(x.tokenOf(req)!) }
  }
  /** Asks for the password again before anything that could lock the owner out. */
  const confirm = async (player: string, given: unknown) => {
    limit(`confirm:${player}`, 10, quarter)
    if (!await checkPassword(String(given ?? ''), accounts.row(player)!.password)) throw new HttpError(403, 'wrong_password', 'That password is not right')
  }
  const endOthers = (player: string, keep = '') => { accounts.endSessions(player, keep); hub.signedOut(player, k => k !== keep); social.signedOut(player, k => k !== keep) }
  const endThis = (req: IncomingMessage) => {
    const token = x.tokenOf(req), who = x.guestOf(req)
    if (!token || !who) return
    const key = store.keyOf(token)
    accounts.endSession(who.id, key); hub.signedOut(who.id, k => k === key); social.signedOut(who.id, k => k === key)
  }
  const page = (url: URL, most: number) => {
    const limit = Number(url.searchParams.get('limit') ?? 20)
    if (!Number.isInteger(limit) || limit < 1 || limit > most) throw new HttpError(400, 'bad_page', `Ask for 1 to ${most} at a time`)
    return { limit, cursor: url.searchParams.get('cursor') }
  }
  const badCursor = () => new HttpError(400, 'bad_page', 'That page marker is not valid')

  /** Answers a request, or returns false when the path belongs to someone else. */
  const handle = async (req: IncomingMessage, res: ServerResponse, method: string, path: string, url: URL): Promise<boolean> => {
    const on = `${method} ${path}`, send = (body: unknown, headers?: Record<string, string>) => { reply(res, body, headers); return true }

    if (path === '/api/v1/account' || path.startsWith('/api/v1/account/')) {
      if (on === 'GET /api/v1/account') {
        const me = x.guestOf(req), account = me && accounts.view(me.id), p = me && !account ? store.profile(me.id) : null, reason = available()
        return send({ available: !reason, reason, account, guest: p ? { matches: p.played, xp: p.xp, level: levelOf(p.xp).level } : null } satisfies AccountState)
      }
      if (on === 'POST /api/v1/account/logout') { endThis(req); return send({ status: 'ok' }, { 'set-cookie': `${x.cookie('')['set-cookie']!.replace(/Max-Age=\d+/, 'Max-Age=0')}` }) }
      open()
      if (on === 'POST /api/v1/account/register') {
        limit(`register:${x.address(req)}`, 10, quarter)
        const body = await readJson(req), username = newUsername(body?.username), known = x.guestOf(req), had = known && accounts.row(known.id), name = body?.name === undefined ? null : cleanName(body.name)
        const recoveryCode = newRecoveryCode(), recovery = hashRecovery(recoveryCode)
        if (had) {
          // The first answer may have been lost on the way. The same details again give a fresh code instead of an error.
          if (had.username !== username || !await checkPassword(String(body?.password ?? ''), had.password)) throw new HttpError(409, 'already_signed_in', 'You already have an account')
          await commit(() => accounts.set(known.id, { recovery }), () => accounts.set(known.id, { recovery: had.recovery }))
          return send({ account: accounts.view(known.id)!, recoveryCode } satisfies AccountCreated)
        }
        const taken = () => { if (accounts.named(username)) throw new HttpError(409, 'username_taken', 'That username is taken') }
        taken()
        const password = await newPassword(body?.password, username)
        const made = await commit(() => store.transaction(() => {
          taken()
          const fresh = known ? null : store.createGuest(name ?? username, 'lg-0-0-0-0', deviceOf(req)), id = known?.id ?? fresh!.guest.id
          if (accounts.row(id)) throw new HttpError(409, 'already_signed_in', 'You already have an account')
          if (known && name) store.rename(id, name, known.avatarId)
          accounts.create(id, username, password, recovery)
          return { id, token: fresh?.token }
        }), ({ id }) => accounts.uncreate(id))
        const account = accounts.view(made.id)!
        hub.guestChanged({ id: made.id, name: account.name, avatarId: account.avatarId })
        return send({ account, recoveryCode } satisfies AccountCreated, made.token ? x.cookie(made.token) : {})
      }
      if (on === 'POST /api/v1/account/login') {
        limit(`login:${x.address(req)}`, 20, quarter)
        const body = await readJson(req), username = cleanUsername(body?.username) ?? ''
        // Counted per name as well, so many addresses cannot share the guessing of one password.
        limit(`login:@${username}`, 10, quarter)
        await latest()
        const row = accounts.named(username)
        if (typeof body?.password !== 'string' || body.password.length > 200 || !await checkPassword(body.password, row?.password ?? null) || !row) throw wrongLogin()
        const guest = x.guestOf(req), merging = body?.mergeGuest === true && guest && guest.id !== row.player && !store.isAccount(guest.id)
        let merged: AccountSignedIn['merged'] = null
        if (merging) {
          if (hub.inMatch(guest.id) || hub.inMatch(row.player)) throw new HttpError(409, 'in_match', 'Finish your current match first')
          hub.remove(guest.id); social.dropInvites(guest.id)
          if (mirror) await mirror.flush().catch(() => { throw lostStorage() })
          merged = await commit(() => accounts.merge(guest.id, row.player))
          for (const id of [guest.id, row.player]) stats.forget(id)
        } else endThis(req)
        const token = await commit(() => store.session(row.player, deviceOf(req)))
        return send({ account: accounts.view(row.player)!, merged } satisfies AccountSignedIn, x.cookie(token))
      }
      if (on === 'POST /api/v1/account/recover') {
        limit(`recover:${x.address(req)}`, 10, quarter)
        const body = await readJson(req), username = cleanUsername(body?.username) ?? ''
        limit(`recover:@${username}`, 6, quarter)
        await latest()
        const row = accounts.named(username), given = hashRecovery(body?.code)
        if (!sameHash(given, row?.recovery ?? hashRecovery('nobody')) || !row) throw new HttpError(403, 'wrong_recovery', 'That username or recovery code is not right')
        const password = await newPassword(body?.password, username), recoveryCode = newRecoveryCode()
        const token = await commit(() => store.transaction(() => {
          // Checked again, because a code works once even if two requests carry it.
          if (!sameHash(given, accounts.row(row.player)?.recovery ?? '')) throw new HttpError(403, 'wrong_recovery', 'That username or recovery code is not right')
          accounts.set(row.player, { password, recovery: hashRecovery(recoveryCode) })
          endOthers(row.player)
          return store.session(row.player, deviceOf(req))
        }), () => { accounts.set(row.player, { password: row.password, recovery: row.recovery }); accounts.endSessions(row.player) }) // a failed reset leaves the code usable
        return send({ account: accounts.view(row.player)!, recoveryCode } satisfies AccountCreated, x.cookie(token))
      }

      const { me, row, key } = member(req)
      if (on === 'PUT /api/v1/account') {
        const body = await readJson(req), username = body?.username === undefined ? undefined : newUsername(body.username), name = body?.name === undefined ? undefined : cleanName(body.name)
        if (body?.privacy !== undefined && !isPrivacy(body.privacy)) throw new HttpError(400, 'bad_privacy', 'Unknown privacy choice')
        if (username && username !== row.username) {
          limit(`username:${me.id}`, 3, 86_400_000)
          await commit(() => {
            if (accounts.named(username)) throw new HttpError(409, 'username_taken', 'That username is taken')
            accounts.set(me.id, { username })
          }, () => accounts.set(me.id, { username: row.username }))
        }
        if (name) { store.rename(me.id, name, me.avatarId); hub.guestChanged({ id: me.id, name, avatarId: me.avatarId }) }
        if (body?.privacy) accounts.set(me.id, { privacy: body.privacy })
        return send(accounts.view(me.id))
      }
      if (on === 'POST /api/v1/account/password') {
        const body = await readJson(req)
        await confirm(me.id, body?.current)
        const password = await newPassword(body?.password, row.username)
        await commit(() => { accounts.set(me.id, { password }); endOthers(me.id, key) }, () => accounts.set(me.id, { password: row.password }))
        return send({ status: 'ok' })
      }
      if (on === 'POST /api/v1/account/recovery-code') {
        await confirm(me.id, (await readJson(req))?.password)
        const recoveryCode = newRecoveryCode()
        await commit(() => accounts.set(me.id, { recovery: hashRecovery(recoveryCode) }), () => accounts.set(me.id, { recovery: row.recovery }))
        return send({ account: accounts.view(me.id)!, recoveryCode } satisfies AccountCreated)
      }
      if (on === 'GET /api/v1/account/sessions') return send({ sessions: accounts.sessions(me.id).map(s => ({ id: s.token.slice(0, 16), device: s.device || 'Earlier device', createdAt: s.created, seenAt: s.seen || s.created, current: s.token === key })) } satisfies Sessions)
      if (on === 'POST /api/v1/account/logout-others') { await commit(() => endOthers(me.id, key)); return send({ status: 'ok' }) }
      const device = /^\/api\/v1\/account\/sessions\/([0-9a-f]{16})$/.exec(path)
      if (device && method === 'DELETE') {
        const s = accounts.sessions(me.id).find(s => s.token.startsWith(device[1]!))
        if (!s) throw new HttpError(404, 'not_found', 'That device is already signed out')
        await commit(() => { accounts.endSession(me.id, s.token); hub.signedOut(me.id, k => k === s.token); social.signedOut(me.id, k => k === s.token) })
        return send({ status: 'ok' })
      }
      if (on === 'DELETE /api/v1/account') {
        await confirm(me.id, (await readJson(req))?.password)
        const friends = social.friendIds(me.id)
        if (mirror) try {
          await mirror.flush()
          await mirror.fetch('matches', accounts.matchesOf(me.id).filter(m => store.one('SELECT 1 FROM match_players WHERE match=? AND player<>?', m, me.id)).map(m => [m]))
        } catch { throw lostStorage() } // nothing has been touched yet
        hub.remove(me.id); social.dropInvites(me.id); social.signedOut(me.id, () => true)
        accounts.erase(me.id); stats.forget(me.id); social.left(friends)
        // Already gone here and queued for the permanent copy; `pending` only means it has not confirmed yet.
        const pending = mirror ? await mirror.flush().then(() => false, () => true) : false
        return send({ status: 'ok', pending }, { 'set-cookie': x.cookie('')['set-cookie']!.replace(/Max-Age=\d+/, 'Max-Age=0') })
      }
      throw new HttpError(404, 'not_found', 'Not found')
    }

    if (on === 'GET /api/v1/ranked') return send(rankedStatus())
    if (!/^\/api\/v1\/(?:me\/(?:stats|matches|iq|rivalries|opponents)|friends|players|blocks|invites|social|matches\/[0-9a-f-]{36}\/breakdown)(?:\/|$)/.test(path)) return false
    const me = x.need(req)

    // ---- statistics ----
    if (on === 'GET /api/v1/me/stats') {
      const vs = url.searchParams.get('vs') ?? 'human', step = url.searchParams.get('trend') ?? 'week'
      if (!['human', 'bot', 'all'].includes(vs) || !['day', 'week'].includes(step)) throw new HttpError(400, 'bad_filter', 'Unknown filter')
      return send(stats.view(me.id, vs as Versus | 'all', step as 'day' | 'week', Date.now()))
    }
    if (on === 'GET /api/v1/me/iq') return send(stats.iqView(me.id))
    if (on === 'GET /api/v1/me/matches') {
      const list = stats.matches(me.id, { ...page(url, 100), vs: url.searchParams.get('vs'), mode: url.searchParams.get('mode'), rival: url.searchParams.get('rival') })
      if (!list) throw badCursor()
      return send(list)
    }
    const breakdown = /^\/api\/v1\/matches\/([0-9a-f-]{36})\/breakdown$/.exec(path)
    if (breakdown && method === 'GET') {
      const id = breakdown[1]!, found = stats.breakdown(me.id, id, null, store.rewards(me.id, id))
      if (!found) throw new HttpError(404, 'not_found', 'No finished match of yours has that ID')
      return send({ ...found, review: await reviewOf(id, me.id) })
    }

    // ---- rivalries ----
    if (on === 'GET /api/v1/me/rivalries') {
      const { limit, cursor } = page(url, 50), list = social.rivalries(me.id, limit, cursor)
      if (!list) throw badCursor()
      return send(list)
    }
    const rival = /^\/api\/v1\/me\/rivalries\/([\w:-]{1,60})$/.exec(path)
    if (rival && method === 'GET') {
      const r = social.rivalry(me.id, rival[1]!)
      if (!r) throw new HttpError(404, 'not_found', 'You have not finished a match against that player')
      return send(r)
    }
    if (on === 'GET /api/v1/me/opponents') return send(social.opponents(me.id))

    // ---- people ----
    if (on === 'GET /api/v1/players/search') { limit(`search:${me.id}`, 30); return send({ players: social.search(me.id, (url.searchParams.get('q') ?? '').slice(0, 60)) }) }
    const player = /^\/api\/v1\/players\/([0-9a-f-]{36})$/.exec(path)
    if (player && method === 'GET') { limit(`profile:${me.id}`, 60); return send(social.profile(me.id, player[1]!)) }
    if (on === 'GET /api/v1/friends') return send(social.list(me.id))
    if (on === 'POST /api/v1/friends/requests') return send(social.request(me.id, (await readJson(req))?.playerId))
    const asked = /^\/api\/v1\/friends\/requests\/([0-9a-f-]{36})(\/accept)?$/.exec(path)
    if (asked && method === 'POST' && asked[2]) return send(social.accept(me.id, asked[1]))
    if (asked && method === 'DELETE' && !asked[2]) return send(social.dismiss(me.id, asked[1]))
    const friend = /^\/api\/v1\/friends\/([0-9a-f-]{36})$/.exec(path)
    if (friend && method === 'DELETE') return send(social.unfriend(me.id, friend[1]))
    const block = /^\/api\/v1\/blocks\/([0-9a-f-]{36})$/.exec(path)
    if (block && method === 'PUT') { limit(`block:${me.id}`, 60); return send(social.block(me.id, block[1])) }
    if (block && method === 'DELETE') return send(social.unblock(me.id, block[1]))
    if (on === 'GET /api/v1/social/events') { limit(`events:${me.id}`, 60); social.open(me.id, store.keyOf(x.tokenOf(req)!), res); return true }

    // ---- invitations ----
    if (on === 'GET /api/v1/invites') return send(social.invitesOf(me.id))
    if (on === 'POST /api/v1/invites') {
      const body = await readJson(req), source = (body?.source ?? 'friend') as Invite['source']
      if (!isRules(body?.rules)) throw new HttpError(400, 'bad_rules', 'Invalid rules')
      if (!['friend', 'rivalry', 'rematch'].includes(source)) throw new HttpError(400, 'bad_source', 'Unknown kind of invitation')
      return send(social.invite(me.id, body.playerId, body.rules, source))
    }
    const invite = /^\/api\/v1\/invites\/([0-9a-f-]{36})\/(accept|decline|cancel)$/.exec(path)
    if (invite && method === 'POST') {
      if (invite[2] === 'accept') return send(social.acceptInvite(me.id, invite[1]!))
      social.endInvite(me.id, invite[1]!, invite[2] === 'decline' ? 'declined' : 'cancelled')
      return send({ status: 'ok' })
    }
    throw new HttpError(404, 'not_found', 'Not found')
  }

  /** A match review, fetched from the permanent copy when this server started after it was played. */
  async function reviewOf(match: string, player: string) {
    const here = store.review(match, player)
    if (here || !mirror || !store.tookPart(match, player)) return here
    await mirror.fetch('matches', [[match]]).catch(() => {})
    return store.review(match, player)
  }
  return Object.assign(handle, { review: reviewOf })
}
