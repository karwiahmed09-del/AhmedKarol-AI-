-- Keep assessment creation behind the JWT-validated server endpoint to prevent forged reports.
drop policy if exists bidlens_assessments_insert_member on public.tender_assessments;
revoke insert, update on public.tender_assessments from public, anon, authenticated;
grant select on public.tender_assessments to authenticated;