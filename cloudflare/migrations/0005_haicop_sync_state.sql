CREATE TABLE IF NOT EXISTS haicop_sync_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  lock_until TEXT,
  last_started_at TEXT,
  last_finished_at TEXT,
  last_sync_at TEXT,
  last_status TEXT NOT NULL DEFAULT 'never',
  last_error TEXT,
  pages_processed INTEGER NOT NULL DEFAULT 0,
  notices_processed INTEGER NOT NULL DEFAULT 0,
  total_available INTEGER
);
