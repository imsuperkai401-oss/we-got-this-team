# Frontend handoff: progression and live match data

For the designer. The server, types and client helpers below are done and tested, and the Lunar Glass screens now use them. Not on screen yet: format statistics. `aniq-contract-v1.ts` is untouched; everything here is additive.

Types: `packages/contracts/aniq-progress-v1.ts`. Helpers: `packages/client/events.ts`. All calls are same-origin JSON with the session cookie, through `client.get(...)` and `client.post(path, body, method)`.

## Endpoints

| Call | Returns | Use |
|---|---|---|
| `GET /api/v1/me/progress` | `Progress` | Profile: level, record, accuracy, times, genre, format and mode stats, daily challenges, achievements |
| `GET /api/v1/me/inventory` | `Inventory` | Every cosmetic, with `owned` |
| `PUT /api/v1/me/equipped` | `Inventory` | Send only the slots to change. 400 `bad_equip` if locked or unknown |
| `GET /api/v1/me/history?limit=20&before={finishedAt}` | `History` | Newest first, 1 to 100 per page |
| `GET /api/v1/matches/{id}/rewards` | `Rewards` | Results screen. Ready once the room is at `results` or `cancelled`. 404 after a server wipe |
| `GET /api/v1/match/live` | `LiveMatch` | Both players' level, look, streak; current leader |
| `GET /api/v1/me/collection` | (existing) | Anime mastery |
| `GET /api/v1/me/save` | `SaveReply` | Already handled in `live.ts`. No UI needed |

## Match events

```ts
const events = createMatchEvents()
client.subscribe(m => { if (m.type === 'snapshot') for (const e of events.feed(m.room)) animate(e) })
// after a reload or reconnect, once, after the first snapshot:
events.seed(await client.get<LiveMatch>('/api/v1/match/live'))
```

```json
{ "type": "match_start", "matchId": "5f0c…", "playerIds": ["a1…", "b2…"] }
{ "type": "question", "instanceId": "9d…", "number": 3, "boss": false, "suddenDeath": false, "replaced": false }
{ "type": "question_ready", "instanceId": "9d…", "startAt": 1766577600000, "endAt": 1766577620000 }
{ "type": "locked", "playerId": "a1…" }
{ "type": "score", "playerId": "a1…", "result": "correct", "delta": 114, "total": 342 }
{ "type": "streak", "playerId": "a1…", "count": 3 }
{ "type": "streak_lost", "playerId": "b2…", "was": 2 }
{ "type": "leader", "playerId": "a1…", "margin": 114 }
{ "type": "life_lost", "playerId": "b2…", "left": 1 }
{ "type": "boss_wager", "deadline": 1766577640000 }
{ "type": "connection", "playerId": "b2…", "connected": false }
{ "type": "match_end", "matchId": "5f0c…", "winnerIds": ["a1…"], "contest": true, "reason": null }
```

- `startAt` and `endAt` are server time. Use the client's existing clock offset.
- Scores and streaks change only at the reveal, so nothing leaks early. `leader.playerId` is null when level.
- `matchStats(review)` gives accuracy, average, fastest and best streak for each player.
- Opponent identity: `room.players[]` has name and `avatarId`; `/match/live` adds level and equipped items. A bot has `bot: true` and shows level 1, 10 or 20 by difficulty.
- Matchmaking: poll `GET /api/v1/queue`. New `elsewhere: [{ "mode": "survival", "players": 1 }]` lists people waiting in other modes.

## Points at the moment of a correct guess

The `ack` for a correct guess carries two extra fields (`Receipt`). Show these instead of working points out on the device:

```json
{ "type": "ack", "status": "locked", "elapsedMs": 2140, "points": { "base": 90, "speed": 24, "stake": 0, "total": 114 } }
```

## Rewards example

```json
{ "matchId": "5f0c…", "result": "win", "xp": 134,
  "lines": [ { "kind": "answers", "label": "8 right", "xp": 48 }, { "kind": "win", "label": "Victory", "xp": 25 } ],
  "before": { "level": 1, "xp": 0, "into": 0, "needed": 100 }, "after": { "level": 2, "xp": 134, "into": 34, "needed": 125 },
  "challenges": [ { "id": "win-1", "name": "Win a match", "goal": 1, "progress": 1, "done": true, "xp": 40 } ],
  "achievements": [ { "id": "first-win", "name": "First Light", "about": "Win a match" } ],
  "unlocked": [ { "id": "badge-first-win", "slot": "badge", "name": "First Light", "unlock": { "by": "achievement", "achievement": "first-win" } } ] }
```

`lines` always add up to `xp` (the example is shortened). Use `label` as it comes.

## Cosmetics

The server knows only IDs and names; the art lives in `apps/web`. The profile editor's portrait numbers 0 to 9 match `avatar-0` to `avatar-9`. Nothing is sold. `avatarId` in the shared contract is still the picture chosen in the profile editor; the `avatar` slot is separate, and `null` is allowed in `badge` and `title`.

| Slot | Items |
|---|---|
| `avatar` | `avatar-0` Frost (starter); `avatar-1` Ren (starter); `avatar-2` Iris (starter); `avatar-3` Ember (starter); `avatar-4` Kitsune (starter); `avatar-5` Rose (starter); `avatar-6` Nova (starter); `avatar-7` Wave (starter); `avatar-8` Ink (starter); `avatar-9` Sol (starter) |
| `frame` | `frame-0` Halo (starter); `frame-1` Orbit (starter); `frame-2` Pulse (starter); `frame-comet` Comet (level 5); `frame-aurora` Aurora (level 12); `frame-eclipse` Eclipse (level 20); `frame-crown` Moon Crown (`wins-50`) |
| `banner` | `banner-moonrise` Moonrise (starter); `banner-tide` Silver Tide (level 3); `banner-starfall` Starfall (level 8); `banner-nebula` Nebula (level 15); `banner-gallery` Gallery (`characters-50`); `banner-summit` Summit (`tower-1`); `banner-full-moon` Full Moon (`days-7`) |
| `badge` | `badge-first-win` First Light (`first-win`); `badge-wins-10` Contender (`wins-10`); `badge-wins-50` Undisputed (`wins-50`); `badge-rival-5` Face to Face (`rival-5`); `badge-hard-bot` Machine Breaker (`hard-bot`); `badge-correct-50` Sharp Eye (`correct-50`); `badge-correct-250` Frame Reader (`correct-250`); `badge-correct-1000` Every Frame Counts (`correct-1000`); `badge-unaided-100` No Hints Needed (`unaided-100`); `badge-hard-25` Deep Cuts (`hard-25`); `badge-fast-2s` Lightning (`fast-2s`); `badge-run-10` On Fire (`run-10`); `badge-flawless` Flawless (`flawless`); `badge-comeback` Turnabout (`comeback`); `badge-characters-50` Familiar Faces (`characters-50`); `badge-shows-25` Collector (`shows-25`); `badge-shows-100` Archivist (`shows-100`); `badge-genres-6` Wide Taste (`genres-6`); `badge-modes-8` Explorer (`modes-8`); `badge-daily-7` Regular (`daily-7`); `badge-days-3` Three Nights (`days-3`); `badge-days-7` Full Moon (`days-7`); `badge-tower-1` Summit (`tower-1`) |
| `title` | `title-0` Moon Chaser (starter); `title-1` Frame Hunter (starter); `title-2` Night Owl (starter); `title-3` Scene Scout (starter); `title-4` Rival (starter); `title-5` Quiet Storm (starter); `title-rising` Rising Star (level 2); `title-veteran` Veteran (level 10); `title-legend` Living Legend (level 25); `title-lightning` Lightning (`fast-2s`); `title-unstoppable` Unstoppable (`run-10`); `title-flawless` Flawless (`flawless`); `title-archivist` Archivist (`shows-100`); `title-machine-breaker` Machine Breaker (`hard-bot`); `title-every-frame` Every Frame Counts (`correct-1000`) |

## XP rules

- Right answers pay by difficulty, more before the first hint. A picture you already solved pays a quarter.
- Finishing, winning, the first match of the day and three daily challenges pay a bonus. A level never needs more than 500 XP.
- Full XP for the first 10 matches a day, half to 20, then a tenth. The win bonus is paid for 5 wins a day against the same rival, and is smaller against bots.
- Leaving pays nothing. Matches without a right answer, or ended almost at once, pay no bonus. Each match is recorded once.

## Commits

See `git log` on `claude/aniq-backend`: "Search by whole words…", "Fair timing on slow connections…", "Add progression, signed saves…", "Add 1,038 characters…".

## Difficulty update: what the frontend can use

No web file changed, and nothing below is required for the app to keep working.

1. **Show limits before a match.** `GET /api/v1/content` returns `series[].byDifficulty` and `modes[mode][difficulty]`. Next to each difficulty, show the count or dim it at 0. For exact numbers with the player's spoiler filters, call `client.availability(rules)`: when `enough` is false, show `message` and offer a button for `alternative.difficulty`. Let the player choose; do not switch for them.
2. **Error `difficulty_unavailable`** from Quick Match and bot matches: show the server's `message`.
3. **Connecting Images lasts 25 seconds.** The timer already reads `durationMs`.
4. **Openings vary more.** Any crop window and any set of tiles can now appear, up to 10 tiles at the start. The effects are the same as before.
5. **Smaller pictures on boards.** Nine full-size pictures are heavy. `/assets/<hash>/480.webp` is enough for tiles, with the full one for holding. `GET /api/v1/upcoming` already gives the small address for boards, so load `url` as it is. Keep reporting the contract `hash`. Not every picture has a 480 version; the server then sends the full one.
6. **Curation.** Send focal points, difficulty and exclusions as a file in `content/curation/`. See `docs/CURATION.md`. Your 17 late-clue pictures were moved there from `challenge.ts`, unchanged in effect.

## Match length

`Setup.length` in `apps/web/src/modes.ts` is 8, 12, 16 or 20 (saved with the other settings, 8 by default). `rulesFor` turns it into `Rules.count`, which already existed, so the contract is unchanged. Modes with `length: true` offer it: Visual Rush, Mixed Arcade, Guess the Show, Anime DNA, Connecting Images, Memory Flash, Revenge and Adaptive. The others have a fixed length and ignore it. Quick Match only pairs equal lengths. `POST /api/v1/availability` says when a length cannot be filled, and the home and setup screens show its message.
