# Before and after: difficulty and picture quality

Before is commit `bf320a2`. Both versions were measured by the same tools on the same pictures. Nothing here comes from player results: there are not enough yet.

## Tiers (Easy / Medium / Hard)

| Questions | Before | After |
|---|---|---|
| Characters | 515 / 1437 / 687 | 736 / 757 / 1140 |
| Scenes, with key art | 272 / 616 / 799 | 238 / 776 / 639 |
| Guess the Show | 87 / 149 / 107 | 73 / 194 / 73 |
| Anime DNA | 64 / 96 / 63 | 76 / 130 / 17 |
| Connecting Images | 87 / 149 / 107 | 51 / 161 / 128 |

2,136 of 5,189 questions changed tier. Before, the tier came from the show's popularity and a leading or supporting label that was often wrong. Examples: Sanji and Nami moved from Medium to Easy, Arlong from Medium to Hard.

## Clues, checked on the drawn pixels of 1,008 planned questions

| Problem | Before | After |
|---|---|---|
| Opening too dark | 28 | 0 |
| Nothing to see at first | 4 | 0 |
| A later clue adds almost nothing | 14 | 0 |

## Connecting Images

5,311 boards on the new version and 2,720 on the old one. All had exactly one answer, four shows and nine different pictures, with no picture repeated in a match.

| | Before | After | Pure chance |
|---|---|---|---|
| Answer is the three closest colours (mixed difficulty) | 11.0% | 2.5% | 3.7% |
| Answer is the three least alike (mixed difficulty) | 1.6% | 3.7% | 3.7% |
| Average years between the answer and its decoys | 5.2 | 2.6 | |

The colour test is not the measure the board builder uses. A person can still link a character who appears in two pictures; that is part of the mode.

## Series Focus

Shows with a full match: 199. Empty show-and-difficulty choices: 200 of 597 before, none after. One Piece Hard has 7 characters, so that match is 7 questions, and the server says so first.

## Held back

21 pictures: 10 near-black, 4 blurred, 4 tiny, 2 with a readable name or title, 1 washed out. 22 replacements were made inside sets. 46 questions left play, 17 of them already excluded in the last update. 31 pictures had black bars cut off. Details: `content/quality/report.json`.

## After the visual review (`content/curation/20-visual-review.json`)

150 pictures reviewed by eye: 139 with a difficulty rating, 11 excluded, plus 35 clue orders. Checked in the running engine: every rating is used, no excluded picture is dealt, and 522 dealt sets all followed their order. The audit still finds 0 clue problems and 0 unfair boards in 1,224.

| Questions | Easy / Medium / Hard |
|---|---|
| Characters | 735 / 758 / 1140 |
| Scenes, with key art | 245 / 758 / 639 |
| Guess the Show | 77 / 190 / 72 |
| Anime DNA | 71 / 134 / 18 |
| Connecting Images | 51 / 162 / 126 |

5,176 questions remain, 13 fewer: 11 single scenes, and two BTOOOM! sets with no spare scene.

## After adding lesser-known shows

825 more pictures and 160 more shows with pictures, 644 in all. Every picture was looked at on contact sheets, and all 122 Hard DNA questions were drawn and viewed as players see them. Titles on key art are covered in the pixels.

| Questions | Easy / Medium / Hard |
|---|---|
| Characters | 748 / 751 / 1134 |
| Scenes, with key art | 305 / 861 / 1161 |
| Guess the Show | 96 / 202 / 209 |
| Anime DNA | 94 / 147 / 122 |
| Connecting Images | 72 / 174 / 261 |

BTOOOM!, Noragami, Paranoia Agent and Magical Warfare have their lost sets back. The familiarity of 56 shows is an editorial estimate in `content/curation/30-lesser-known-shows.json`; it moved shows such as Frieren out of Hard. The audit finds 0 clue problems and 0 unfair boards.

## After the 30-dna-review.json visual review

ChatGPT looked at 110 flagged pictures: 106 approved, 2 more excluded, 54 focus points added. Eleven Anime DNA sets were set to Hard by judgement, so Hard DNA is now 133 (94 / 136 / 133). Scenes are 305 / 861 / 1163. The other rows above are unchanged.

The 29 Hard DNA sets of that review were checked on this larger catalogue. All are dealt with the right clue order and key art last. 23 are Hard. Six of the 18 that were already Hard have moved: Solo Leveling and Cyberpunk: Edgerunners to Easy and Golden Kamuy to Medium, because their fame was corrected, and Humanity Has Declined, The Eccentric Family and Yowamushi Pedal to Medium at 57, one point under Hard, because fame is ranked against 160 more shows.

BTOOOM! uses `aw-7113-e3` and `aw-7113-e9` as spare scenes. `aw-7113-e1` stays excluded.

## After adding new shows and match lengths

220 more shows and 1,582 more pictures, now also from AniList and Crunchyroll, 864 shows in all. Every picture was looked at on contact sheets; titles, subtitles, swimwear and sexual poses were left out, and files that were tiny or blurred were replaced or dropped. Niche shows got no characters.

Show popularity now comes from AniList. Rarely known shows are always Hard, side characters are never Easy, and Easy needs a widely known show, so the counts below moved even where nothing was added.

| Questions | Easy / Medium / Hard |
|---|---|
| Characters | 457 / 953 / 1223 |
| Scenes | 527 / 1182 / 1677 |
| Guess the Show | 146 / 201 / 389 |
| Anime DNA | 120 / 150 / 298 |
| Connecting Images | 139 / 208 / 389 |

The audit finds 0 boards without exactly one answer, and 1 weak opening in 1,008 clue sets (`aw-47083-e3`, heavily pixelated; it clears up at the second clue).

## After the 50-chatgpt-review.json picture review

ChatGPT screened the 1,582 new pictures on contact sheets: 27 exclusions, 45 focus points, 53 prominence changes and four characters moved from Easy to Medium.

Replacement scenes were added for the shows that lost sets: Keijo (2), FLCL (2, from Progressive), And You Thought There Is Never a Girl Online? (3, plus key art with its title covered). Baki had only one unusable picture and now has five scenes from Hanma Baki, its sequel.

Connecting Images no longer deals a board whose answer can be picked by look. When the answer set is the most alike or the least alike of all 27 combinations, the planner tries up to 400 sets of decoys from further afield, and otherwise drops that board for a spare. The same 1,375 test boards went from 4 such boards to 0. Kaiba keeps its boards.
