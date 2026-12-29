# Supabase retention and retirement gate

## Current verified baseline (2026-12-27)

- Supabase project `kqnlpbqmlxwcjvaqujic` is `ACTIVE_HEALTHY` in `eu-central-1`.
- The private `bidlens-documents` bucket is configured with a 50 MiB object limit and currently contains 3 objects (151,902 bytes total).
- `storage.objects` has RLS enabled. The observed document policies restrict reads to authenticated organization members, uploads/updates to the uploader and organization membership, and deletes to the uploader or organization admin.
- The live schema has organization-scoped RLS policies on the main business tables. The Supabase security advisor still reports 16 anonymous-access-policy findings and leaked-password protection disabled. Policy inspection shows several findings are explicit deny policies for `anon`/`authenticated`, public read of `plan_catalog`, and policies granted to the internal `bidlens_app` role. This is not sufficient to dismiss the advisor: review table grants and role membership before changing any policy.
- The project currently has 3 active Edge Functions. The current `document-intelligence` deployment is version 36. The repo's local code and the deployed version must be compared before relying on a deployment as equivalent.
- Cloudflare Worker CI has a local D1 migration and Wrangler dry-run path. The GitHub Actions secret `CLOUDFLARE_API_TOKEN` is absent from the observed run, so the remote development deployment and its smoke tests did not execute.

## Non-negotiable retirement gate

Supabase must remain online and unchanged until every gate below has a recorded passing result on the Cloudflare candidate:

1. **Identity parity:** real-user sign-in, sign-out, email verification, password reset/change, compromised-password rejection, session expiry/revocation, and rate-limit tests pass. No plaintext passwords or bearer tokens are persisted in application tables or logs.
2. **Tenant isolation:** at least two real users in two different organizations prove that list/read/download/update/delete and assistant/document APIs cannot cross organization boundaries. Include negative tests for guessed organization and document IDs.
3. **Document integrity:** migrate all source objects without deletion; compare object count, byte count, SHA-256, metadata, and analysis linkage before/after. Download every migrated object and compare its digest. Verify rollback and backup restore.
4. **Functional parity:** existing application workflows (documents, analyses, saved searches, alerts, organization membership/invitations, assistant conversations, billing metadata and administration) have an explicit mapped replacement or a documented reason to remain on Supabase.
5. **Reliability and performance:** run representative upload, extraction, analysis and retrieval load tests. Record p50/p95 latency, error rate, CPU/runtime limits, storage growth, D1/R2 limits, and recovery behavior. No unbounded memory or request-body processing.
6. **Cost evidence:** compare measured monthly Cloudflare cost (including Workers AI/OCR, D1/R2, logs, egress and scheduled ingestion) with current Supabase cost for the same workload. Free-tier assumptions must be checked against actual quotas and usage.
7. **Security review:** inspect RLS and SQL grants, service-role usage, secrets, CORS/CSRF, audit logs, backup retention and restore. All critical/high findings must be closed or explicitly accepted with compensating controls.
8. **Operational cutover:** run a reversible canary, verify production health and monitoring, then obtain an explicit cutover decision. Do not pause, delete, or revoke Supabase resources before the rollback window closes.

## Current blockers

- No real two-organization acceptance test has been completed.
- The three Storage objects have not yet been copied to Cloudflare or verified by SHA-256.
- Cloudflare remote deployment did not occur in the latest workflow because `CLOUDFLARE_API_TOKEN` was not available to GitHub Actions.
- Supabase leaked-password protection remains disabled on the current plan.
- The anonymous-policy advisor warning needs a grants/role-membership review; do not bulk-drop policies.

## Decision

Supabase is retained as the current production identity/database/storage provider during migration. Cloudflare is the candidate runtime and storage platform, not yet a verified replacement. Retirement is evidence-gated, not date-gated.


## Additional runtime verification

- Cloudflare's `bidlens-ai-cloudflare-dev` Worker is deployed (version 26; latest deployment observed at 2026-12-27 13:10 UTC). It has the D1 binding, Workers AI binding, and a configured `BETTER_AUTH_SECRET` secret. This proves that a secret exists, not that real-user authentication flows have passed.
- The bound D1 database lists 29 tables, including Better Auth identity/session tables, organization/membership tables, and chunked document-storage tables. A subsequent data-count query was rejected because the account had reached the D1 free-tier daily row-read limit. Therefore row counts, migration ledger parity and document-object integrity could not be verified in this session.
- GitHub Actions run `52154488749` passed its Cloudflare local checks: TypeScript typecheck, Worker tests, isolated local D1 migrations, Wrangler deploy dry-run, schedule and security-header checks. Its remote deploy step was skipped because the GitHub Actions secret `CLOUDFLARE_API_TOKEN` was empty; consequently remote smoke-test steps were also skipped. The successful run is not a remote deployment acceptance test.
- The Cloudflare Worker source currently contains private document storage and assistant/chat routes, but the new Python bid-analysis API remains in the existing Python service. The three-layer analysis pipeline is not yet fully running on the Cloudflare Worker.
- The active Supabase `document-intelligence` Edge Function is version 36. Its deployed source currently uses OpenAI visual PDF OCR only; it does not contain the Cloudflare Clairic OCR helper present in the repository branch. This is a deployed-source drift and must be reconciled with a tested rollout before claiming Cloudflare OCR is live.

## Consequences

The current evidence supports a staged hybrid runtime, not a completed Cloudflare replacement. The Cloudflare dev Worker and D1 schema exist, but the D1 daily quota currently blocks remote data verification, the GitHub deploy secret is missing, and the active Supabase OCR function differs from the branch source. Keep Supabase and Render unchanged until these issues and the acceptance gates above are resolved.
