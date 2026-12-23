-- Idempotent alert delivery keys: one notification per user/search/opportunity pair.
alter table public.alert_events
  add column if not exists match_key text;

update public.alert_events
set match_key = 'legacy:' || id::text
where match_key is null;

alter table public.alert_events
  alter column match_key set not null;

create unique index if not exists alert_events_user_match_key_uidx
  on public.alert_events(user_id, match_key);
