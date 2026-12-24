-- Cover foreign keys used by organization-scoped company profiles and assessments.
create index if not exists bidlens_company_capabilities_created_by_idx
  on public.bidlens_company_capabilities(created_by);
create index if not exists tender_assessments_created_by_idx
  on public.tender_assessments(created_by);
create index if not exists tender_assessments_opportunity_id_idx
  on public.tender_assessments(opportunity_id);