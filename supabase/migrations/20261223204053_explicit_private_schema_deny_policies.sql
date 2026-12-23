-- Explicitly deny client-role access to private platform data tables.
do $$
begin
  if not exists(select 1 from pg_policies where schemaname='private' and tablename='platform_admins' and policyname='deny_client_roles_platform_admins') then
    execute 'create policy deny_client_roles_platform_admins on private.platform_admins for all to anon, authenticated using (false) with check (false)';
  end if;
  if not exists(select 1 from pg_policies where schemaname='private' and tablename='runtime_secrets' and policyname='deny_client_roles_runtime_secrets') then
    execute 'create policy deny_client_roles_runtime_secrets on private.runtime_secrets for all to anon, authenticated using (false) with check (false)';
  end if;
  if not exists(select 1 from pg_policies where schemaname='private' and tablename='source_http_requests' and policyname='deny_client_roles_source_http_requests') then
    execute 'create policy deny_client_roles_source_http_requests on private.source_http_requests for all to anon, authenticated using (false) with check (false)';
  end if;
end $$;
