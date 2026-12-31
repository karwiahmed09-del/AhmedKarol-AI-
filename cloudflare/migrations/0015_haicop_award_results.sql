-- Verified public HAICOP award results, one row per published result/lot.
CREATE TABLE IF NOT EXISTS haicop_award_results (
  result_id TEXT PRIMARY KEY,
  tender_source_id TEXT NOT NULL,
  lot_title TEXT,
  tender_title TEXT,
  buyer TEXT,
  result_category TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('awarded','unsuccessful','cancelled','unknown')),
  publication_date TEXT,
  amount_ht TEXT,
  amount_ttc TEXT,
  currency TEXT,
  awardee TEXT,
  reason TEXT,
  source_url TEXT NOT NULL,
  verified_at TEXT NOT NULL,
  FOREIGN KEY (tender_source_id) REFERENCES opportunities(source_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS haicop_award_results_tender_idx
  ON haicop_award_results(tender_source_id, publication_date DESC);
CREATE INDEX IF NOT EXISTS haicop_award_results_outcome_idx
  ON haicop_award_results(outcome, publication_date DESC);

CREATE TABLE IF NOT EXISTS haicop_results_sync_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  next_offset INTEGER NOT NULL DEFAULT 0 CHECK (next_offset >= 0),
  total_available INTEGER NOT NULL DEFAULT 0 CHECK (total_available >= 0),
  last_run_at TEXT,
  last_status TEXT NOT NULL DEFAULT 'never',
  last_error TEXT,
  lock_until TEXT
);
INSERT OR IGNORE INTO haicop_results_sync_state(id) VALUES (1);
