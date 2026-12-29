-- vey99n-xp: one row holds the whole tracker state (js/xp.js state object as JSON).
CREATE TABLE IF NOT EXISTS xp_state (
  id TEXT PRIMARY KEY,
  state_json TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
