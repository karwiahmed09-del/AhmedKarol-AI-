ALTER TABLE haicop_sync_state ADD COLUMN next_offset INTEGER NOT NULL DEFAULT 0;
ALTER TABLE haicop_sync_state ADD COLUMN cycle_started_at TEXT;
ALTER TABLE haicop_sync_state ADD COLUMN cycle_pages_processed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE haicop_sync_state ADD COLUMN cycle_notices_processed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE haicop_sync_state ADD COLUMN last_cycle_completed_at TEXT;
