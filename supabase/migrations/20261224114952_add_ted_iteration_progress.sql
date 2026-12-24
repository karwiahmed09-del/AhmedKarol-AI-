alter table public.sync_control
  add column if not exists ted_iteration_query text,
  add column if not exists ted_iteration_next_token text,
  add column if not exists ted_iteration_started_at timestamptz,
  add column if not exists ted_iteration_pages_processed integer not null default 0,
  add column if not exists ted_iteration_total_notices integer;
