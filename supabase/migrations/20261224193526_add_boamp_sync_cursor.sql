alter table public.sync_control
  add column if not exists boamp_page_offset integer not null default 0,
  add column if not exists boamp_window_from date,
  add column if not exists boamp_window_to date,
  add column if not exists boamp_total_count integer not null default 0;

alter table public.sync_control
  add constraint sync_control_boamp_page_offset_nonnegative
    check (boamp_page_offset >= 0),
  add constraint sync_control_boamp_total_count_nonnegative
    check (boamp_total_count >= 0);
