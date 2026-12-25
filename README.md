# AniQ: systems

Real-time, picture-only anime quiz. This repository holds the server, shared contract, client adapter, search, content tools and tests. The web app in `apps/web` was designed by ChatGPT and is connected to the live server.

**There are 0 pictures approved for a public launch.** For private play, `content/packs/anime-wide` lists 4,104 pictures from 864 shows and `content/packs/anime-cast` lists 2,639 characters from 285 shows. They belong to their rights holders, so this repository stores only their addresses; `npm run content:friends` downloads and prepares them (a few minutes). An AI assistant checked them on contact sheets for titles, subtitles and unsuitable images. Difficulty is estimated from public popularity and from each picture, not from testing with players ([how](docs/DIFFICULTY.md)). Development uses neutral grey images labelled TEST FIXTURE, which never count as content.

## Run

Needs Node 22.18 or newer.

```bash
npm install
```

```bash
npm run start:fixtures
```

This serves http://localhost:8787 with test fixtures. `npm start` runs without them (approved pictures only). Both commands bundle the web app first.

| Command | What it does |
|---|---|
| `npm run check` | Type check, tests, content validation |
| `npm run content:friends` | Downloads and prepares the pictures for private play |
| `npm run preview` | The same, then starts the game with them on this computer |
| `npm run test:app` | Plays the real web app in two browsers (needs Playwright with Chromium) |
| `npm run test:browser` | Two-browser harness (needs Playwright with Chromium) |
| `npm run transcript` | Re-records the two-player transcript and example events |
| `npm run content:ingest`, `content:validate`, `content:stats`, `content:contact-sheet` | See `content/packs/README.md` |
| `npm run db -- check` | Looks at, backs up, restores or rolls back the database: [docs/DATABASE.md](docs/DATABASE.md) |
| `npm run examples` | Re-records the example responses in `docs/social-examples.json` |
| `npm run export` | Portable `aniq-source.tar.gz` |

## Layout

| Path | Contents |
|---|---|
| `packages/contracts` | The v1 contract (unchanged), HTTP extensions, runtime validators |
| `packages/client` | `createAniqClient`, plus `fixtures/events.json` with one real message per phase |
| `packages/search` | `search(catalogue, query, limit = 5)` |
| `packages/rules` | Scoring, stage timing, stake limit: the same code the server settles with |
| `apps/web` | The web app. `src/live.ts` is the only file that talks to the server |
| `apps/server` | HTTP, WebSocket, rooms, matchmaking, SQLite |
| `content` | Title catalogue, picture packs, tools |
| `docs` | `CONTRACT-NOTES.md` (read this first), recorded transcript |

## Frontend integration

Progression, match events and cosmetics are in the [frontend handoff](docs/FRONTEND-HANDOFF.md).

```ts
import { createAniqClient } from '@aniq/client'
import { duel } from '@aniq/contracts'
import { prepare, search } from '@aniq/search'
import { award, stageAt } from '@aniq/rules'

const client = createAniqClient(location.origin)
await client.guest('Ada', 'fox')               // sets the session cookie
await client.connect()                         // connects and synchronises the clock
const stop = client.subscribe(m => { if (m.type === 'snapshot') draw(m.room) })
await client.send({ type: 'create', rules: duel })
```

On `preparing`: load and `decode()` every `question.assets` image, call `client.catalogue(target, version)` and `prepare()` it, then send `prepared` with all hashes. Show stage 0 when `client.serverNow() >= room.startAt`, and use `stageAt` for later stages. Then fetch `client.upcoming()` to stay ahead. The adapter reconnects, resumes the seat, repeats unanswered commands safely and drops stale snapshots. `tests/browser/harness.ts` is a small working example of all of this, including the Enter and IME rules.

**Dev proxy.** The page and API must share an origin. For Vite:

```ts
server: { proxy: { '/api': 'http://localhost:8787', '/assets': 'http://localhost:8787', '/ws': { target: 'ws://localhost:8787', ws: true } } }
```

If the dev proxy rewrites the Host header, set `ANIQ_ORIGINS=http://localhost:5173`. Set Vite's `build.assetsDir` to something other than `assets`, because `/assets/<hash>.webp` belongs to game pictures.

**Two devices.** Run the server on a computer, then open `http://<computer's LAN address>:<port>` on both. Do not set `NODE_ENV=production` on plain HTTP, because production cookies need HTTPS.

## Private game for friends

Prepare the pictures, then start the server with a shared password. Nothing except the health check is served without it.

```bash
npm ci && npm run build && npm run content:friends
```

```bash
NODE_ENV=production ANIQ_DRAFTS=1 ANIQ_PASSWORD='choose-one' node apps/server/src/main.ts
```

Progress survives a wiped disk because each browser keeps a signed copy. Set `ANIQ_SAVE_KEY` to a long random value that never changes; without it, a key made from the password is used. See the storage section in `docs/CONTRACT-NOTES.md`.

`npm run content:counts` shows how many pictures are candidates, downloaded, verified, playable and approved. `npm run content:audit` checks clues and boards on the real pictures. `npm run content:difficulty -- <database>` compares difficulty with real results; a server with `ANIQ_ADMIN_KEY` shows the same at `/api/v1/admin/report`. Picture overrides: [docs/CURATION.md](docs/CURATION.md).

In production, draft pictures are refused unless a password is set. Changing the password signs every device out. Behind a host's proxy, also set `ANIQ_TRUST_PROXY=1`, so the limit on wrong passwords counts each visitor separately. With Docker, build with `--build-arg FRIENDS=1`.

`render.yaml` sets all of this up on Render: [create the private server](https://render.com/deploy?repo=https://github.com/imsuperkai401-oss/we-got-this-team/tree/claude/aniq-backend). It uses the free plan, which has no permanent storage. For accounts and friends, add a free Postgres database: [docs/DATABASE.md](docs/DATABASE.md).

## Deploy

Any host that runs one Node process with a persistent disk and WebSocket support, behind HTTPS. Install and build with `npm ci && npm run build`, start with `node apps/server/src/main.ts`, set `NODE_ENV=production`, and keep `ANIQ_DB` on the disk. The server finds the built web app by itself; `ANIQ_WEB_ROOT` overrides it. Run one instance only. Settings are in `.env.example`; a `Dockerfile` is included.

```bash
docker build -t aniq . && docker run -p 8787:8787 -v aniq-data:/data aniq
```

**One instance only.** Live rooms, the queue and command deduplication are in memory. A restart ends live matches without a result; guests, progress and finished matches survive. Running several instances would need routing by room code, a shared queue, and a shared database in place of SQLite.
