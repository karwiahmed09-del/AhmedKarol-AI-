
create table if not exists public.tender_document_analyses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  uploaded_by uuid not null references auth.users(id) on delete cascade,
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null default 'application/octet-stream',
  extraction_status text not null default 'pending' check (extraction_status in ('pending','processed','failed')),
  extracted_text text,
  page_count integer,
  word_count integer,
  extraction_error text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tender_document_analyses_org_created_idx
  on public.tender_document_analyses (organization_id, created_at desc);
alter table public.tender_document_analyses enable row level security;
drop policy if exists bidlens_document_analyses_read_member on public.tender_document_analyses;
create policy bidlens_document_analyses_read_member on public.tender_document_analyses
  for select to authenticated using (private.is_bid_lens_org_member(organization_id));
revoke insert, update, delete on public.tender_document_analyses from anon, authenticated;
grant select on public.tender_document_analyses to authenticated;

create table if not exists public.bidlens_assistant_conversations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New tender discussion',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bidlens_assistant_conversations_org_user_idx
  on public.bidlens_assistant_conversations (organization_id, user_id, updated_at desc);
alter table public.bidlens_assistant_conversations enable row level security;
drop policy if exists bidlens_assistant_conversations_read_member on public.bidlens_assistant_conversations;
create policy bidlens_assistant_conversations_read_member on public.bidlens_assistant_conversations
  for select to authenticated using (
    user_id = (select auth.uid()) and private.is_bid_lens_org_member(organization_id)
  );
revoke insert, update, delete on public.bidlens_assistant_conversations from anon, authenticated;
grant select on public.bidlens_assistant_conversations to authenticated;

create table if not exists public.bidlens_assistant_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.bidlens_assistant_conversations(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null,
  sources jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists bidlens_assistant_messages_conversation_idx
  on public.bidlens_assistant_messages (conversation_id, created_at);
alter table public.bidlens_assistant_messages enable row level security;
drop policy if exists bidlens_assistant_messages_read_member on public.bidlens_assistant_messages;
create policy bidlens_assistant_messages_read_member on public.bidlens_assistant_messages
  for select to authenticated using (
    user_id = (select auth.uid()) and private.is_bid_lens_org_member(organization_id)
  );
revoke insert, update, delete on public.bidlens_assistant_messages from anon, authenticated;
grant select on public.bidlens_assistant_messages to authenticated;
