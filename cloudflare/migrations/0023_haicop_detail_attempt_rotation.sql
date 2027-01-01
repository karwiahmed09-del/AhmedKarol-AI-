-- Track attempted detail rows so a failing page cannot monopolize the
-- small hourly backfill batch and starve older HAICOP awards.
ALTER TABLE haicop_award_results ADD COLUMN detail_attempted_at TEXT;
ALTER TABLE haicop_award_results ADD COLUMN detail_attempt_count INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS haicop_award_results_detail_attempt_rotation_idx
  ON haicop_award_results(detail_checked_at, detail_attempted_at, outcome, publication_date DESC);
