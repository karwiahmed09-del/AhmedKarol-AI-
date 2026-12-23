-- Keep platform authorization and runtime credentials inaccessible to client roles.
alter table private.platform_admins enable row level security;
alter table private.runtime_secrets enable row level security;
revoke all on table private.platform_admins from public, anon, authenticated;
revoke all on table private.runtime_secrets from public, anon, authenticated;
grant all on table private.platform_admins to service_role;
grant all on table private.runtime_secrets to service_role;
