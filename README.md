# AniQ: systems

Real-time, picture-only anime quiz. This repository holds the server, shared contract, client adapter, search, content tools and tests. The production web app is built separately and belongs in `apps/web`.

**There are 0 playable pictures.** No authorised artwork has been supplied. Development uses neutral grey images labelled TEST FIXTURE, which never count as content.

## Run

Needs Node 22.18 or newer.

```bash
npm install
```

```bash
npm run start:fixtures
```

This serves http://localhost:8787 with test fixtures. `npm start` runs without them (real packs only). There is no build step.

| Command | What it does |
|---|---|
| `npm run check` | Type check, tests, content validation |
| `npm run test:browser` | Two-browser harness (needs Playwright with Chromium) |
| `npm run transcript` | Re-records the two-player transcript and example events |
| `npm run content:ingest`, `content:validate`, `content:stats`, `content:contact-sheet` | See `content/packs/README.md` |
| `npm run export` | Portable `aniq-source.tar.gz` |

## Layout

| Path | Contents |
|---|---|
| `packages/contracts` | The v1 contract (unchanged), HTTP extensions, runtime validators |
| `packages/client` | `createAniqClient`, plus `fixtures/events.json` with one real message per phase |
| `packages/search` | `search(catalogue, query, limit = 5)` |
| `packages/rules` | Scoring, stage timing, stake limit: the same code the server settles with |
| `apps/server` | HTTP, WebSocket, rooms, matchmaking, SQLite |
| `content` | Title catalogue, picture packs, tools |
| `docs` | `CONTRACT-NOTES.md` (read this first), recorded transcript |

## Frontend integration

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

## Deploy

Any host that runs one Node process with a persistent disk and WebSocket support, behind HTTPS. Build the frontend, point `ANIQ_WEB_ROOT` at it, and keep `ANIQ_DB` on the disk. Settings are in `.env.example`; a `Dockerfile` is included.

```bash
docker build -t aniq . && docker run -p 8787:8787 -v aniq-data:/data aniq
```

**One instance only.** Live rooms, the queue and command deduplication are in memory. A restart ends live matches without a result; guests, progress and finished matches survive. Running several instances would need routing by room code, a shared queue, and a shared database in place of SQLite.
