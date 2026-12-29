# BidLens AI — Private workspace data migration report

> **لقطة تاريخية من مرحلة الترحيل، وليست أرقامًا مباشرة للحالة الحالية.** راجع [سجل المصدر الواحد والجرد المباشر](SINGLE_SOURCE_OF_TRUTH_AR.md) قبل اعتماد أي عدد أو قرار نقل.

**Date:** 2026-12-26  
**Source:** Supabase project (legacy)  
**Destination:** Cloudflare D1 `bidlens-ai-dev` (EU)  
**Status:** Workspace metadata and extracted text migrated and count-reconciled. Private binary files remain in Supabase Storage.

## Verified row-count reconciliation

| Data | Supabase | Cloudflare D1 |
|---|---:|---:|
| Auth user profile record | 1 | 1 |
| Organizations | 1 | 1 |
| Organization memberships | 1 | 1 |
| Company capability profiles | 1 | 1 |
| Tender assessments | 1 | 1 |
| Document analysis metadata | 4 | 4 |
| Saved searches | 0 | 0 |
| Alert events | 0 | 0 |
| Assistant conversations | 1 | 1 |
| Assistant messages | 4 | 4 |
| Subscriptions | 1 | 1 |
| Plan catalog entries | 4 | 4 |
| Public opportunities | 34,394 | 34,394 |

The four document-analysis records and their extracted text were copied to D1 (23,687 characters total). The company capability profile was also copied. The existing D1 user, organization, membership, assessment, profile, subscription, plan catalog and assistant records were present with matching source identifiers/counts.

## Authentication caveat

The Better Auth `user` row exists in D1, preserving the existing user identifier, but the `account`, `session`, and `verification` tables currently contain zero rows. Supabase password hashes/sessions were not copied. A safe password-reset / account activation flow and full signup/login/logout/session-expiry tests remain mandatory before cutover. Do not assume the user can authenticate against the new system yet.

## Private files: not yet migrated

Supabase Storage bucket `bidlens-documents` contains 3 private binary objects (two DOCX and one PDF). Their metadata and extracted text are in D1, but the actual file bytes remain in Supabase Storage.

Cloudflare R2 API currently returns error 10042: R2 must first be enabled in the Cloudflare Dashboard. No R2 bucket was created, no subscription/product was enabled, and no private object was copied. Do not make the bucket public. Before enabling R2, confirm account pricing/terms and obtain approval if a paid plan or charge is required. Then copy objects preserving private access, original storage paths, MIME types, byte lengths and checksums; verify download and delete operations before cutover.

## Cutover safety

- Supabase and Render remain active and unchanged.
- No production DNS, routes, Edge Functions, scheduled jobs or Storage objects were deleted or disabled.
- This is a development D1 migration, not a production cutover.
- Continue only after auth activation, organization authorization, private R2 object migration, MCP replacement, backup/restore and rollback tests pass.