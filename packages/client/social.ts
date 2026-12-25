// Typed calls for accounts, statistics, friends and invitations. Every call rejects with AniqError, whose `code` is listed in docs/SOCIAL-FRONTEND-HANDOFF.md.
import type { AniqClient } from './index.ts'
import type { Account, AccountCreated, AccountSignedIn, AccountState, AnimeIq, FriendList, Invite, Invites, MatchBreakdown, MatchPage, Mode, PlayerSearch, PlayerStats, Privacy, PublicProfile, RankedStatus, RecentOpponents, Rivalry, RivalryPage, Rules, Sessions, SocialEvent, Versus } from '../contracts/index.ts'

type Done = { status: 'ok' }
const query = (o: Record<string, string | number | null | undefined>) => { const q = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)])).toString(); return q && `?${q}` }
export const createSocialClient = ({ get, post }: Pick<AniqClient, 'get' | 'post'>) => {
  const at = '/api/v1', id = encodeURIComponent
  return {
    account: {
      state: () => get<AccountState>(`${at}/account`),
      register: (o: { username: string; password: string; name?: string }) => post<AccountCreated>(`${at}/account/register`, o),
      login: (o: { username: string; password: string; mergeGuest?: boolean }) => post<AccountSignedIn>(`${at}/account/login`, o),
      recover: (o: { username: string; code: string; password: string }) => post<AccountCreated>(`${at}/account/recover`, o),
      edit: (o: { username?: string; name?: string; privacy?: Partial<Privacy> }) => post<Account>(`${at}/account`, o, 'PUT'),
      password: (o: { current: string; password: string }) => post<Done>(`${at}/account/password`, o),
      recoveryCode: (password: string) => post<AccountCreated>(`${at}/account/recovery-code`, { password }),
      sessions: () => get<Sessions>(`${at}/account/sessions`),
      endSession: (session: string) => post<Done>(`${at}/account/sessions/${id(session)}`, {}, 'DELETE'),
      logout: () => post<Done>(`${at}/account/logout`, {}), logoutOthers: () => post<Done>(`${at}/account/logout-others`, {}),
      remove: (password: string) => post<Done & { pending: boolean }>(`${at}/account`, { password }, 'DELETE')
    },
    stats: (o: { vs?: Versus | 'all'; trend?: 'day' | 'week' } = {}) => get<PlayerStats>(`${at}/me/stats${query(o)}`),
    matches: (o: { limit?: number; cursor?: string | null; vs?: Versus; mode?: Mode; rival?: string } = {}) => get<MatchPage>(`${at}/me/matches${query(o)}`),
    breakdown: (match: string) => get<MatchBreakdown>(`${at}/matches/${id(match)}/breakdown`),
    iq: () => get<AnimeIq>(`${at}/me/iq`),
    rivalries: (o: { limit?: number; cursor?: string | null } = {}) => get<RivalryPage>(`${at}/me/rivalries${query(o)}`), rivalry: (player: string) => get<Rivalry>(`${at}/me/rivalries/${id(player)}`),
    opponents: () => get<RecentOpponents>(`${at}/me/opponents`), player: (player: string) => get<PublicProfile>(`${at}/players/${id(player)}`), search: (q: string) => get<PlayerSearch>(`${at}/players/search${query({ q })}`),
    friends: () => get<FriendList>(`${at}/friends`), request: (playerId: string) => post<FriendList>(`${at}/friends/requests`, { playerId }), accept: (player: string) => post<FriendList>(`${at}/friends/requests/${id(player)}/accept`, {}),
    /** Declines their request or cancels yours. */
    dismiss: (player: string) => post<FriendList>(`${at}/friends/requests/${id(player)}`, {}, 'DELETE'), unfriend: (player: string) => post<FriendList>(`${at}/friends/${id(player)}`, {}, 'DELETE'),
    block: (player: string) => post<FriendList>(`${at}/blocks/${id(player)}`, {}, 'PUT'), unblock: (player: string) => post<FriendList>(`${at}/blocks/${id(player)}`, {}, 'DELETE'),
    invites: () => get<Invites>(`${at}/invites`), invite: (playerId: string, rules: Rules, source: Invite['source'] = 'friend') => post<Invite>(`${at}/invites`, { playerId, rules, source }),
    acceptInvite: (invite: string) => post<{ status: 'matched'; code: string }>(`${at}/invites/${id(invite)}/accept`, {}), declineInvite: (invite: string) => post<Done>(`${at}/invites/${id(invite)}/decline`, {}), cancelInvite: (invite: string) => post<Done>(`${at}/invites/${id(invite)}/cancel`, {}),
    ranked: () => get<RankedStatus>(`${at}/ranked`),
    /** Live events. The browser reconnects by itself; after each `hello`, reload whatever is on screen, because events in between are lost. */
    listen(on: (e: SocialEvent) => void): () => void {
      const source = new EventSource(`${at}/social/events`)
      source.onmessage = e => { const event = JSON.parse(e.data) as SocialEvent; if (event.type === 'signed_out') source.close(); on(event) }
      return () => source.close()
    }
  }
}
export type SocialClient = ReturnType<typeof createSocialClient>
