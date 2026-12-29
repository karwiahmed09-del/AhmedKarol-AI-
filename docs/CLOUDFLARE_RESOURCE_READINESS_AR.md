# BidLens AI — Cloudflare resource readiness check

> **لقطة تاريخية بتاريخ 2026-12-26 وليست حالة مباشرة.** الأعداد والملاحظات التشغيلية في هذه الوثيقة تخص وقت الفحص فقط. المرجع الحالي هو [سجل المصدر الواحد والجرد المباشر](SINGLE_SOURCE_OF_TRUTH_AR.md).

**Checked:** 2026-12-26  
**Scope:** read-only verification of the current migration resources; no billing changes.

- Cloudflare D1 database `bidlens-ai-dev` exists in the EU region and is bound to the development Worker `bidlens-ai-cloudflare-dev`.
- The D1 database currently contains 34,394 public opportunities and the migrated test-workspace data documented in `D1_OPPORTUNITIES_SNAPSHOT_AR.md` and `D1_PRIVATE_DATA_SNAPSHOT_AR.md`.
- R2 bucket inventory returns Cloudflare error **10042: “Please enable R2 through the Cloudflare Dashboard.”** R2 is not enabled for this account. The API response does not establish whether activation or future usage would incur charges under the account's current terms.
- The deployed production Worker `bidlens-ai-edge` remains separate from the development Worker. Do not infer that the production Worker has the D1 binding.
- Supabase Storage still contains one private bucket and three binary objects. Their metadata and extracted text have been migrated, but their bytes remain in Supabase.
- No R2 bucket was created, no R2 subscription/product was activated, and no production DNS/routes were changed.

## Consequence for migration sequencing

1. Continue implementation and tests on the GitHub main branch and isolated D1 development database.
2. Complete Better Auth and organization authorization before opening private routes.
3. Confirm R2 activation and usage terms in the Cloudflare Dashboard before enabling it. Do not assume a free tier or accept any paid subscription without explicit approval.
4. Once R2 is enabled, create a private bucket, copy the three existing objects with byte-level checksum verification, and test upload/download/delete.
5. Keep Supabase and Render active until auth, tenant isolation, private storage, MCP, ingestion, backup/restore and rollback acceptance gates pass.

Note: The specialist runtime calls the development Worker using a short-lived GitHub OIDC token. Generated PRs target the 'main' branch and require human review.