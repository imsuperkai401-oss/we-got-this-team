# Difficulty and picture quality

## How a question gets its difficulty

`difficulty.score` runs from 0 to 100: under 38 is Easy, 58 and over is Hard. It mixes two separate halves.

- **Knowledge:** how few people know the answer. Shows use the number of people who have them on their AniList list, taken from the best-known season (`content/catalogue/anilist.tsv`). Characters use Kitsu favourites (`content/catalogue/prominence.tsv`). These are public popularity counts, not gameplay. AniList undercounts what people watched on TV as children, so `content/curation/30-lesser-known-shows.json` raises shows like Sailor Moon and Yu-Gi-Oh! by judgement.
- **Picture:** how little the picture helps. Measured from the picture itself: size of the largest face, how much detail is visible, how unlike other shows it looks, key art or not, first episode or not.

Portraits lean on knowledge (82%), scenes split evenly, sets sit between. **These weights are judgement, not measurement**, until enough people have played.

Two limits apply whatever the picture shows (`floorOf` in `difficulty.ts`):

- **Shows:** Easy needs about 250,000 people on AniList. Below about 125,000 a show is rarely known, and every question about it is Hard.
- **Characters:** only leads, and side characters with 300 or more favourites, can be Easy. Everyone else counts as clearly less known than their show.

**Mixed matches** climb: three eighths Easy, three eighths Medium, and only the last quarter Hard. So rarely known shows can only come at the end: the last 2 of 8, 3 of 12, 4 of 16 or 5 of 20. Within each step the easier question comes first. Adaptive follows the same rule, and Tower keeps Hard for its last two floors. If filters leave too few pictures, the nearest difficulty fills in.

**Series Focus** already names the show, so its characters are ranked against each other: best-known third Easy, middle third Medium, least-known third Hard. A small cast gives a short match, and the server says so beforehand.

## Learning from matches

`calibrate.ts` compares results with the estimates. It fits player ability, format, show and question together, so strong players do not make a question look easy. It uses solves, time, and wrong tries; the clue stage and median time are shown in the report.

- Set aside: bots, titles already known from a filter, pictures seen before, Revenge, offline players and failed pictures, solves under 0.7 seconds, players who did nothing all match.
- A question moves only after 12 first answers from 8 people; a show only after 40 from 8 people. Limits: 12 points for a question's own correction, 15 in total. Nobody counts for more than a quarter of the data.
- It runs at start and after 40 new questions, only while no match is live. Running matches and the Daily deck do not change.
- **A group of fewer than eight friends will never change anything.** That is on purpose: in simulations with invented players, fewer people added only noise, 60 people cut the error by about 15%, 300 by about 40%.

Free hosting wipes the database on every deploy. Players' own saves bring their answers back when they return (last 3,000 each).

## Quality checks

`content/tools/look.ts` measures every picture at import. `quality.ts` turns that into findings; `clues.ts` works out what each crop, tile set, pixel size or blur really shows, and plans three stages where the start is usable and each step adds something.

- **Held back:** near-black, washed-out, empty, blurred or tiny pictures, and pictures with a readable title or character name. Singles leave play; sets get another scene of the same show. Nothing is deleted.
- **Fixed:** baked-in black bars are cut off at import.
- **For review:** milder cases, listed in `content/quality/report.json`.
- Text and faces come from `content/tools/vision.py`, run once per new picture (it skips pictures it already knows). It misses some faces. A `focus` point in the [curation manifest](CURATION.md) fixes a miss.

`npm run content:audit` plans over 1,000 real questions, draws every clue as a phone would, and checks the pixels.

## Report for the administrator

Set `ANIQ_ADMIN_KEY` (12 or more characters) and open `/api/v1/admin/report`. The browser asks for a name (anything) and password (the key). Add `?format=json` for data. It covers too easy, too hard, possibly ambiguous, player reports, pictures to review, untested questions, difficulty by mode and genre, and whether 25 seconds suits Connecting Images. It lists answers but no player names or IDs. From a local database: `npm run content:difficulty -- <file>`.
