CREATE TABLE IF NOT EXISTS worldbank_sync_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  sync_date TEXT NOT NULL,
  next_offset INTEGER NOT NULL DEFAULT 0 CHECK (next_offset >= 0),
  lock_until TEXT,
  last_started_at TEXT,
  last_finished_at TEXT,
  last_status TEXT NOT NULL DEFAULT 'never',
  last_error TEXT,
  pages_processed INTEGER NOT NULL DEFAULT 0,
  notices_processed INTEGER NOT NULL DEFAULT 0
);
