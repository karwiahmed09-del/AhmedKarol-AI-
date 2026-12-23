-- Tighten RPC execution and avoid per-row auth.uid() policy evaluation.
revoke all on function public.handle_new_bid_lens_user() from public, anon, authenticated;
revoke all on function public.is_bid_lens_org_member(uuid) from public, anon;
revoke all on function public.is_bid_lens_org_admin(uuid) from public, anon;
revoke all on function public.is_bid_lens_org_creator(uuid) from public, anon;
grant execute on function public.is_bid_lens_org_member(uuid) to authenticated;
grant execute on function public.is_bid_lens_org_admin(uuid) to authenticated;
grant execute on function public.is_bid_lens_org_creator(uuid) to authenticated;
revoke all on function public.create_bid_lens_organization(text) from public, anon;
grant execute on function public.create_bid_lens_organization(text) to authenticated;

drop policy if exists user_profiles_select_self on public.user_profiles;
create policy user_profiles_select_self on public.user_profiles
  for select to authenticated using (id = (select auth.uid()));
drop policy if exists user_profiles_update_self on public.user_profiles;
create policy user_profiles_update_self on public.user_profiles
  for update to authenticated using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists organizations_insert_creator on public.organizations;
create policy organizations_insert_creator on public.organizations
  for insert to authenticated with check (created_by = (select auth.uid()));

drop policy if exists organization_members_insert_initial_owner on public.organization_members;
create policy organization_members_insert_initial_owner on public.organization_members
  for insert to authenticated with check (
    user_id = (select auth.uid()) and role = 'owner'
    and public.is_bid_lens_org_creator(organization_id)
  );

drop policy if exists company_profiles_insert_org on public.company_profiles;
create policy company_profiles_insert_org on public.company_profiles
  for insert to authenticated with check (
    organization_id is not null and created_by = (select auth.uid())
    and public.is_bid_lens_org_member(organization_id)
  );

drop policy if exists saved_searches_insert_org on public.saved_searches;
create policy saved_searches_insert_org on public.saved_searches
  for insert to authenticated with check (
    created_by = (select auth.uid()) and public.is_bid_lens_org_member(organization_id)
  );
drop policy if exists saved_searches_update_org on public.saved_searches;
create policy saved_searches_update_org on public.saved_searches
  for update to authenticated using (
    created_by = (select auth.uid()) or public.is_bid_lens_org_admin(organization_id)
  ) with check (public.is_bid_lens_org_member(organization_id));
drop policy if exists saved_searches_delete_org on public.saved_searches;
create policy saved_searches_delete_org on public.saved_searches
  for delete to authenticated using (
    created_by = (select auth.uid()) or public.is_bid_lens_org_admin(organization_id)
  );

drop policy if exists notification_preferences_self on public.notification_preferences;
create policy notification_preferences_self on public.notification_preferences
  for all to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists alert_events_select_self on public.alert_events;
create policy alert_events_select_self on public.alert_events
  for select to authenticated using (
    user_id = (select auth.uid()) and public.is_bid_lens_org_member(organization_id)
  );
drop policy if exists alert_events_update_self on public.alert_events;
create policy alert_events_update_self on public.alert_events
  for update to authenticated using (
    user_id = (select auth.uid()) and public.is_bid_lens_org_member(organization_id)
  ) with check (
    user_id = (select auth.uid()) and public.is_bid_lens_org_member(organization_id)
  );
