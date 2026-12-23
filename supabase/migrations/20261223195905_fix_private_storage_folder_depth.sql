-- A file path is organization/user/filename, so foldername() contains exactly two segments.
drop policy if exists bidlens_documents_read_member on storage.objects;
create policy bidlens_documents_read_member on storage.objects for select to authenticated
using (bucket_id='bidlens-documents' and array_length(storage.foldername(name),1)>=2
  and private.is_bid_lens_org_member((storage.foldername(name))[1]::uuid));

drop policy if exists bidlens_documents_upload_own on storage.objects;
create policy bidlens_documents_upload_own on storage.objects for insert to authenticated
with check (bucket_id='bidlens-documents' and array_length(storage.foldername(name),1)>=2
  and (storage.foldername(name))[2]=(select auth.uid())::text
  and private.is_bid_lens_org_member((storage.foldername(name))[1]::uuid));

drop policy if exists bidlens_documents_update_own on storage.objects;
create policy bidlens_documents_update_own on storage.objects for update to authenticated
using (bucket_id='bidlens-documents' and array_length(storage.foldername(name),1)>=2
  and (storage.foldername(name))[2]=(select auth.uid())::text
  and private.is_bid_lens_org_member((storage.foldername(name))[1]::uuid))
with check (bucket_id='bidlens-documents' and array_length(storage.foldername(name),1)>=2
  and (storage.foldername(name))[2]=(select auth.uid())::text
  and private.is_bid_lens_org_member((storage.foldername(name))[1]::uuid));

drop policy if exists bidlens_documents_delete_owner on storage.objects;
create policy bidlens_documents_delete_owner on storage.objects for delete to authenticated
using (bucket_id='bidlens-documents' and array_length(storage.foldername(name),1)>=2
  and private.is_bid_lens_org_member((storage.foldername(name))[1]::uuid)
  and ((storage.foldername(name))[2]=(select auth.uid())::text
    or private.is_bid_lens_org_admin((storage.foldername(name))[1]::uuid)));
