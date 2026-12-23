-- Private organization-scoped storage for procurement and bid documents.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values (
  'bidlens-documents','bidlens-documents',false,52428800,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain'
  ]
)
on conflict (id) do update set
  name=excluded.name, public=false, file_size_limit=excluded.file_size_limit,
  allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists bidlens_documents_read_member on storage.objects;
create policy bidlens_documents_read_member on storage.objects for select to authenticated
using (bucket_id='bidlens-documents'
  and array_length(storage.foldername(name),1)>=3
  and private.is_bid_lens_org_member((storage.foldername(name))[1]::uuid));

drop policy if exists bidlens_documents_upload_own on storage.objects;
create policy bidlens_documents_upload_own on storage.objects for insert to authenticated
with check (bucket_id='bidlens-documents'
  and array_length(storage.foldername(name),1)>=3
  and (storage.foldername(name))[2]=(select auth.uid())::text
  and private.is_bid_lens_org_member((storage.foldername(name))[1]::uuid));

drop policy if exists bidlens_documents_update_own on storage.objects;
create policy bidlens_documents_update_own on storage.objects for update to authenticated
using (bucket_id='bidlens-documents'
  and array_length(storage.foldername(name),1)>=3
  and (storage.foldername(name))[2]=(select auth.uid())::text
  and private.is_bid_lens_org_member((storage.foldername(name))[1]::uuid))
with check (bucket_id='bidlens-documents'
  and array_length(storage.foldername(name),1)>=3
  and (storage.foldername(name))[2]=(select auth.uid())::text
  and private.is_bid_lens_org_member((storage.foldername(name))[1]::uuid));

drop policy if exists bidlens_documents_delete_owner on storage.objects;
create policy bidlens_documents_delete_owner on storage.objects for delete to authenticated
using (bucket_id='bidlens-documents'
  and array_length(storage.foldername(name),1)>=3
  and private.is_bid_lens_org_member((storage.foldername(name))[1]::uuid)
  and ((storage.foldername(name))[2]=(select auth.uid())::text
    or private.is_bid_lens_org_admin((storage.foldername(name))[1]::uuid)));
