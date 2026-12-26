# BidLens AI — D1 opportunity data migration report

**Date:** 2026-12-26  
**Source:** Supabase project (legacy)  
**Destination:** Cloudflare D1 database `bidlens-ai-dev` (EU)  
**Scope:** Public procurement opportunities only  
**Status:** Completed and reconciled; development database only. No production cutover.

## Result

All 34,394 rows in `public.opportunities` were copied to D1. Existing rows were preserved using `INSERT OR IGNORE` against the unique `(source, source_id)` key, and missing rows were added. Nullable fields were retained as SQL NULL. A final per-source count comparison returned exact equality.

| Source | Supabase | Cloudflare D1 |
|---|---:|---:|
| BOAMP | 2,046 | 2,046 |
| CanadaBuys | 34 | 34 |
| HAICOP | 1 | 1 |
| TED | 30,084 | 30,084 |
| UK Contracts Finder | 79 | 79 |
| UK Find a Tender | 150 | 150 |
| World Bank | 2,000 | 2,000 |
| **Total** | **34,394** | **34,394** |

## Important boundaries

- This is a data copy into the isolated Cloudflare development D1 database, not a production cutover.
- Supabase remains unchanged and is still the legacy source until all migration gates pass.
- This report covers only public opportunity rows. It does not claim that authentication, organization records, assessments, document-analysis metadata, private document objects, scheduled jobs, or MCP have been migrated.
- Supabase currently has 4 document-analysis records and 3 private Storage objects. Cloudflare R2 is not yet enabled; private files must not be copied into public Worker assets or D1.
- Supabase Auth credentials cannot be assumed portable to Better Auth. Authentication migration needs an explicit account/password-reset strategy.
- Reconcile counts again at cutover time because the legacy source may continue receiving new opportunities.

## Verification

The destination was queried after the import and grouped by `source`. Every source count matched the corresponding Supabase count exactly.