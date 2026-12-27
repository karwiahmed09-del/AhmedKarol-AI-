CREATE TABLE IF NOT EXISTS ted_sync_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  windows_json TEXT,
  window_index INTEGER NOT NULL DEFAULT 1,
  page_number INTEGER NOT NULL DEFAULT 1,
  window_total INTEGER,
  cycle_started_at TEXT,
  pages_processed INTEGER NOT NULL DEFAULT 0,
  notices_processed INTEGER NOT NULL DEFAULT 0,
  expected_notices INTEGER NOT NULL DEFAULT 0,
  lock_until TEXT,
  last_started_at TEXT,
  last_finished_at TEXT,
  last_cycle_completed_at TEXT,
  last_status TEXT NOT NULL DEFAULT 'never',
  last_error TEXT
);
INSERT OR IGNORE INTO ted_sync_state (id) VALUES (1);
