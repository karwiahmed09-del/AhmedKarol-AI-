-- Support status-filtered tender listings ordered by publication date.
-- This index avoids scanning the full opportunities table for the default open view.
CREATE INDEX IF NOT EXISTS idx_opportunities_status_published
ON opportunities(status, published_at DESC, id DESC);
