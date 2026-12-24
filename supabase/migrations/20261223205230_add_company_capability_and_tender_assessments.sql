-- Organization-scoped company capabilities and explainable tender-fit assessments.
create table if not exists public.bidlens_company_capabilities (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null unique references public.organizations(id) on delete cascade,
 created_by uuid not null references auth.users(id) on delete restrict,
 company_name text not null,
 sectors text not null default '',
 operating_regions text not null default '',
 keywords text not null default '',
 capabilities text not null default '',
 certifications text not null default '',
 annual_turnover numeric(18,2),
 turnover_currency text not null default 'USD',
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table if not exists public.tender_assessments (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 created_by uuid not null references auth.users(id) on delete restrict,
 opportunity_id bigint not null references public.opportunities(id) on delete cascade,
 fit_score integer not null check(fit_score between 0 and 100),
 readiness text not null check(readiness in ('strong_fit','review_required','weak_fit','insufficient_data')),
 assessment jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now(),
 unique(organization_id,opportunity_id)
);
create index if not exists tender_assessments_org_created_idx on public.tender_assessments(organization_id,created_at desc);
alter table public.bidlens_company_capabilities enable row level security;
alter table public.tender_assessments enable row level security;
drop policy if exists bidlens_capabilities_select_member on public.bidlens_company_capabilities;
create policy bidlens_capabilities_select_member on public.bidlens_company_capabilities for select to authenticated using(private.is_bid_lens_org_member(organization_id));
drop policy if exists bidlens_capabilities_insert_admin on public.bidlens_company_capabilities;
create policy bidlens_capabilities_insert_admin on public.bidlens_company_capabilities for insert to authenticated with check(created_by=(select auth.uid()) and private.is_bid_lens_org_admin(organization_id));
drop policy if exists bidlens_capabilities_update_admin on public.bidlens_company_capabilities;
create policy bidlens_capabilities_update_admin on public.bidlens_company_capabilities for update to authenticated using(private.is_bid_lens_org_admin(organization_id)) with check(private.is_bid_lens_org_admin(organization_id));
drop policy if exists bidlens_assessments_select_member on public.tender_assessments;
create policy bidlens_assessments_select_member on public.tender_assessments for select to authenticated using(private.is_bid_lens_org_member(organization_id));
drop policy if exists bidlens_assessments_insert_admin on public.tender_assessments;
create policy bidlens_assessments_insert_admin on public.tender_assessments for insert to authenticated with check(created_by=(select auth.uid()) and private.is_bid_lens_org_admin(organization_id));
drop policy if exists bidlens_assessments_update_admin on public.tender_assessments;
create policy bidlens_assessments_update_admin on public.tender_assessments for update to authenticated using(private.is_bid_lens_org_admin(organization_id)) with check(private.is_bid_lens_org_admin(organization_id));
grant select,insert,update on public.bidlens_company_capabilities,public.tender_assessments to authenticated;