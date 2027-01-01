CREATE TABLE IF NOT EXISTS global_source_sync_state (
  source TEXT PRIMARY KEY,
  cursor TEXT,
  page_number INTEGER NOT NULL DEFAULT 1,
  window_start TEXT,
  window_end TEXT,
  lock_until TEXT,
  last_started_at TEXT,
  last_finished_at TEXT,
  last_status TEXT NOT NULL DEFAULT 'never',
  last_error TEXT,
  last_imported INTEGER NOT NULL DEFAULT 0 CHECK (last_imported >= 0),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
