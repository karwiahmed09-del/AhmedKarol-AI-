-- Remove the legacy prefix index: the newer index also includes the
-- deterministic id tie-breaker and is selected by the live default search plan.
-- Keeping both indexes duplicates storage and index maintenance on every ingest.
DROP INDEX IF EXISTS opportunities_status_published_idx;
