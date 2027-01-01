-- Normalize the award-results table on databases where the earlier migration
-- was already applied with an invalid FK to opportunities(source_id). Keep
-- detail_checked_at and all collected evidence while removing that FK.
DROP TABLE IF EXISTS haicop_award_results_rebuild;
CREATE TABLE haicop_award_results_rebuild (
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
  detail_checked_at TEXT
);
INSERT INTO haicop_award_results_rebuild
  (result_id,tender_source_id,lot_title,tender_title,buyer,result_category,outcome,publication_date,
   amount_ht,amount_ttc,currency,awardee,reason,source_url,verified_at,detail_checked_at)
SELECT result_id,tender_source_id,lot_title,tender_title,buyer,result_category,outcome,publication_date,
       amount_ht,amount_ttc,currency,awardee,reason,source_url,verified_at,detail_checked_at
FROM haicop_award_results;
DROP TABLE haicop_award_results;
ALTER TABLE haicop_award_results_rebuild RENAME TO haicop_award_results;
CREATE INDEX IF NOT EXISTS haicop_award_results_tender_idx
  ON haicop_award_results(tender_source_id, publication_date DESC);
CREATE INDEX IF NOT EXISTS haicop_award_results_outcome_idx
  ON haicop_award_results(outcome, publication_date DESC);
CREATE INDEX IF NOT EXISTS haicop_award_results_detail_backfill_idx
  ON haicop_award_results(detail_checked_at, outcome, publication_date DESC);
