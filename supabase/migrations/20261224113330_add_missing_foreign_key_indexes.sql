-- Add covering indexes for foreign keys identified by Supabase database linter.
create index if not exists bidlens_assistant_conversations_user_id_idx
  on public.bidlens_assistant_conversations (user_id);

create index if not exists bidlens_assistant_messages_organization_id_idx
  on public.bidlens_assistant_messages (organization_id);

create index if not exists bidlens_assistant_messages_user_id_idx
  on public.bidlens_assistant_messages (user_id);

create index if not exists tender_document_analyses_uploaded_by_idx
  on public.tender_document_analyses (uploaded_by);
