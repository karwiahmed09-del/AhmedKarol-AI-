-- Older preview databases created haicop_award_results with a foreign key to
-- opportunities(source_id), which is not a unique parent key (the real key is
-- (source, source_id)). Remove that invalid constraint before updating the
-- opportunities parent table below. Preserve every imported result.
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
  verified_at TEXT NOT NULL
);
INSERT INTO haicop_award_results_rebuild
  (result_id,tender_source_id,lot_title,tender_title,buyer,result_category,outcome,publication_date,
   amount_ht,amount_ttc,currency,awardee,reason,source_url,verified_at)
SELECT result_id,tender_source_id,lot_title,tender_title,buyer,result_category,outcome,publication_date,
       amount_ht,amount_ttc,currency,awardee,reason,source_url,verified_at
FROM haicop_award_results;
DROP TABLE haicop_award_results;
ALTER TABLE haicop_award_results_rebuild RENAME TO haicop_award_results;
CREATE INDEX IF NOT EXISTS haicop_award_results_tender_idx
  ON haicop_award_results(tender_source_id, publication_date DESC);
CREATE INDEX IF NOT EXISTS haicop_award_results_outcome_idx
  ON haicop_award_results(outcome, publication_date DESC);

-- Consolidate the legacy "World Bank" alias into the canonical WORLDBANK source.
-- Preserve richer legacy fields and reattach learned observations before removing duplicate rows.

UPDATE opportunities AS canonical
SET
  buyer = COALESCE(NULLIF(canonical.buyer, ''), (
    SELECT NULLIF(legacy.buyer, '') FROM opportunities legacy
    WHERE legacy.source = 'World Bank' AND legacy.source_id = canonical.source_id
  )),
  category = COALESCE(NULLIF(canonical.category, ''), (
    SELECT NULLIF(legacy.category, '') FROM opportunities legacy
    WHERE legacy.source = 'World Bank' AND legacy.source_id = canonical.source_id
  )),
  region = COALESCE(NULLIF(canonical.region, ''), (
    SELECT NULLIF(legacy.region, '') FROM opportunities legacy
    WHERE legacy.source = 'World Bank' AND legacy.source_id = canonical.source_id
  )),
  estimated_value = COALESCE(NULLIF(canonical.estimated_value, ''), (
    SELECT NULLIF(legacy.estimated_value, '') FROM opportunities legacy
    WHERE legacy.source = 'World Bank' AND legacy.source_id = canonical.source_id
  )),
  summary = COALESCE(NULLIF(canonical.summary, ''), (
    SELECT NULLIF(legacy.summary, '') FROM opportunities legacy
    WHERE legacy.source = 'World Bank' AND legacy.source_id = canonical.source_id
  ))
WHERE canonical.source = 'WORLDBANK'
  AND EXISTS (
    SELECT 1 FROM opportunities legacy
    WHERE legacy.source = 'World Bank' AND legacy.source_id = canonical.source_id
  );

UPDATE intelligence_observations
SET opportunity_id = (
  SELECT canonical.id
  FROM opportunities legacy
  JOIN opportunities canonical ON canonical.source = 'WORLDBANK'
    AND canonical.source_id = legacy.source_id
  WHERE legacy.id = intelligence_observations.opportunity_id
)
WHERE opportunity_id IN (
  SELECT legacy.id FROM opportunities legacy
  JOIN opportunities canonical ON canonical.source = 'WORLDBANK'
    AND canonical.source_id = legacy.source_id
  WHERE legacy.source = 'World Bank'
);

UPDATE intelligence_observations
SET source = 'WORLDBANK'
WHERE source = 'World Bank';

DELETE FROM opportunities
WHERE source = 'World Bank'
  AND EXISTS (
    SELECT 1 FROM opportunities canonical
    WHERE canonical.source = 'WORLDBANK'
      AND canonical.source_id = opportunities.source_id
  );

UPDATE opportunities SET source = 'WORLDBANK' WHERE source = 'World Bank';
