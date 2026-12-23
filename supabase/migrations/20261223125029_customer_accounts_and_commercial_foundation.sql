-- BidLens AI commercial foundation: customer identity, organizations, saved searches and alerts.
-- Additive migration: preserves the existing public procurement index and sync state.

create table if not exists public.user_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_bid_lens_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.user_profiles (id, full_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_bid_lens on auth.users;
create trigger on_auth_user_created_bid_lens
after insert on auth.users
for each row execute function public.handle_new_bid_lens_user();

create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 160),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.organization_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','admin','member')),
  created_at timestamptz not null default now(),
  unique (organization_id, user_id)
);

create or replace function public.is_bid_lens_org_member(target_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = target_org and m.user_id = auth.uid()
  );
$$;

create or replace function public.is_bid_lens_org_admin(target_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = target_org
      and m.user_id = auth.uid()
      and m.role in ('owner','admin')
  );
$$;

create or replace function public.is_bid_lens_org_creator(target_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select exists (
    select 1 from public.organizations o
    where o.id = target_org and o.created_by = auth.uid()
  );
$function$;

grant execute on function public.is_bid_lens_org_member(uuid) to authenticated;
grant execute on function public.is_bid_lens_org_admin(uuid) to authenticated;
grant execute on function public.is_bid_lens_org_creator(uuid) to authenticated;

alter table public.company_profiles
  add column if not exists organization_id uuid references public.organizations(id) on delete cascade,
  add column if not exists created_by uuid references auth.users(id) on delete set null;

create index if not exists company_profiles_org_idx
  on public.company_profiles(organization_id);

create table if not exists public.saved_searches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 120),
  query text not null default '',
  region text not null default '',
  filters jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists saved_searches_org_active_idx
  on public.saved_searches(organization_id, is_active);

create table if not exists public.notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email_enabled boolean not null default true,
  frequency text not null default 'daily'
    check (frequency in ('instant','daily','weekly','off')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.alert_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  opportunity_id bigint references public.opportunities(id) on delete set null,
  title text not null,
  body text not null default '',
  source_url text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists alert_events_user_unread_idx
  on public.alert_events(user_id, created_at desc) where read_at is null;

create table if not exists public.plan_catalog (
  code text primary key check (code in ('free','starter','professional','enterprise')),
  display_name text not null,
  monthly_price_usd numeric(10,2),
  features jsonb not null default '[]'::jsonb,
  is_public boolean not null default true
);

insert into public.plan_catalog(code, display_name, monthly_price_usd, features)
values
  ('free','Free',null,'["Public tender discovery","Basic saved searches"]'::jsonb),
  ('starter','Starter',null,'["Company workspace","Saved searches","Email alerts"]'::jsonb),
  ('professional','Professional',null,'["Advanced matching","Team workspace","Priority alerts"]'::jsonb),
  ('enterprise','Enterprise',null,'["Multiple teams","Custom workflows","Dedicated support"]'::jsonb)
on conflict (code) do nothing;

create table if not exists public.subscriptions (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  plan_code text not null default 'free' references public.plan_catalog(code),
  status text not null default 'trialing'
    check (status in ('trialing','incomplete','active','past_due','canceled','paused')),
  billing_provider text,
  provider_customer_id text,
  provider_subscription_id text,
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_profiles enable row level security;
alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.company_profiles enable row level security;
alter table public.saved_searches enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.alert_events enable row level security;
alter table public.plan_catalog enable row level security;
alter table public.subscriptions enable row level security;

drop policy if exists user_profiles_select_self on public.user_profiles;
create policy user_profiles_select_self on public.user_profiles
  for select to authenticated using (id = auth.uid());
drop policy if exists user_profiles_update_self on public.user_profiles;
create policy user_profiles_update_self on public.user_profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists organizations_select_member on public.organizations;
create policy organizations_select_member on public.organizations
  for select to authenticated using (public.is_bid_lens_org_member(id));
drop policy if exists organizations_insert_creator on public.organizations;
create policy organizations_insert_creator on public.organizations
  for insert to authenticated with check (created_by = auth.uid());
drop policy if exists organizations_update_admin on public.organizations;
create policy organizations_update_admin on public.organizations
  for update to authenticated using (public.is_bid_lens_org_admin(id))
  with check (public.is_bid_lens_org_admin(id));

drop policy if exists organization_members_select_member on public.organization_members;
create policy organization_members_select_member on public.organization_members
  for select to authenticated using (public.is_bid_lens_org_member(organization_id));
drop policy if exists organization_members_insert_initial_owner on public.organization_members;
create policy organization_members_insert_initial_owner on public.organization_members
  for insert to authenticated with check (
    user_id = auth.uid() and role = 'owner'
    and public.is_bid_lens_org_creator(organization_id)
  );
drop policy if exists organization_members_update_admin on public.organization_members;
create policy organization_members_update_admin on public.organization_members
  for update to authenticated using (
    public.is_bid_lens_org_admin(organization_id) and role <> 'owner'
  ) with check (
    public.is_bid_lens_org_admin(organization_id) and role in ('admin','member')
  );
drop policy if exists organization_members_delete_admin on public.organization_members;
create policy organization_members_delete_admin on public.organization_members
  for delete to authenticated using (
    public.is_bid_lens_org_admin(organization_id) and role <> 'owner'
  );

drop policy if exists company_profiles_select_org on public.company_profiles;
create policy company_profiles_select_org on public.company_profiles
  for select to authenticated using (
    organization_id is not null and public.is_bid_lens_org_member(organization_id)
  );
drop policy if exists company_profiles_insert_org on public.company_profiles;
create policy company_profiles_insert_org on public.company_profiles
  for insert to authenticated with check (
    organization_id is not null and created_by = auth.uid()
    and public.is_bid_lens_org_member(organization_id)
  );
drop policy if exists company_profiles_update_org on public.company_profiles;
create policy company_profiles_update_org on public.company_profiles
  for update to authenticated using (public.is_bid_lens_org_member(organization_id))
  with check (public.is_bid_lens_org_member(organization_id));
drop policy if exists company_profiles_delete_org on public.company_profiles;
create policy company_profiles_delete_org on public.company_profiles
  for delete to authenticated using (public.is_bid_lens_org_admin(organization_id));

drop policy if exists saved_searches_select_org on public.saved_searches;
create policy saved_searches_select_org on public.saved_searches
  for select to authenticated using (public.is_bid_lens_org_member(organization_id));
drop policy if exists saved_searches_insert_org on public.saved_searches;
create policy saved_searches_insert_org on public.saved_searches
  for insert to authenticated with check (
    created_by = auth.uid() and public.is_bid_lens_org_member(organization_id)
  );
drop policy if exists saved_searches_update_org on public.saved_searches;
create policy saved_searches_update_org on public.saved_searches
  for update to authenticated using (
    created_by = auth.uid() or public.is_bid_lens_org_admin(organization_id)
  ) with check (public.is_bid_lens_org_member(organization_id));
drop policy if exists saved_searches_delete_org on public.saved_searches;
create policy saved_searches_delete_org on public.saved_searches
  for delete to authenticated using (
    created_by = auth.uid() or public.is_bid_lens_org_admin(organization_id)
  );

drop policy if exists notification_preferences_self on public.notification_preferences;
create policy notification_preferences_self on public.notification_preferences
  for all to authenticated using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists alert_events_select_self on public.alert_events;
create policy alert_events_select_self on public.alert_events
  for select to authenticated using (
    user_id = auth.uid() and public.is_bid_lens_org_member(organization_id)
  );
drop policy if exists alert_events_update_self on public.alert_events;
create policy alert_events_update_self on public.alert_events
  for update to authenticated using (
    user_id = auth.uid() and public.is_bid_lens_org_member(organization_id)
  ) with check (
    user_id = auth.uid() and public.is_bid_lens_org_member(organization_id)
  );

drop policy if exists plan_catalog_public_read on public.plan_catalog;
create policy plan_catalog_public_read on public.plan_catalog
  for select to anon, authenticated using (is_public = true);

drop policy if exists subscriptions_select_org on public.subscriptions;
create policy subscriptions_select_org on public.subscriptions
  for select to authenticated using (public.is_bid_lens_org_member(organization_id));

revoke all on public.user_profiles, public.organizations, public.organization_members,
  public.saved_searches, public.notification_preferences, public.alert_events,
  public.plan_catalog, public.subscriptions from anon;
grant select, update on public.user_profiles to authenticated;
grant select, insert, update on public.organizations to authenticated;
grant select, insert, update, delete on public.organization_members to authenticated;
grant select, insert, update, delete on public.company_profiles to authenticated;
grant usage, select on sequence public.company_profiles_id_seq to authenticated;
grant select, insert, update, delete on public.saved_searches to authenticated;
grant select, insert, update, delete on public.notification_preferences to authenticated;
grant select, update on public.alert_events to authenticated;
grant select on public.plan_catalog, public.subscriptions to authenticated;
grant select on public.plan_catalog to anon;
