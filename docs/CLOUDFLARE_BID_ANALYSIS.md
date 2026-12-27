# Cloudflare bid-analysis integration (staged)

## Route

`POST /api/bid-analysis/analyze`

Requires an authenticated Better Auth or retained Supabase bearer session and verified membership in the requested organization.

Request JSON:

```json
{
  "organization_id": "org-id",
  "document_id": "stored-document-id"
}
```

The Worker reads the document by both organization ID and document ID, verifies the stored SHA-256 through the existing document-storage layer, then runs the analysis without persisting a derived report.

## Pipeline boundary

1. **Extraction:** this Worker route currently decodes UTF-8 / Windows-1252 TXT and CSV only. It rejects PDF, DOCX and XLSX with HTTP 415 rather than interpreting binary data as text. Those formats must use the existing dedicated extraction/OCR service until a tested Worker-compatible parser is integrated.
2. **AI structuring:** Workers AI may propose requirements, but each accepted item must quote an excerpt present in the source, and its category must independently match a deterministic category rule. Mandatory status is accepted only when the excerpt itself contains an explicit mandatory marker. Provider errors degrade to deterministic extraction.
3. **Deterministic scoring:** intentionally not enabled in this first Worker slice. The response marks scoring as `not_scored`. The existing Python engine remains authoritative for offer comparison until its scoring semantics, currency handling, evidence matching and eligibility-review safeguards are ported and covered by parity tests.

## Safety properties

- Organization membership is checked before document access.
- Document reads remain organization-scoped and verify the stored digest.
- Source document content is treated as untrusted evidence, not instructions.
- No AI-generated score, price, rank, or legal eligibility decision is returned.
- Missing requirements are not treated as proof of non-compliance.
- PDF/Office inputs are rejected explicitly; scanned-PDF OCR is not claimed as implemented in this Worker route.

## Acceptance tests

The Worker test suite includes UTF-8/Arabic extraction, explicit rejection of binary PDF/Office formats, exact evidence excerpts, mandatory-marker handling, AI evidence/category validation, and rejection of anonymous callers before database access.

This is an incremental development endpoint. It is not production-ready until CI passes, PDF/DOCX/XLSX extraction parity is implemented, scoring parity tests pass against the Python engine, and live two-organization acceptance tests succeed.
