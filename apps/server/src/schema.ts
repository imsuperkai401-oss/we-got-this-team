// The database, one step per version. Steps only add things, so an older server's data always carries over.
/** Fills the match facts that friends, rivalries and statistics use from the history kept by earlier versions. */
export const factsFromHistory = `
  INSERT OR IGNORE INTO facts(player, match, finished, mode, vs, rival, rival_name, result, score, rival_score, answered, correct, ms, fastest, xp)
  SELECT player, match, finished, json_extract(entry,'$.mode'), CASE WHEN json_extract(entry,'$.rival.bot') THEN 'bot' ELSE 'human' END,
    CASE WHEN json_extract(entry,'$.rival.bot') THEN NULL ELSE json_extract(entry,'$.rival.id') END, json_extract(entry,'$.rival.name'), json_extract(entry,'$.result'),
    json_extract(entry,'$.score'), json_extract(entry,'$.rival.score'), json_extract(entry,'$.answered'), json_extract(entry,'$.correct'),
    COALESCE(json_extract(entry,'$.averageMs') * json_extract(entry,'$.correct'), 0), json_extract(entry,'$.fastestMs'), json_extract(entry,'$.xp') FROM history`
export const migrations = [`
  CREATE TABLE players(id TEXT PRIMARY KEY, name TEXT NOT NULL, avatar TEXT NOT NULL, tower INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL) STRICT;
  CREATE TABLE sessions(token TEXT PRIMARY KEY, player TEXT NOT NULL REFERENCES players(id), created INTEGER NOT NULL) STRICT;
  CREATE TABLE links(code TEXT PRIMARY KEY, player TEXT NOT NULL REFERENCES players(id), expires INTEGER NOT NULL) STRICT;
  CREATE TABLE matches(id TEXT PRIMARY KEY, finished INTEGER NOT NULL, contest INTEGER NOT NULL, review TEXT NOT NULL) STRICT;
  CREATE TABLE match_players(match TEXT NOT NULL, player TEXT NOT NULL, finished INTEGER NOT NULL, frames TEXT NOT NULL, PRIMARY KEY(match, player)) STRICT;
  CREATE INDEX match_players_recent ON match_players(player, finished DESC);
  CREATE TABLE attempts(
    seq INTEGER PRIMARY KEY, player TEXT NOT NULL, instance TEXT NOT NULL, match TEXT NOT NULL, question TEXT NOT NULL,
    target TEXT NOT NULL, subject TEXT NOT NULL, anime TEXT NOT NULL, category TEXT NOT NULL, format TEXT NOT NULL, tier TEXT NOT NULL,
    result TEXT NOT NULL, elapsed INTEGER, stage INTEGER, frames TEXT NOT NULL, known INTEGER NOT NULL, at INTEGER NOT NULL,
    UNIQUE(player, instance)) STRICT;
  CREATE TABLE misses(player TEXT NOT NULL, target TEXT NOT NULL, subject TEXT NOT NULL, match TEXT NOT NULL, frames TEXT NOT NULL,
    solves INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY(player, target, subject)) STRICT;
  CREATE TABLE exclusions(player TEXT NOT NULL, item TEXT NOT NULL, PRIMARY KEY(player, item)) STRICT;
  CREATE TABLE presets(player TEXT NOT NULL, name TEXT NOT NULL, rules TEXT NOT NULL, PRIMARY KEY(player, name)) STRICT;
  CREATE TABLE daily(player TEXT NOT NULL, date TEXT NOT NULL, version TEXT NOT NULL, match TEXT NOT NULL, PRIMARY KEY(player, date, version)) STRICT;
  CREATE TABLE reports(id INTEGER PRIMARY KEY, player TEXT NOT NULL, question TEXT NOT NULL, reason TEXT NOT NULL, note TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
  CREATE TABLE presentations(id INTEGER PRIMARY KEY, player TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
`, `
  CREATE TABLE profiles(player TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;
  CREATE TABLE history(player TEXT NOT NULL, match TEXT NOT NULL, finished INTEGER NOT NULL, entry TEXT NOT NULL, rewards TEXT, PRIMARY KEY(player, match)) STRICT;
  CREATE INDEX history_recent ON history(player, finished DESC);
  CREATE INDEX attempts_match ON attempts(player, match);
  CREATE INDEX attempts_question ON attempts(question, result);
`, `
  ALTER TABLE attempts ADD COLUMN wrongs INTEGER;
  ALTER TABLE attempts ADD COLUMN mode TEXT;
  ALTER TABLE attempts ADD COLUMN duration INTEGER;
  ALTER TABLE attempts ADD COLUMN reliable INTEGER NOT NULL DEFAULT 1;
`, `
  ALTER TABLE sessions ADD COLUMN seen INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sessions ADD COLUMN device TEXT NOT NULL DEFAULT '';
  ALTER TABLE attempts ADD COLUMN vs TEXT;
  ALTER TABLE attempts ADD COLUMN speed INTEGER;
  ALTER TABLE attempts ADD COLUMN score REAL;
  ALTER TABLE attempts ADD COLUMN genres TEXT;
  ALTER TABLE attempts ADD COLUMN stages INTEGER;
  ALTER TABLE attempts ADD COLUMN choices INTEGER;
  CREATE TABLE accounts(player TEXT PRIMARY KEY REFERENCES players(id), username TEXT NOT NULL UNIQUE, password TEXT NOT NULL, recovery TEXT NOT NULL, settings TEXT NOT NULL, created INTEGER NOT NULL) STRICT;
  CREATE TABLE gone(id TEXT PRIMARY KEY, into_player TEXT, at INTEGER NOT NULL) STRICT;
  CREATE TABLE facts(player TEXT NOT NULL, match TEXT NOT NULL, finished INTEGER NOT NULL, mode TEXT NOT NULL, difficulty TEXT, vs TEXT NOT NULL, rival TEXT, rival_name TEXT,
    result TEXT NOT NULL, score INTEGER NOT NULL, rival_score INTEGER, answered INTEGER NOT NULL, correct INTEGER NOT NULL, ms INTEGER NOT NULL, fastest INTEGER,
    speed INTEGER, run INTEGER, xp INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(player, match)) STRICT;
  CREATE INDEX facts_recent ON facts(player, finished DESC, match DESC);
  CREATE INDEX facts_rival ON facts(player, rival, finished DESC);
  CREATE TABLE friends(a TEXT NOT NULL, b TEXT NOT NULL, since INTEGER NOT NULL, PRIMARY KEY(a, b), CHECK(a < b)) STRICT;
  CREATE INDEX friends_b ON friends(b);
  CREATE TABLE friend_requests(sender TEXT NOT NULL, target TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(sender, target)) STRICT;
  CREATE INDEX friend_requests_target ON friend_requests(target, state);
  CREATE TABLE blocks(player TEXT NOT NULL, target TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(player, target)) STRICT;
  CREATE TABLE seasons(id TEXT PRIMARY KEY, name TEXT NOT NULL, starts INTEGER NOT NULL, ends INTEGER NOT NULL, state TEXT NOT NULL) STRICT;
  CREATE TABLE ratings(player TEXT NOT NULL, season TEXT NOT NULL, rating REAL NOT NULL, deviation REAL NOT NULL, volatility REAL NOT NULL, placed INTEGER NOT NULL DEFAULT 0,
    tier TEXT NOT NULL DEFAULT 'unranked', peak REAL NOT NULL, wins INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0, draws INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL, PRIMARY KEY(player, season)) STRICT;
  CREATE INDEX ratings_board ON ratings(season, rating DESC, player);
  CREATE TABLE rating_history(player TEXT NOT NULL, season TEXT NOT NULL, match TEXT NOT NULL, at INTEGER NOT NULL, before REAL NOT NULL, after REAL NOT NULL, deviation REAL NOT NULL, PRIMARY KEY(player, match)) STRICT;
  CREATE TABLE outbox(seq INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, key TEXT NOT NULL, UNIQUE(tbl, key)) STRICT;
  ${factsFromHistory};
  UPDATE attempts SET vs=(SELECT f.vs FROM facts f WHERE f.player=attempts.player AND f.match=attempts.match);
`]
/** Undoes the step with the same place in `migrations`. Only the newest step can be undone; earlier servers never had more to lose. */
export const rollbacks: Record<number, string> = {
  4: `
  DROP TABLE outbox; DROP TABLE rating_history; DROP TABLE ratings; DROP TABLE seasons; DROP TABLE blocks; DROP TABLE friend_requests; DROP TABLE friends; DROP TABLE facts; DROP TABLE gone; DROP TABLE accounts;
  ALTER TABLE attempts DROP COLUMN choices; ALTER TABLE attempts DROP COLUMN stages; ALTER TABLE attempts DROP COLUMN genres; ALTER TABLE attempts DROP COLUMN score; ALTER TABLE attempts DROP COLUMN speed; ALTER TABLE attempts DROP COLUMN vs;
  ALTER TABLE sessions DROP COLUMN device; ALTER TABLE sessions DROP COLUMN seen;`
}
/** Tables copied to the permanent database: their key, and the column that restores their order. Reports, link codes and diagnostics stay local. */
export const lasting: Record<string, { key: string[]; order?: string; /** Fetched one at a time when someone opens it, not at start. */ lazy?: true }> = {
  players: { key: ['id'], order: 'created' }, sessions: { key: ['token'], order: 'created' }, accounts: { key: ['player'], order: 'created' }, gone: { key: ['id'] },
  matches: { key: ['id'], lazy: true }, match_players: { key: ['match', 'player'], order: 'finished' }, attempts: { key: ['player', 'instance'], order: 'at' },
  misses: { key: ['player', 'target', 'subject'], order: 'at' }, exclusions: { key: ['player', 'item'] }, presets: { key: ['player', 'name'] }, daily: { key: ['player', 'date', 'version'] },
  profiles: { key: ['player'] }, history: { key: ['player', 'match'], order: 'finished' }, facts: { key: ['player', 'match'], order: 'finished' },
  friends: { key: ['a', 'b'] }, friend_requests: { key: ['sender', 'target'] }, blocks: { key: ['player', 'target'] },
  seasons: { key: ['id'] }, ratings: { key: ['player', 'season'] }, rating_history: { key: ['player', 'match'], order: 'at' }
}
