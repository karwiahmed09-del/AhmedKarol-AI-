-- Secure organization invitations for the multi-company SaaS workspace.
create table if not exists public.organization_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  email text not null check (length(trim(email)) between 3 and 320),
  role text not null check (role in ('admin','member')),
  token_hash text not null unique,
  invited_by uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists organization_invitations_org_created_idx
  on public.organization_invitations(organization_id,created_at desc);
create index if not exists organization_invitations_email_idx
  on public.organization_invitations(lower(email),expires_at)
  where accepted_at is null;
alter table public.organization_invitations enable row level security;
drop policy if exists organization_invitations_deny_client on public.organization_invitations;
create policy organization_invitations_deny_client
  on public.organization_invitations for all to anon,authenticated
  using (false) with check (false);
revoke all on public.organization_invitations from public,anon,authenticated;
grant all on public.organization_invitations to service_role;