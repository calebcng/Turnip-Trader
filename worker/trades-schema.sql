-- Additive migration for existing installations; leaves forecasts untouched.
CREATE TABLE IF NOT EXISTS trade_ledgers (
  week_id TEXT PRIMARY KEY REFERENCES weeks(id),
  state_json TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0)
);
