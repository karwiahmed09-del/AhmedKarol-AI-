-- Track official detail-page checks separately from catalogue verification so
-- historical rows can be enriched incrementally without repeated requests.
ALTER TABLE haicop_award_results ADD COLUMN detail_checked_at TEXT;
CREATE INDEX IF NOT EXISTS haicop_award_results_detail_backfill_idx
  ON haicop_award_results(detail_checked_at, outcome, publication_date DESC);
