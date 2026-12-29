-- vey99n-xp: archived revisions of xp_state, kept to the last 50 per id.
CREATE TABLE IF NOT EXISTS xp_state_history (
  id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  state_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (id, rev)
);
