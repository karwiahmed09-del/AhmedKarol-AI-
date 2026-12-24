alter table public.sync_control
  add column if not exists ted_page_query text,
  add column if not exists ted_page_number integer not null default 1,
  add column if not exists ted_page_window_index integer not null default 1,
  add column if not exists ted_page_window_total integer,
  add column if not exists ted_page_pages_processed integer not null default 0,
  add column if not exists ted_page_cycle_processed integer not null default 0,
  add column if not exists ted_page_cycle_expected integer not null default 0,
  add column if not exists ted_page_cycle_started_at timestamptz;
