-- Move organization authorization helpers out of the exposed API schema.
create or replace function private.is_bid_lens_org_member(target_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.organization_members m
    where m.organization_id = target_org and m.user_id = auth.uid());
$$;
create or replace function private.is_bid_lens_org_admin(target_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.organization_members m
    where m.organization_id = target_org and m.user_id = auth.uid()
      and m.role in ('owner','admin'));
$$;
create or replace function private.is_bid_lens_org_creator(target_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.organizations o
    where o.id = target_org and o.created_by = auth.uid());
$$;
grant usage on schema private to authenticated;
revoke all on function private.is_bid_lens_org_member(uuid) from public, anon;
revoke all on function private.is_bid_lens_org_admin(uuid) from public, anon;
revoke all on function private.is_bid_lens_org_creator(uuid) from public, anon;
grant execute on function private.is_bid_lens_org_member(uuid) to authenticated, service_role;
grant execute on function private.is_bid_lens_org_admin(uuid) to authenticated, service_role;
grant execute on function private.is_bid_lens_org_creator(uuid) to authenticated, service_role;

-- The customer-portal Edge Function validates the JWT and supplies the verified user ID.
create or replace function public.create_bid_lens_organization_for_user(target_user uuid, org_name text)
returns uuid language plpgsql security definer set search_path = '' as $function$
declare new_org_id uuid;
begin
  if target_user is null or not exists (select 1 from auth.users where id = target_user) then
    raise exception 'A valid authenticated user is required';
  end if;
  if org_name is null or length(trim(org_name)) < 2 or length(trim(org_name)) > 160 then
    raise exception 'Organization name must be between 2 and 160 characters';
  end if;
  insert into public.organizations(name, created_by)
  values (trim(org_name), target_user) returning id into new_org_id;
  insert into public.organization_members(organization_id, user_id, role)
  values (new_org_id, target_user, 'owner');
  insert into public.subscriptions(organization_id, plan_code, status)
  values (new_org_id, 'free', 'active');
  return new_org_id;
end;
$function$;
revoke all on function public.create_bid_lens_organization_for_user(uuid,text) from public, anon, authenticated;
grant execute on function public.create_bid_lens_organization_for_user(uuid,text) to service_role;

drop policy if exists alert_events_select_self on public.alert_events;
create policy alert_events_select_self on public.alert_events for select to authenticated
using (user_id = (select auth.uid()) and private.is_bid_lens_org_member(organization_id));
drop policy if exists alert_events_update_self on public.alert_events;
create policy alert_events_update_self on public.alert_events for update to authenticated
using (user_id = (select auth.uid()) and private.is_bid_lens_org_member(organization_id))
with check (user_id = (select auth.uid()) and private.is_bid_lens_org_member(organization_id));

drop policy if exists company_profiles_select_org on public.company_profiles;
create policy company_profiles_select_org on public.company_profiles for select to authenticated
using (organization_id is not null and private.is_bid_lens_org_member(organization_id));
drop policy if exists company_profiles_insert_org on public.company_profiles;
create policy company_profiles_insert_org on public.company_profiles for insert to authenticated
with check (organization_id is not null and created_by = (select auth.uid())
  and private.is_bid_lens_org_member(organization_id));
drop policy if exists company_profiles_update_org on public.company_profiles;
create policy company_profiles_update_org on public.company_profiles for update to authenticated
using (private.is_bid_lens_org_member(organization_id))
with check (private.is_bid_lens_org_member(organization_id));
drop policy if exists company_profiles_delete_org on public.company_profiles;
create policy company_profiles_delete_org on public.company_profiles for delete to authenticated
using (private.is_bid_lens_org_admin(organization_id));

drop policy if exists organization_members_delete_admin on public.organization_members;
create policy organization_members_delete_admin on public.organization_members for delete to authenticated
using (private.is_bid_lens_org_admin(organization_id) and role <> 'owner');
drop policy if exists organization_members_insert_initial_owner on public.organization_members;
create policy organization_members_insert_initial_owner on public.organization_members for insert to authenticated
with check (user_id = (select auth.uid()) and role = 'owner'
  and private.is_bid_lens_org_creator(organization_id));
drop policy if exists organization_members_select_member on public.organization_members;
create policy organization_members_select_member on public.organization_members for select to authenticated
using (private.is_bid_lens_org_member(organization_id));
drop policy if exists organization_members_update_admin on public.organization_members;
create policy organization_members_update_admin on public.organization_members for update to authenticated
using (private.is_bid_lens_org_admin(organization_id) and role <> 'owner')
with check (private.is_bid_lens_org_admin(organization_id) and role in ('admin','member'));

drop policy if exists organizations_select_member on public.organizations;
create policy organizations_select_member on public.organizations for select to authenticated
using (private.is_bid_lens_org_member(id));
drop policy if exists organizations_update_admin on public.organizations;
create policy organizations_update_admin on public.organizations for update to authenticated
using (private.is_bid_lens_org_admin(id)) with check (private.is_bid_lens_org_admin(id));

drop policy if exists saved_searches_select_org on public.saved_searches;
create policy saved_searches_select_org on public.saved_searches for select to authenticated
using (private.is_bid_lens_org_member(organization_id));
drop policy if exists saved_searches_insert_org on public.saved_searches;
create policy saved_searches_insert_org on public.saved_searches for insert to authenticated
with check (created_by = (select auth.uid()) and private.is_bid_lens_org_member(organization_id));
drop policy if exists saved_searches_update_org on public.saved_searches;
create policy saved_searches_update_org on public.saved_searches for update to authenticated
using (created_by = (select auth.uid()) or private.is_bid_lens_org_admin(organization_id))
with check (private.is_bid_lens_org_member(organization_id));
drop policy if exists saved_searches_delete_org on public.saved_searches;
create policy saved_searches_delete_org on public.saved_searches for delete to authenticated
using (created_by = (select auth.uid()) or private.is_bid_lens_org_admin(organization_id));

drop policy if exists subscriptions_select_org on public.subscriptions;
create policy subscriptions_select_org on public.subscriptions for select to authenticated
using (private.is_bid_lens_org_member(organization_id));

drop function if exists public.is_bid_lens_org_member(uuid);
drop function if exists public.is_bid_lens_org_admin(uuid);
drop function if exists public.is_bid_lens_org_creator(uuid);
drop function if exists public.create_bid_lens_organization(text);
