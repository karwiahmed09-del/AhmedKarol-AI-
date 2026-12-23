-- Supabase-managed persistent ingestion and six-hour schedule support.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create table if not exists public.sync_control (
  id boolean primary key default true check (id),
  last_started_at timestamptz not null default '2000-01-01T00:00:00Z',
  last_finished_at timestamptz,
  last_status text not null default 'never',
  last_error text,
  updated_at timestamptz not null default now()
);

insert into public.sync_control(id,last_started_at,last_status)
values (true,'2000-01-01T00:00:00Z','never')
on conflict (id) do nothing;

alter table public.sync_control enable row level security;
revoke all on public.sync_control from anon, authenticated;
