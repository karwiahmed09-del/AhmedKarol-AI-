# BidLens AI — D1 opportunity data migration report

> **لقطة تاريخية من مرحلة الترحيل، وليست أرقامًا مباشرة للحالة الحالية.** راجع [سجل المصدر الواحد والجرد المباشر](SINGLE_SOURCE_OF_TRUTH_AR.md) قبل اعتماد أي عدد أو قرار نقل.

**Date:** 2026-12-27  
**Source:** Supabase project (legacy)  
**Destination:** Cloudflare D1 database `bidlens-ai-dev` (EU)  
**Scope:** Public procurement opportunities only  
**Status:** Row counts and per-source counts reconciled at this checkpoint; status parity is not yet complete. Development database only. No production cutover.

## Result

The current source contains **34,431** public opportunity rows across seven sources. The development D1 database now contains the same **34,431** rows. A fresh comparison found 37 BOAMP notices missing from the 2026-12-26 snapshot; those records were added to D1 with an idempotent upsert on `(source, source_id)`. Supabase production was not modified.

| Source | Supabase rows | Cloudflare D1 rows |
|---|---:|---:|
| BOAMP | 2,083 | 2,083 |
| CanadaBuys | 34 | 34 |
| HAICOP | 1 | 1 |
| TED | 30,084 | 30,084 |
| UK Contracts Finder | 79 | 79 |
| UK Find a Tender | 150 | 150 |
| World Bank | 2,000 | 2,000 |
| **Total** | **34,431** | **34,431** |

## Status reconciliation still required

Row-count equality does not mean every notice has the same current status. The latest comparison shows:

| Status | Supabase | D1 |
|---|---:|---:|
| Open | 29,426 | 29,446 |
| Review required | 4,476 | 4,476 |
| Closed | 529 | 509 |
| **Total** | **34,431** | **34,431** |

D1 therefore has 20 more records marked open and 20 fewer marked closed than Supabase. The status-level source differences must be reconciled before cutover; do not treat row-count equality as full data parity.

A Cloudflare scheduled handler has been added on the migration branch to close valid expired open notices every 15 minutes. Its tests preserve date-only end-of-day semantics, compare timestamp deadlines as instants including UTC offsets, leave malformed deadlines untouched, and are idempotent. The code and cron configuration have passed the current Cloudflare CI checks, but this change has **not** been deployed to the development Worker yet.

## Important boundaries

- This is a data copy into the isolated Cloudflare development D1 database, not a production cutover.
- Supabase remains unchanged and is still the legacy source until all migration gates pass.
- This report covers public opportunity rows only. It does not claim that authentication, organization records, assessments, document-analysis metadata, private document objects, source ingestion, all scheduled jobs, or MCP have been migrated.
- The test workspace data counts match for one user, one organization, one membership, one assessment, four document-analysis records, one assistant conversation, and four assistant messages. This is not proof of multi-tenant production readiness.
- Supabase Storage still contains three private binary objects (151,902 bytes total). The bucket `bidlens-documents` is private with a 50 MB file limit. The file bytes have not been moved to Cloudflare.
- Supabase Auth credentials and sessions were not copied to Better Auth. The D1 `account`, `session`, and `verification` tables were empty at the last migration check.
- Reconcile counts, statuses, source cursors, and object checksums again immediately before any cutover.

## Verification

- Exact row count and per-source counts were queried independently in Supabase and D1.
- The 37 new BOAMP records were identified by comparing the unique source IDs and inserted/upserted into D1.
- No production DNS, Worker deployment, Supabase function, cron job, Storage object, or Render service was changed.
