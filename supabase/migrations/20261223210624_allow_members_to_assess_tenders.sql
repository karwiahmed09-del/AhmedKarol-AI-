-- Allow every authenticated company member to create assessments while keeping profile edits administrative.
drop policy if exists bidlens_assessments_insert_admin on public.tender_assessments;
drop policy if exists bidlens_assessments_insert_member on public.tender_assessments;
create policy bidlens_assessments_insert_member
  on public.tender_assessments for insert to authenticated
  with check (created_by = (select auth.uid()) and private.is_bid_lens_org_member(organization_id));