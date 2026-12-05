CREATE TABLE IF NOT EXISTS weeks (
  id TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,
  state_json TEXT NOT NULL,
  version INTEGER NOT NULL,
  epoch INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);
