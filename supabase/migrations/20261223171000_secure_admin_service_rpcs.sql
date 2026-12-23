create or replace function public.is_bid_lens_platform_admin(target_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.platform_admins a where a.user_id = target_user
  );
$$;
revoke all on function public.is_bid_lens_platform_admin(uuid) from public, anon, authenticated;
grant execute on function public.is_bid_lens_platform_admin(uuid) to service_role;

create or replace function public.get_bid_lens_sync_secret()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select secret from private.runtime_secrets where name = 'sync_api';
$$;
revoke all on function public.get_bid_lens_sync_secret() from public, anon, authenticated;
grant execute on function public.get_bid_lens_sync_secret() to service_role;
