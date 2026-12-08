CREATE TABLE IF NOT EXISTS weeks (
  id TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,
  state_json TEXT NOT NULL,
  version INTEGER NOT NULL,
  epoch INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);
-- Additive migration for existing installations; leaves forecasts untouched.
CREATE TABLE IF NOT EXISTS trade_ledgers (
  week_id TEXT PRIMARY KEY REFERENCES weeks(id),
  state_json TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0)
);
