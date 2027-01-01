-- Keep awarded contract values and suppliers separate from tender estimates.
ALTER TABLE opportunities ADD COLUMN awardee TEXT;
ALTER TABLE opportunities ADD COLUMN award_amount TEXT;
ALTER TABLE opportunities ADD COLUMN award_currency TEXT;

CREATE INDEX IF NOT EXISTS opportunities_awardee_idx
  ON opportunities(awardee)
  WHERE awardee IS NOT NULL AND awardee <> '';
