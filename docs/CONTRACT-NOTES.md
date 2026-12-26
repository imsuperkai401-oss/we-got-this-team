# Contract notes

`packages/contracts/aniq-contract-v1.ts` is byte-identical to the V5 brief; a test checks its hash. **No wire field was changed.** Extensions are plain HTTP in `aniq-extensions-v1.ts`.

**Mind Games** adds `room.mind`, `reveal.mind`, the mode `mindgames` and the command `investigate` in `aniq-mind-v1.ts`. `types.ts` combines them with v1; older modes never carry these fields. See `MIND-GAMES-HANDOFF.md`.

## How the server interprets v1

| Topic | Behaviour |
|---|---|
| `ack` for a guess | `retry` wrong, `locked` correct. A committed choice or a pass is always `locked`, so nothing is disclosed early. Other commands return `ok`. |
| `ack.serverAt` | For acknowledged commands, the moment the server **received** it. `award(question, serverAt - startAt)` from `@aniq/rules` gives the private score breakdown. |
| `fault` | First report before the start: `retry` (load again). Second: everyone gets the same reserve. During play, a void needs a genuinely broken file or more than half of the connected players. |
| `ready` / `start` revision | Accepted if it is no older than the last rules or roster change. Two players tapping Ready together both succeed. `stale_revision` is followed by a fresh snapshot. |
| `rules.count` | Requested count in the lobby, **actual deck length** during a match and its results. |
| `hints: false` | Static match: single still images only. |
| `wager` | `0` is free play. Two or more decisions: the first one stands. `locked` means "has decided". |
| `rematch` | Starts once every connected player has sent it. Until then `ready` shows who has. |
| Boss | Always a Hard question, even in an Easy match. |
| Speedrun | Stops when under 1 second of budget remains. |
| Tower | Starts at the lowest checkpoint among the players. `question.number` is the floor. |
| Forfeited player | `eliminated: true`. Cannot win. |
| `players[].score` | Changes only at reveal. |

`room.reason` values are listed as `RoomReason` in the extensions file. Error codes: `bad_message`, `bad_rules`, `bad_wager`, `hash_mismatch`, `in_match`, `late`, `match_in_progress`, `need_players`, `no_room`, `not_host`, `not_member`, `not_playing`, `not_ready`, `pool_empty`, `difficulty_unavailable`, `daily_blocked`, `revenge_unavailable`, `premature`, `rate_limited`, `room_full`, `room_not_found`, `server_full`, `stale_match`, `stale_question`, `stale_revision`, `unknown_entry`, `wrong_phase`, `internal`.

Socket close codes: `4001` opened in another tab (do not reconnect), `1008` flooding, `1001` server restart.

## HTTP extensions

| Endpoint | Purpose |
|---|---|
| `GET /api/v1/upcoming` | Opaque images for the next two questions |
| `POST` / `GET` / `DELETE /api/v1/queue` | Quick Match. Poll `GET` at least every 10 seconds; on `matched`, send `join` and `ready`. It starts by itself. |
| `GET /api/v1/matches/{id}/review` | Full picture review, awards, daily first-attempt flag |
| `GET /api/v1/me/collection` | Mastery cards |
| `GET` / `PUT /api/v1/me/spoilers` | Private exclusions |
| `GET /api/v1/me/presets`, `PUT` / `DELETE .../{name}` | Saved rules |
| `POST /api/v1/me/link`, `POST /api/v1/guest/link` | Use the same guest on a second device (one-time code, 10 minutes) |
| `GET /api/v1/content` | Honest playable counts, genres, categories, series |
| `POST /api/v1/reports`, `POST /api/v1/telemetry/presentation` | Bad-crop reports, presentation timing |
| `/assets/{hash}/480.webp`, `/768.webp` | Smaller versions. Still report the contract `hash` in `prepared`. |

`GET /api/v1/content` also returns `drafts`: unapproved pictures loaded by `ANIQ_DRAFTS=1`. They are never counted in `playable`.

## Fairness, search and storage (additive)

- **Timing.** An answer counts from when it was sent: the server subtracts half the quickest of the last six round trips, at most 250 ms. A question starts only when every player has both the picture and the search list.
- **Receipt.** The `ack` of a correct guess also carries `elapsedMs` and `points`. Proposal 1 below is therefore available without a v2.
- **Broken pictures.** Four replacements in a row before a match is cancelled, and three preparation timeouts. Nobody loses points.
- **Search order.** Exact title, exact alias or name, whole word, prefixes, initials, same sound, part of a word, typing mistakes. Ties follow popularity and never depend on the question.
- **Adaptations.** `content/catalogue/equivalents.tsv` lists versions that accept each other's answer. Set `exact: true` on a question where only one is right.
- **Progression** has its own file, `aniq-progress-v1.ts`, and [handoff](FRONTEND-HANDOFF.md).

- **Connecting Images.** `question.assets` holds nine pictures, three rows of three. A `guess` must also carry `links`: one public asset ID per row, in row order. A wrong title or tile answers `retry`, without saying which. `reveal.links` and `review.questions[].links` give the solution; nothing carries it earlier. A page loaded before this change cannot win a board until it is refreshed.
- **Clues.** `apps/server/src/clues.ts` builds the staged openings from what each picture contains. The clear picture is always the last stage. Key art does not appear as a scene by itself.
- **Time.** Connecting Images boards last 25 seconds (provisional). Always read `question.durationMs`.
- **Limits before a match.** `POST /api/v1/availability` `{ rules }` gives the real match length and another difficulty to offer. It works before a player has an identity; spoiler filters count once they have one. `GET /api/v1/content` adds `modes` and `series[].byDifficulty`. Quick Match and bot matches with no questions are refused with `difficulty_unavailable` (another difficulty would work) or `pool_empty`; `message` is ready to show.
- **Difficulty** is explained in [DIFFICULTY.md](DIFFICULTY.md), the picture overrides in [CURATION.md](CURATION.md).

**Storage.** SQLite, migrated automatically at start (`user_version`; version 2 adds `profiles` and `history`, version 3 adds context to `attempts`). Adding a counter to a profile needs no migration. On a free host the disk is wiped on every deploy, so each browser keeps a signed copy of its player and sends it with `POST /api/v1/guest` when the server has lost it. It holds all totals, the last 50 matches and the last 3,000 answers.

- `ANIQ_SAVE_KEY` signs the copies. Without one, a key derived from `ANIQ_PASSWORD` is used; without either, saves are off. Changing the key (or that password) makes old copies useless.
- The copy lives in one browser. Clearing its data loses progress, and Safari may clear it after seven days without a visit.
- After a wipe, an old copy restores the player as of that copy. Match reviews and reward breakdowns are not kept.
- To remove these limits, use a paid disk (`ANIQ_DB` on it) or a hosted database. Existing players move over by themselves on their next visit.

## Connecting the web app: what changed from the frontend demo

The contract file in the frontend ZIP matches the shared one exactly. The colours, layout, artwork and type are unchanged. These parts differ because the demo simulated them:

| Demo | Live app |
|---|---|
| Simulated rival "Ren" and local scores | Real rival, server scores. Ren's portrait is used for every rival |
| "Ghibli Duel" starts at once | "Find a rival" (Quick Match) |
| Zoom Out / Full Frame start a game | Create room / Full pictures only, plus a code field, lobby and invite link |
| "Next picture" button | Advances by itself, on the server's clock |
| Three hard-coded film pages in the Index | The player's real collection |
| 25 titles in search | The full versioned catalogue |
| One fixed zoom | Every presentation in the contract |

New screens (lobby, search for a rival, wager) reuse the existing panel styles and have not been reviewed by the designer. Party rooms, custom rules, daily quiz, spoiler settings and device linking work on the server but have no screens yet.

## Computer rivals

`POST /api/v1/practice` `{ level: 'easy' | 'normal' | 'hard', rules?: Rules }` seats the caller (whose socket must be open) and a bot in a new two-player duel and returns `{ status: 'matched', code }`. Send `ready`; it starts by itself. The bot is an ordinary player whose ID starts with `bot:` and whose name says "bot". `rules` defaults to the ordinary duel; capacity is always 2. In Revenge the misses all come from the person. The shared contract is unchanged. Bots accept rematches, leave when the person leaves, and have no saved history. The person's solves count toward their Index.

## Mode menu

The app offers all 14 modes (`apps/web/src/modes.ts` holds the exact rules). Series Focus asks for characters and lists shows with at least eight. Visual Rush, Memory Flash, Survival, Speedrun and Mastery Clash can use shows, characters or both, through `rules.categories`. The picture sets for Guess the Show, Anime DNA and Connecting Images are assembled automatically by `npm run content:sets`; the sets themselves have not been reviewed. `ContentStats.draftPictures` is new and additive.

## Private games

With `ANIQ_PASSWORD` set, every page, picture, API call and socket needs a cookie from `POST /api/v1/enter` `{ password }`. Visitors without it get a small password page. The shared contract is unchanged. A normal duel now rises in difficulty (3 easy, 3 medium, 2 hard) when difficulty is `mixed`.

## Proposed for v2 (not implemented)

1. A private `award` in the guess `ack`, instead of deriving it from `serverAt`.
2. `Question.kind: 'regular' | 'boss' | 'sudden'`. Today sudden death is only visible through `room.reason`.
3. Responsive sources inside `Asset`.
4. `Room.requestedCount`, so the lobby can show the requested and available lengths separately.

## Accounts, statistics and friends

Types are in `aniq-social-v1.ts`; calls, errors and events in [SOCIAL-FRONTEND-HANDOFF.md](SOCIAL-FRONTEND-HANDOFF.md). The match contract is unchanged. Additions that touch it:

- The match socket closes with code **4003** when its session has ended. The client does not reconnect.
- `join` answers `room_not_found` between players who have blocked each other, and Quick Match never pairs them.
- An accepted invitation opens a room only those two can join, like a Quick Match.
- For an account `GET /me/save` returns `save: null`, because a signed copy in a browser would open the account without its password.

## Known limits

- **Casual only.** Images are preloaded and have permanent hashed URLs, so a determined player could inspect later clues or build a picture-to-answer list.
- A player who never reports `prepared` sends the room back to the lobby without a result, as the brief asks. A losing player could abuse that; ranked play would need a penalty.
- Revenge treats readying up in a lobby that shows `mode: 'revenge'` as consent.
- Filtering by a show also reveals its title, so title solves in such matches earn no collection progress.
- Silhouette is supported by the pack format but needs reviewed masks.

## Player identity

The existing `avatarId` field carries the player's look as `lg-<portrait>-<accent>-<title>-<frame>` (for example `lg-4-4-2-1`; lists are in `apps/web/src/Identity.tsx`). The server stores and relays it without interpreting it, and the app draws a default for anything it does not recognise. No contract change. The look is saved per browser.
