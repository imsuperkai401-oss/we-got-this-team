# Social update: handoff for the frontend

Accounts, statistics, friends, rivalries, Anime IQ, weekly challenges and cosmetic details are live on the server. Nothing here is required for the current app to keep working.

- **Types:** `packages/contracts/aniq-social-v1.ts` and `aniq-progress-v1.ts`, both exported from `packages/contracts/index.ts`. The frozen `aniq-contract-v1.ts` did not change.
- **Calls:** `packages/client/social.ts`. The app has one ready: `import { social } from './live.ts'`.
- **Real responses:** `docs/social-examples.json`, recorded from a running server with `npm run examples`.
- **Other documents:** `ANIME-IQ.md` (formula and wording), `DATABASE.md` (setup and rollback).

## What exists on screen now

I added plain working screens in `apps/web/src/Social.tsx`, using existing classes and a few inline styles. They are for testing. **Please replace their look**; keep the calls.

| Component | Where | Does |
|---|---|---|
| `AccountPanel` | Profile → Account | Sign up, sign in, recover, privacy, username, password, devices, delete |
| `FriendsPage` | Profile → Friends & rivals | Search, requests, friends, invite, blocked, rivals, player profile |
| `StatsMore` | Below the Stats page | Anime IQ, people/bots split, records |
| `IncomingInvite` | Over every screen, hidden during a question | Accept or decline |

## Files you will probably change

| File | Why |
|---|---|
| `apps/web/src/Social.tsx` | Yours to redesign or split |
| `apps/web/public/lunar.css` | Styles. I did not touch it |
| `apps/web/src/main.tsx` | Navigation. I added one import, `<IncomingInvite/>`, two Profile buttons and the `Account` and `Friends` pages |
| `apps/web/src/Identity.tsx` | Rarity, requirement text and progress |
| `apps/web/src/Record.tsx` | Weekly challenges, paged history, match details |
| `apps/web/src/Emblem.tsx` | Four new badges use the default star until they have an icon |

Please leave the logic in `apps/web/src/live.ts` as it is, or tell me what you need. It keeps the event stream, takes both players to an accepted match, and keeps an account's name and look the same on every device. It offers `account`, `incoming` and `socialTick` in `useLive()`, and `social`, `setAccount`, `loadAccount`, `answerInvite` and `challenge`.

## Signing in

Everything uses the `aniq_session` cookie, which scripts cannot read. There is no token to store. The shared game password still comes first and is unrelated.

- **Guests** need nothing and lose nothing. All statistics, history, Anime IQ, rivalries and progression work for them. Search, requests and friends need an account (`account_required`).
- **Signing up** turns the current guest into an account. The player ID and all progress stay.
- **Signing in** with `mergeGuest: true` adds the current guest's record to the account, once. Without it that guest is left behind, so ask. The app shows a ticked box when the guest has played.
- **The recovery code is shown once**, after signing up, recovering, or asking for a new one. There is no email. Make the player confirm they saved it.
- After `register`, `login`, `recover`, `logout` or `remove`, call `setAccount(...)`.
- `GET /account` says whether accounts are `available`. If not, `reason` is `no_permanent_storage` (not set up yet) or `storage_unreachable` (try again soon). Hide sign-up and say why.

## Endpoints

All under `/api/v1`. "Player" means any guest or account; "account" means signed in. Changes come only from the game's own address.

| Call | Needs | Returns |
|---|---|---|
| `GET /account` | – | `AccountState` |
| `POST /account/register` `{ username, password, name? }` | – | `AccountCreated` |
| `POST /account/login` `{ username, password, mergeGuest? }` | – | `AccountSignedIn` |
| `POST /account/recover` `{ username, code, password }` | – | `AccountCreated`; signs out every other device |
| `POST /account/logout` | – | `{ status: 'ok' }` |
| `PUT /account` `{ username?, name?, privacy? }` | account | `Account` |
| `POST /account/password` `{ current, password }` | account | ok; signs out other devices |
| `POST /account/recovery-code` `{ password }` | account | `AccountCreated`; the old code stops working |
| `GET /account/sessions`, `DELETE /account/sessions/{id}`, `POST /account/logout-others` | account | `Sessions` / ok |
| `DELETE /account` `{ password }` | account | `{ status, pending }` |
| `GET /me/stats?vs=human\|bot\|all&trend=day\|week` | player | `PlayerStats` |
| `GET /me/matches?limit&cursor&vs&mode&rival` | player | `MatchPage`; pass `next` back as `cursor` |
| `GET /matches/{id}/breakdown` | took part | `MatchBreakdown` |
| `GET /me/iq` | player | `AnimeIq` |
| `GET /me/rivalries?limit&cursor`, `GET /me/rivalries/{playerId}` | player | `RivalryPage` / `Rivalry` |
| `GET /me/opponents` | player | `RecentOpponents` |
| `GET /players/search?q=` | account | `PlayerSearch`; the start of a username (3+ letters) or a full player ID |
| `GET /players/{id}` | player | `PublicProfile`; `details` is null when private |
| `GET /friends` | player | `FriendList` |
| `POST /friends/requests` `{ playerId }` | account | `FriendList` |
| `POST /friends/requests/{playerId}/accept` | account | `FriendList` |
| `DELETE /friends/requests/{playerId}` | player | `FriendList`; declines theirs or cancels yours |
| `DELETE /friends/{playerId}` | player | `FriendList` |
| `PUT` / `DELETE /blocks/{playerId}` | player | `FriendList` |
| `GET /invites` | player | `Invites` |
| `POST /invites` `{ playerId, rules, source }` | player | `Invite`; `source` is `friend`, `rivalry` or `rematch` |
| `POST /invites/{id}/accept\|decline\|cancel` | player | `{ status: 'matched', code }` / ok |
| `GET /social/events` | player | Event stream |
| `GET /ranked` | player | `RankedStatus`, always `active: false` for now |

`GET /me/progress` gained `weekly`. `GET /me/inventory` items gained `rarity`, `requirement` and `progress`. Rewards may have `weekly` and a line of kind `weekly`. `POST /guest` answers with `username` for an account, and only renames one when `edit: true` is sent; `save()` in `live.ts` does that.

Sending the same thing twice is safe everywhere: a second request, accept or invite returns the first result.

## Examples

Complete ones are in `social-examples.json`. Three to design from:

```json
{ "value": 111, "low": 94, "high": 127, "provisional": true, "counted": 14,
  "needs": [{ "text": "Answers that count", "have": 14, "goal": 60 }], "ignored": {}, "history": [], "version": 1 }
```

```json
{ "rival": { "id": "…", "username": "bobby", "name": "Bobby", "level": 3, "relation": "friend" }, "encounters": 3, "wins": 2, "losses": 1, "draws": 0,
  "score": { "mine": 1116, "theirs": 878, "combined": 1994 }, "streak": { "holder": "me", "count": 2 }, "canChallenge": true }
```

```json
{ "code": "username_taken", "message": "That username is taken" }
```

A rival who deleted their account is `{ "id": "deleted:…", "name": "Deleted player", "gone": true }`, without a portrait or level.

## Errors

Errors are `{ code, message }`. The client throws `AniqError` with both; `message` is written for players, so showing it is fine.

| Code | Status | When |
|---|---|---|
| `bad_username`, `bad_password`, `bad_name`, `bad_privacy` | 400 | `message` says what to change |
| `username_taken` | 409 | |
| `already_signed_in` | 409 | Signing up while signed in |
| `wrong_login`, `wrong_recovery`, `wrong_password` | 403 | A wrong name and a wrong password look the same on purpose |
| `guest_required` | 401 | No session. Call `enterAgain()` |
| `account_required` | 403 | Offer sign-up |
| `no_permanent_storage`, `storage_unreachable` | 503 | See Signing in |
| `player_not_found` | 404 | Also when that player has blocked you. Do not guess at the reason |
| `that_is_you`, `not_an_account`, `blocked`, `too_many` | 400, 409 | Friend requests |
| `requests_closed`, `invites_closed` | 403 | Their privacy choice |
| `asked_recently` | 429 | They declined in the last 7 days, or you just asked |
| `no_request`, `invite_gone`, `invite_accepted` | 404, 409 | Reload the list |
| `player_offline`, `player_busy`, `in_match` | 409 | Invitations |
| `pool_empty`, `difficulty_unavailable` | 409 | No pictures for those rules |
| `bad_filter`, `bad_page`, `bad_rules`, `bad_source` | 400 | A mistake in the call |
| `rate_limited` | 429 | Wait. 10 tries per username and 20 per address in 15 minutes for signing in |

## Live events

`social.listen(on)` opens the stream. `live.ts` already does this for signed-in players.

| Event | Do |
|---|---|
| `hello` | Sent on every connection. Reload what is on screen, because events in between are lost |
| `presence` `{ playerId, status }` | `online`, `in_match` or `offline`. Friends only. Going offline shows after about 8 seconds |
| `friends_changed` `{ reason }` | Reload friends. `request`, `accepted` or `removed` |
| `invite` `{ invite }` | Show it until `expiresAt` (60 seconds) |
| `invite_closed` `{ inviteId, reason }` | `declined`, `cancelled`, `expired` or `unavailable` |
| `matched` `{ code }` | Both players. `live.ts` joins and readies up |
| `signed_out` | This device was signed out elsewhere |

A match socket closed with code 4003 means the same as `signed_out`; the client does not reconnect.

An invitation needs the other player to have AniQ open and be signed in. There is no push message to a closed phone.

## Privacy defaults

| Setting | Default | Choices |
|---|---|---|
| `profile` | friends | everyone, friends, nobody |
| `presence` | friends | friends, nobody |
| `invites` | played (friends and people they have played) | played, friends, nobody |
| `requests` | everyone | everyone, played, nobody |
| `search` | true | true, false |

A blocked player cannot find, invite, join or be matched with the one who blocked them, and is not told.

There is no chat, as asked. Usernames and names are not filtered for bad words.

## Cosmetics

Every item, with what it takes. Starter items are left out. `requirement` and `progress` come ready to show from `/me/inventory`.

| ID | Name | Rarity | Requirement |
|---|---|---|---|
| `frame-comet` | Comet | rare | Reach level 5 |
| `frame-aurora` | Aurora | epic | Reach level 12 |
| `frame-eclipse` | Eclipse | epic | Reach level 20 |
| `frame-crown` | Moon Crown | legendary | Win 50 matches |
| `banner-tide` | Silver Tide | uncommon | Reach level 3 |
| `banner-starfall` | Starfall | rare | Reach level 8 |
| `banner-nebula` | Nebula | epic | Reach level 15 |
| `banner-gallery` | Gallery | rare | Name 50 characters |
| `banner-summit` | Summit | rare | Clear a tower section |
| `banner-full-moon` | Full Moon | epic | Play 7 days in a row |
| `title-rising` | Rising Star | uncommon | Reach level 2 |
| `title-veteran` | Veteran | rare | Reach level 10 |
| `title-legend` | Living Legend | legendary | Reach level 25 |
| `title-lightning` | Lightning | uncommon | Answer correctly within 2 seconds |
| `title-unstoppable` | Unstoppable | rare | Get 10 right in a row |
| `title-flawless` | Flawless | epic | Answer every picture in a match of 8 or more |
| `title-archivist` | Archivist | epic | Solve pictures from 100 shows |
| `title-machine-breaker` | Machine Breaker | uncommon | Beat the Hard bot |
| `title-every-frame` | Every Frame Counts | legendary | Get 1,000 answers right |
| `title-old-rival` | Old Rival | epic | Beat real people 25 times |
| `title-steady-hand` | Steady Hand | epic | Complete 10 weekly challenges |
| `title-connoisseur` | Connoisseur | rare | Answer enough for a settled Anime IQ |
| `badge-first-win` | First Light | common | Win a match |
| `badge-wins-10` | Contender | uncommon | Win 10 matches |
| `badge-wins-50` | Undisputed | legendary | Win 50 matches |
| `badge-rival-5` | Face to Face | uncommon | Beat a real person 5 times |
| `badge-hard-bot` | Machine Breaker | uncommon | Beat the Hard bot |
| `badge-correct-50` | Sharp Eye | common | Get 50 answers right |
| `badge-correct-250` | Frame Reader | rare | Get 250 answers right |
| `badge-correct-1000` | Every Frame Counts | legendary | Get 1,000 answers right |
| `badge-unaided-100` | No Hints Needed | rare | Solve 100 pictures before the first hint |
| `badge-hard-25` | Deep Cuts | rare | Solve 25 hard pictures |
| `badge-fast-2s` | Lightning | uncommon | Answer correctly within 2 seconds |
| `badge-run-10` | On Fire | rare | Get 10 right in a row |
| `badge-flawless` | Flawless | epic | Answer every picture in a match of 8 or more |
| `badge-comeback` | Turnabout | rare | Win against a person after trailing by 200 points |
| `badge-characters-50` | Familiar Faces | rare | Name 50 characters |
| `badge-shows-25` | Collector | uncommon | Solve pictures from 25 shows |
| `badge-shows-100` | Archivist | epic | Solve pictures from 100 shows |
| `badge-genres-6` | Wide Taste | rare | Get 10 right in each of 6 genres |
| `badge-modes-8` | Explorer | rare | Finish a match in 8 modes |
| `badge-daily-7` | Regular | uncommon | Play 7 Daily Duels |
| `badge-days-3` | Three Nights | common | Play 3 days in a row |
| `badge-days-7` | Full Moon | epic | Play 7 days in a row |
| `badge-tower-1` | Summit | rare | Clear a tower section |
| `badge-rival-25` | Old Rivals | epic | Beat real people 25 times |
| `badge-met-5` | Good Company | uncommon | Finish matches against 5 different people |
| `badge-weekly-10` | Steady Hand | epic | Complete 10 weekly challenges |
| `badge-calibrated` | Connoisseur | rare | Answer enough for a settled Anime IQ |

New in this update: `title-old-rival`, `title-steady-hand`, `title-connoisseur`, `badge-rival-25`, `badge-met-5`, `badge-weekly-10`, `badge-calibrated`.

**No new frames or banners**, because each needs artwork from you. If you want some, these would fit; send the art and I will add them: `frame-rival` (beat real people 25 times), `banner-connoisseur` (settled Anime IQ), `banner-steady` (10 weekly challenges).

Rarity is `common`, `uncommon`, `rare`, `epic` or `legendary`, and follows how hard an item is to earn. Nothing is sold, random or time-limited, and nothing changes a match.

## Weekly challenges

Three are drawn for everyone each Monday (UTC), out of these. They count against bots too.

| ID | Name | Goal | XP |
|---|---|---|---|
| `week-correct-50` | Get 50 answers right | 50 | 100 |
| `week-hard-12` | Solve 12 hard pictures | 12 | 100 |
| `week-unaided-25` | Solve 25 pictures before a hint | 25 | 100 |
| `week-characters-15` | Name 15 characters | 15 | 100 |
| `week-wins-5` | Win 5 matches | 5 | 100 |
| `week-matches-10` | Finish 10 matches | 10 | 100 |
| `week-run-6` | Get 6 right in a row in one match | 6 | 100 |
| `week-score-1000` | Score 1,000 in one match | 1000 | 100 |

## Ranked, prepared only

`Season`, `Rating`, `RankTier`, `RankChange`, `Leaderboard` and `RankedService` are types without a working service. The tables exist and stay empty. `apps/server/src/ranked.ts` holds the plan (Glicko-2, 10 placement matches). Please do not show ranks yet.

## Database setup

One setting, `DATABASE_URL`, made by the owner. Steps are in `DATABASE.md`. Until then accounts and friends are off on the live site, while statistics, history, rivalries, Anime IQ and weekly challenges work for guests. For local work accounts are on without any setup: `npm run start:fixtures`.
