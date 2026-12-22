CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL,
  name TEXT NOT NULL,
  country TEXT,
  ip_hash TEXT NOT NULL,
  question_ids TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  correct INTEGER,
  total INTEGER,
  avg_ms INTEGER
);
CREATE INDEX IF NOT EXISTS games_board ON games (correct DESC, avg_ms ASC) WHERE finished_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS games_player ON games (player_id, finished_at);
CREATE INDEX IF NOT EXISTS games_ip ON games (ip_hash, created_at);
CREATE TABLE IF NOT EXISTS answers (
  game_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  choice INTEGER,
  correct INTEGER NOT NULL,
  ms INTEGER,
  at INTEGER NOT NULL,
  PRIMARY KEY (game_id, idx)
);
CREATE TABLE IF NOT EXISTS mints (
  ip_hash TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS mints_ip ON mints (ip_hash, at);
CREATE INDEX IF NOT EXISTS mints_at ON mints (at);
