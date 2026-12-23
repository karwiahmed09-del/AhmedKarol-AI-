-- Private platform administration and authenticated procurement synchronization.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create table if not exists private.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists private.runtime_secrets (
  name text primary key,
  secret text not null,
  created_at timestamptz not null default now()
);
revoke all on all tables in schema private from public, anon, authenticated;
grant select on private.platform_admins, private.runtime_secrets to service_role;

insert into private.platform_admins(user_id)
values ('a50f2489-318a-463e-bc5a-155d34a331eb')
on conflict (user_id) do nothing;

insert into private.runtime_secrets(name, secret)
values ('sync_api', encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (name) do nothing;

create index if not exists alert_events_opportunity_id_idx on public.alert_events(opportunity_id);
create index if not exists alert_events_organization_id_idx on public.alert_events(organization_id);
create index if not exists company_profiles_created_by_idx on public.company_profiles(created_by);
create index if not exists organization_members_user_id_idx on public.organization_members(user_id);
create index if not exists organizations_created_by_idx on public.organizations(created_by);
create index if not exists saved_searches_created_by_idx on public.saved_searches(created_by);
create index if not exists subscriptions_plan_code_idx on public.subscriptions(plan_code);

select cron.unschedule(jobid) from cron.job where jobname = 'bidlens-ai-global-sync';
select cron.schedule(
  'bidlens-ai-global-sync',
  '15 */6 * * *',
  $job$
  select net.http_post(
    url := 'https://kqnlpbqmlxwcjvaqujic.supabase.co/functions/v1/bidlens-api?action=sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-bidlens-sync-secret', (select secret from private.runtime_secrets where name = 'sync_api')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $job$
);
