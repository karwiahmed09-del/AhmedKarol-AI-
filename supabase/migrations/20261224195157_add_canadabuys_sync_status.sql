alter table public.sync_control
  add column if not exists canadabuys_last_started_at timestamptz,
  add column if not exists canadabuys_last_finished_at timestamptz,
  add column if not exists canadabuys_last_status text,
  add column if not exists canadabuys_last_error text,
  add column if not exists canadabuys_last_imported integer not null default 0;

alter table public.sync_control
  add constraint sync_control_canadabuys_last_imported_nonnegative
    check (canadabuys_last_imported >= 0);
