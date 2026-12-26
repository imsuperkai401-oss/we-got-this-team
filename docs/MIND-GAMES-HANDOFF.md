# Mind Games: frontend handoff

Mode ID `mindgames`, the 15th mode. Two players get the same opening picture and five locked clues. Opening a clue costs the buyer points and shows it to **both** players. Name the anime while spending as little as possible.

Everything below runs today with a plain test interface. The finished design is yours. `docs/mind-examples.json` holds real payloads for every state, made by `node tests/tools/mind-examples.ts`.

- **Based on:** branch `claude/aniq-backend`, commit `ce39e80` (the commit after it only adds this line)
- **The frozen contract is unchanged.** Mind Games is additive, in `packages/contracts/aniq-mind-v1.ts`.
- **All 14 older modes, accounts, friends, progression, cosmetics and the password behave as before.**

## Where things are

| What | File |
|---|---|
| Types: `MindView`, `EvidenceClue`, `MindReveal`, `MindStats`, `Investigate` | `packages/contracts/aniq-mind-v1.ts` |
| Combined types to import (`Room`, `Command`, `Rules`, `Reveal`) | `packages/contracts/index.ts` |
| Rules and scoring as pure functions | `packages/rules/mind.ts` |
| Picture loading and opening, no React | `packages/client/evidence.ts` |
| Test interface to replace | `apps/web/src/Mind.tsx`, `apps/web/public/mind.css` |
| Where it is mounted | `apps/web/src/Duel.tsx` (`room.mind`, `reveal.mind`), `modes.ts`, `StatsMore.tsx`, `Record.tsx` |
| Icon, a placeholder | `apps/web/public/modes/mindgames.svg` |
| Server | `apps/server/src/mind.ts`, `mind-bot.ts`, `mind-content.ts`, `mind-stats.ts`, `vault.ts` |

## Rules

**Match.** Two players. 8, 12, 16 or 20 questions; the last one is always the Black Case. Quick Match, private rooms and bots. Difficulty and genre filters work. Picture type and series filters do not apply. Rules to send: `{ ...duel, mode: 'mindgames', count, boss: true, capacity: 2 }`; `rulesFor()` in `modes.ts` already does this.

**Question.** 30 seconds. Base 100 Easy, 150 Medium, 200 Hard.

| Time left | Share of the base | What happens |
|---|---|---|
| 30 s | 100% | Opening picture |
| 22 s | 90% | The weakest locked clue opens for both, free |
| 14 s | 75% | Next one |
| 7 s | 60% | Next one |
| 3 s | 40% | The decisive clue |

If clues were bought, the automatic openings take the next ones that are still locked. The decisive clue always comes last by itself.

**Prices.** 5, 10, 15, 20 and 25% of the original base. Only the buyer pays; both see it at the same instant.

**Points** = share of the base − what you paid, never below 20% of the base, plus up to 10% of the base for speed (falling evenly to zero).

**Guesses.** Unlimited. The next guess is accepted 0.6 s after the first and second wrong one, 1.5 s after the third to fifth, then 3 s. `you.guessAt` is the time. The rival is never told.

**Private Investigation.** 1, 2, 2 or 3 per match for 8, 12, 16 or 20 questions. Same price. Never the decisive clue. The rival learns that you used one, not which clue. If that clue opens for everybody later you are not charged again. Unused ones are lost when the match ends.

**A right answer** fixes the reward at once and ends buying for that player. The rival sees only that you have it and keeps the full time. The question ends when both are right, or time is up, or both have passed.

**The Black Case.** The last question. 35 s, 1.25 × base, seven pictures (six locked), its own harder sets that never appear as normal questions. Prices 5, 8, 12, 15, 18, 22%. The timetable stretches in proportion. Remaining Private Investigations may be used. Always Hard, whatever difficulty was chosen.

**Sudden Death** on a tie. A new question, nothing for sale, the same automatic clues for both. The first right answer wins. Two right answers within 250 ms, corrected for connection delay, count as equal and another question follows. It awards no points.

### Changes from the brief, and why

`node tests/tools/mind-balance.ts 1500 0:0:0,1:0.05:2000 full` plays ten strategies against each other, 1,500 questions a pairing.

| Change | Reason |
|---|---|
| **The first to be right gets the price of open clues back, plus 5% of the base if they opened any** | With the original numbers, never buying beat every other strategy: +20 points a question against early buyers, +43 against patient ones, because a bought clue helps the rival for free. Now never buying, buying early and buying selectively are within 1 point of each other. Private clues are never refunded. |
| 2 seconds between two purchases by one player | Stops buying everything at once. |
| A clue is sold only while its whole price still counts (reward stays at or above 20%) | Otherwise the 20% floor makes clues free near the end. |
| Two purchases of the same clue within 250 ms split the price, rounded up | "First come" would reward the better connection. |
| Longer waits after many wrong guesses | Stops working through a list of titles. |
| Black Case has its own six prices | The five original prices leave no sixth step. |
| Extra category `main-character` | Many good later clues show a lead, and calling that "supporting character" would be false. It never opens a question. |

Buying everything still loses to every other strategy by 5 to 19 points a question, and buying the decisive clue early loses too. These are simulations of model players, not real matches. Watch real results before changing numbers again.

## Building the screen

1. `room.mind` is present during a question. It is **your own copy**: the other player receives a different one. Never show it to someone else, and never expect the rival's private clues in it.
2. `room.question.assets` holds one sealed entry. Do not put it in an `<img>`; use `room.mind`.
3. Everything you need is state, so a reload restores it all. Do not keep a separate list of purchases. Use `mind.events` for animation and the timeline.
4. Times: `client.serverNow()`, `room.startAt`, `question.durationMs`. Live reward: `shareAt(mind.decay, elapsed)`, `affordable(...)` from the rules package. After a right answer show `you.award` and nothing estimated.

### Buying

```ts
await client.send({ type: 'investigate', slot: 2, private: false, matchId, instanceId })
```
The reply is `ok`, then a snapshot follows. A public purchase stands as `opening` for a quarter of a second before both see it; show it as pressed and wait. Repeating the same request ID never charges twice.

| Error code | Meaning |
|---|---|
| `too_soon` | Less than 2 s since your last purchase. See `you.buyAt` |
| `too_expensive` | The reward no longer covers it |
| `already_open`, `already_yours` | Opened or bought in the meantime. Nothing was charged |
| `no_private_left` | |
| `already_solved` | You are already right |
| `late` | The question has ended |

Other refusals (decisive clue privately, Sudden Death) carry a readable `message`. A guess sent too early is refused with `cooldown`; the test interface waits for `guessAt` and sends then.

### Snapshots

There are no new message types. Every change arrives as an ordinary `snapshot`. What to look for:

| Moment | Field |
|---|---|
| Clue bought publicly | `clues[n].state` `opening`, then `public`, with `by: 'purchase'`, `buyers`, `picture` |
| Clue opened by the clock | `state: 'public'`, `by: 'auto'` |
| Your private clue | `state: 'private'`, `picture` |
| Rival's private clue | `rival.privateUsed` rises, event `{ type: 'private', playerId }` with no slot |
| You are right | `you.award` |
| The rival is right | `rival.locked`, event `locked_in` |
| Question over | `reveal.mind`: all pictures with plain addresses, purchases, timeline, `assisted` |

## Pictures

Titles, file names and picture hashes are never sent during a question. Each picture gets a random address for this match.

1. Load `sealed.url` for the opening, all clues, then `mind.next` (the following question), one at a time in that order. The bytes are encrypted, so loading early gives nothing away. Sizes are rounded up to 16 KB for the same reason.
2. The **key** arrives in `picture.key` at the moment the picture is open to that player.
3. Format: 12 bytes nonce, then AES-256-GCM of a 4-byte big-endian length, the WebP, and padding.
4. `createEvidence()` in `packages/client/evidence.ts` does all of this: `load`, `ahead`, `show(sealed, picture)` returning an address for `<img>`, and `keep(ids)` to free memory.
5. Without HTTPS a browser cannot decrypt. `picture.url` is a plain copy that the server refuses until that player may see it. `show` falls back to it.
6. Report `prepared` once the opening is **downloaded**. The clock starts when both have. The opening's key comes with the scheduled start, before the clock runs, so decode it then and uncover it at zero.
7. After the reveal, `reveal.mind.pictures[].asset.url` is a normal cached address, with a `/480.webp` version for thumbnails.

Sealed downloads are not cached between matches. A question is about 0.4 MB. Tested at 1.5 Mbit/s with 150 ms delay: opening on screen as the clock starts, purchased clue visible within 1.5 s.

## Categories

`environment`, `location`, `object`, `equipment`, `symbol`, `supporting-character`, `main-character`, `clothing`, `creature`, `food`, `technology`, `decisive`. A locked clue shows its category and price, so buying is a decision. `decisive` is only ever the last slot.

## States to design

1. Mode card and explanation; length, difficulty and genre choice
2. Loading: both sealed, "waiting for the rival"
3. Opening on screen, five locked clues with category and price
4. Clue chosen: buy for both, or privately (with the number left)
5. Clue `opening`
6. New clue, and who caused it: you, rival, both together, the clock
7. Your private clue, clearly marked as yours alone
8. "Your rival investigated privately"
9. Not for sale: too soon, too expensive, none left, already answered
10. Live reward: share, spent, next automatic opening
11. Wrong guess and its short wait
12. You are right: fixed reward, refund and finder bonus, waiting for the rival
13. The rival is right, you play on
14. Passed, waiting
15. Reveal: title, all pictures, both players' purchases, timeline
16. Black Case: introduction, seven pictures, 35 s
17. Sudden Death: nothing for sale
18. Rival disconnected; you returned after a reload
19. Result, and picture review in the history
20. Statistics, people and bots apart

Phone height matters: six or seven tiles, the main picture and the keyboard share the screen.

## Statistics

`GET /api/v1/me/mind-games` returns `MindStats` with `people` and `bots` apart: matches, wins, rounds, right answers, clues bought, points spent, average share kept, solved without buying, Private Investigations used and solved, solved with a clue the rival paid for, Black Cases, fastest, most efficient round. Counted once per finished match from the server's record, kept in the permanent database, and merged when a guest signs in. Matches from before this update show nothing, because there were none. Sudden Death rounds are left out.

`GET /api/v1/matches/<id>/review` has `questions[].mind`: pictures, timeline and both players' rounds.

**Progression.** Normal XP and history. Challenges `mind-clean-3` (daily) and `week-mind-cases-2`; achievements `mind-first`, `mind-clean-25`, `mind-cases-10`; titles "Cold Read" and "Case Closed".

**Anime IQ.** Each extra clue on screen lowers the credit of an answer by 0.25 units, up to five clues. Other modes keep 0.35 for up to two. Who paid does not matter, only what could be seen.

## Bots

Same commands, prices and waits as a person. A rival's knowledge follows the show's popularity, the difficulty, its own taste in genres and its level. It is given only the strength of pictures already open to it. Styles: patient, aggressive, analytical, chosen at random for each rival.

## Content

| | Target | Built |
|---|---|---|
| Shows | 200 | 408 |
| Standard questions | 600 | 632 |
| Standard pictures placed | 3,600 | 3,792 |
| Shows with three standard sets | 200 | **43** |
| Black Cases (7 pictures) | dedicated sets | 93 |

The totals are met; three sets for each of 200 shows is **not**. Few shows have enough episode stills that are good, different from each other, and quiet enough for an opening. More shows with one or two sets were preferred to weak third sets.

Standard sets by difficulty: 150 Easy, 258 Medium, 224 Hard.

About 70% of the openings show a side character, because episode stills mostly show people. The others are places, creatures, clothing, equipment, technology, food and objects.

**What happened to the pictures.** Episode stills listed by Kitsu and AniList (Crunchyroll) were filtered by program: size, sharpness, brightness, shape, written text, near-duplicates, faces. AI reviewers then looked at contact sheets and described or rejected each picture: category, strength, lead or not, reason for rejection. A program arranged the sets from those notes. **No person has checked them.** Sets are marked `review.by: "ai"` and load only in the private game.

| File | |
|---|---|
| `content/packs/mind-evidence/evidence.json` | All sets and picture sources |
| `content/tools/mind/REVIEW.md` | What the reviewers were told |
| `set-sheets.ts` output: `sets-001.jpg` … and `curation-manifest.json` | One row per set with category, strength and description. Not in the repository, because it is public and pictures stay out of it. Made with `npm run content:mind && node content/tools/mind/set-sheets.ts`; the user has a copy |

**To correct a set,** send a normal curation file (`docs/CURATION.md`): `questions["<set id>"]` with `exclude`, `tier` or `difficulty`, or `assets["<picture id>"]` with `exclude`. Excluding a picture drops its set.

## Test results

All run on the final code and pictures.

| Check | Result |
|---|---|
| `npm run check` parts: types, 183 tests, content validation | all passed, 0 content errors |
| `tests/mind.test.ts`, `tests/mind-live.test.ts` | scoring, balance, public, private and simultaneous purchases, slow connection, answer locking, reconnection, Sudden Death, leaving, every difficulty, picture secrecy over real HTTP, statistics, bots |
| `tests/tools/mind-soak.ts 6` | 96 bot matches, every length (8, 12, 16, 20) with every difficulty (Mixed, Easy, Medium, Hard): all finished, always ended with a Black Case, no show or picture twice in a match. The stronger bot won every one |
| `tests/browser/mind.ts` | two phones for a whole match with a reload; a bot match on desktop; 1.5 Mbit/s with 150 ms delay; failing downloads; a browser that cannot decrypt |
| `npm run test:app`, all 12 suites | passed, including one bot match in each of the 15 modes |

## Remaining issues

1. **No person has reviewed the pictures.** Two rounds of AI review can still miss a spoiler, a wrong show or a dull opening. Start with the openings.
2. Only 43 shows have three sets.
3. Strength figures and difficulty are estimates. Mind Games answers are not used to calibrate other modes, and its own difficulty does not learn from play yet.
4. Most stills are 640 pixels wide, because that is the largest size the source offers.
5. Pictures from sequels count as the main show when the catalogue has no entry of its own for the sequel (for example Bleach: Thousand-Year Blood War).
6. Balance was tested with simulated players only. Bots are far apart in strength: in the soak test the better one always won.
7. Quick Match pairs only people who chose the same rules, so meeting a stranger in this mode needs luck.
8. Deployment takes longer, because about 4,400 more pictures are fetched and converted.
9. The icon, copy and layout are placeholders.
