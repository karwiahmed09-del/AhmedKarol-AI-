-- Atomic customer workspace bootstrap.
create or replace function public.create_bid_lens_organization(org_name text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  new_org_id uuid;
  actor_id uuid := auth.uid();
begin
  if actor_id is null then
    raise exception 'Authentication required';
  end if;
  if org_name is null or length(trim(org_name)) < 2 or length(trim(org_name)) > 160 then
    raise exception 'Organization name must be between 2 and 160 characters';
  end if;

  insert into public.organizations(name, created_by)
  values (trim(org_name), actor_id)
  returning id into new_org_id;

  insert into public.organization_members(organization_id, user_id, role)
  values (new_org_id, actor_id, 'owner');

  insert into public.subscriptions(organization_id, plan_code, status)
  values (new_org_id, 'free', 'active');

  return new_org_id;
end;
$function$;

revoke all on function public.create_bid_lens_organization(text) from public, anon;
grant execute on function public.create_bid_lens_organization(text) to authenticated;
