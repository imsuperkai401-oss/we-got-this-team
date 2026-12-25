# Permanent database

Accounts, friends and statistics must survive a deploy. Render's free plan wipes its disk on every deploy, so they are kept in Postgres. Without a database the game works exactly as before: guests only, with progress saved in each browser, and the Account page says accounts are off.

## Which one

**Neon, free plan.** Any standard Postgres works, because the server uses nothing special.

| Option | Why, or why not |
|---|---|
| **Neon free** | Does not expire. Sleeps when idle and wakes by itself in about a second. |
| Render free Postgres | [Expires after 30 days](https://render.com/changelog/free-postgresql-instances-now-expire-after-30-days-previously-90) and is then deleted. |
| Supabase free | Reported to [pause after a week without use](https://neon.com/guides/neon-vs-supabase-free-plan) until someone wakes it by hand (that page is Neon's own). |
| Turso | SQLite, but the server would depend on one company. |

These facts came from web searches in December 2026; the Neon pages could not be opened directly. Check [the current free limits](https://neon.com/faqs/free-plan-limits-and-quotas) when signing up.

## Set it up (about five minutes)

1. Create a free account at neon.com and make a project. Pick the region closest to the Render server.
2. Press **Connect** and copy the connection string. It starts with `postgresql://`. Treat it like a password: never put it in a chat, an issue or a file in this repository.
3. In Render, open the **aniq** service, then **Environment**, then **Add Environment Variable**. Key `DATABASE_URL`, value the connection string. Save; Render redeploys.
4. Open the game, then Profile, then Account. If it offers **Make account**, it works. Render's log says `Permanent storage connected`.

Tables are created at the first start. There is nothing to run by hand.

## How it works

- SQLite on the server's disk stays the fast working copy. Triggers note every lasting change in the same transaction, in the `outbox` table. The notes are sent to Postgres about once a second and kept until Postgres confirms.
- Everything is stored in one Postgres table, `aniq_rows(tbl, key, data, origin, rev, at)`. At start the server loads it all, except match reviews, which are fetched when someone opens one.
- Sign-up, usernames, passwords, recovery and sign-ins are only confirmed once Postgres has them. If it is unreachable they fail with `storage_unreachable`, and matches go on.
- During a deploy, old and new server overlap. For five minutes after a start the server also reads what the other one wrote.
- When nothing changes, the server does not touch the database, so it can sleep.
- If the server is killed (not stopped normally), up to about the last second of match results can be lost.

Run one server. Two at once is only supported for a deploy.

## Tools

Each needs `DATABASE_URL` in the environment, except `rollback`.

```bash
npm run db -- check
```

```bash
npm run db -- backup aniq-backup.ndjson
```

```bash
npm run db -- restore aniq-backup.ndjson
```

`check` shows what is stored and its size. `restore` only writes to an empty database, which is also how to move to another provider. A backup holds password hashes and session hashes: keep it private.

## Migrations and rollback

The SQLite schema is versioned in `apps/server/src/schema.ts` (`PRAGMA user_version`). Version 4 adds accounts, friends, statistics and the ranked tables. An existing file is copied to `<file>.v3.bak` before it is changed. Earlier matches count towards statistics, rivalries and Anime IQ, as far as they were recorded; the bonus for speed was not, so it starts at zero.

To go back to a version before accounts:

- **On Render:** use Render's Rollback to an earlier deploy. The old code ignores Postgres and everything in it is kept. Players signed in to an account appear as new guests until the newer version returns. What they play meanwhile stays with that guest, and can be added to the account when signing in.
- **On your own disk:** stop the server, then run the command below, then start the old version. A copy with accounts stays beside it as `.v4.bak`.

```bash
npm run db -- rollback data/aniq.sqlite
```

A server with its own permanent disk can offer accounts without Postgres by setting `ANIQ_LOCAL_ACCOUNTS=1`. Never do that on a free host.
