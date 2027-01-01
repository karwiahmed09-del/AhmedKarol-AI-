-- Seed the source tracker so monitoring shows every configured collector
-- before its first scheduled run, rather than returning an empty source list.
INSERT OR IGNORE INTO global_source_sync_state (source) VALUES
  ('TED'),
  ('PNCP'),
  ('WORLDBANK'),
  ('HAICOP'),
  ('BOAMP'),
  ('CanadaBuys'),
  ('CanadaBuys Awards'),
  ('UK Find a Tender'),
  ('UK Contracts Finder');
