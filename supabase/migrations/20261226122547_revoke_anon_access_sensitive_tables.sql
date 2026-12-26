-- Remove unnecessary anon-role table privileges from customer and document data.
-- RLS remains enabled; authenticated organization-scoped policies are unchanged.
-- plan_catalog intentionally retains public SELECT access.
REVOKE ALL PRIVILEGES ON TABLE
  public.bidlens_assistant_conversations,
  public.bidlens_assistant_messages,
  public.bidlens_company_capabilities,
  public.tender_assessments,
  public.tender_document_analyses
FROM anon;
