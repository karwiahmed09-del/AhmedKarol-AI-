# BidLens AI Security Runbook

## Operating rule

All security testing must be authorized and limited to BidLens AI-owned repositories, Cloudflare resources, and Supabase project resources. Never probe third-party systems, bypass access controls, expose credentials, or run destructive tests against production.

## Current architecture boundary

- The Cloudflare Worker `bidlens-ai-cloudflare-dev` is a development-only service.
- The D1 database `bidlens-ai-dev` is a development database.
- The development Worker exposes only a bounded, read-only search endpoint for public procurement notices (`GET /api/opportunities`). It must never return account, organization, assessment, or document data.
- All private business routes remain closed until Better Auth session verification and tenant authorization tests pass.
- Production Supabase remains active and must not be disabled or migrated without a reconciled migration and rollback plan.

## Required release gates

1. Authentication: tested signup, login, logout, session rotation, expiry, revocation, email verification, password reset, and rate limiting.
2. Tenant isolation: every organization-owned query must be scoped to the authenticated organization; add cross-tenant negative tests.
3. Authorization: deny by default; validate role and membership server-side. Never trust organization IDs supplied by the client.
4. Data protection: TLS in transit, least-privilege bindings, no secrets in source control, no sensitive values in logs, and encrypted object storage where applicable.
5. Abuse resistance: rate limits, request size limits, strict input validation, CSRF protections where cookie sessions are used, and secure response headers.
6. Recovery: tested backup/restore, resumable migration, row-count reconciliation, checksums for critical datasets, and documented rollback.
7. CI: typecheck, dependency audit, CodeQL, deployment dry run, health smoke test, and negative tests for unauthenticated endpoints.

## Anonymous-access policy review

The Supabase security advisor reports 16 anonymous-access findings. A read-only inspection of the listed resources on 2026-12-28 found:

- RLS is enabled on each of the 13 listed public application tables checked.
- The anon role has no SELECT, INSERT, UPDATE or DELETE table grants on those 13 customer-data tables.
- storage.objects has grants for the anon role, but RLS is enabled and the inspected storage policies are scoped to authenticated; no anonymous storage policy was present in the inspected policy list.
- cron.job and cron.job_run_details have RLS enabled, public-role policies constrained by username = CURRENT_USER, and anon SELECT grants (plus DELETE on job_run_details). These require a deliberate cron-role review; do not drop them blindly.
- The advisor finding is therefore not evidence that the listed organization, profile, document, assessment or assistant tables are directly readable by anon. It is also not yet resolved: the cron and storage grants/policies still need a role-aware review, and the Auth anonymous-sign-in setting was not changed.

Do not mark this advisor warning resolved until the remaining cron/storage findings are reviewed and the advisor is re-run.

## Password breach protection

The live Supabase project still reports `auth_leaked_password_protection` as disabled. Supabase's built-in leaked-password protection is a Pro-plan feature; do not upgrade or enable billing for this project just to clear the advisor warning.

A free application-level replacement has been added to the Cloudflare/Better Auth migration branch:

- New password creation, reset and change requests are checked against Have I Been Pwned's free Pwned Passwords range API.
- The Worker hashes the password locally with SHA-1 because that is the API's required lookup format, sends only the first five hexadecimal hash characters, and compares the returned suffix locally. The password and full hash are never sent.
- `Add-Padding: true` is used to reduce response-size leakage; padded entries with a count of zero are ignored.
- The check fails closed if the provider is unavailable. Sign-in is not blocked by this check.
- Tests cover prefix-only disclosure, positive/negative matches, provider failure, request-body preservation and the sign-in bypass.

Important distinction: this is application-level protection for the new Better Auth routes in the migration branch. It does **not** change the Supabase Auth setting or clear the Supabase advisor warning while the live application still uses Supabase Auth. Do not mark the Supabase warning as resolved until the authentication cutover is complete or the built-in control is enabled on a paid plan.

References:
- Supabase password security: https://supabase.com/docs/guides/auth/password-security
- HIBP Pwned Passwords range API: https://haveibeenpwned.com/API/v3

## Current verified development checks

Verified on 2026-12-28 against PR #18 head c3cc089ae552f2391f501efbf4048d134d9192df:

- GitHub Actions: Cloudflare Worker CI #276 passed; general CI #602 passed (Python/unit tests, Supabase Edge Function type-check and Docker build); CodeQL #184 passed for JavaScript/TypeScript and Python.
- Cloudflare Workers Builds manual build 55630b1d-9d5a-4a92-b782-9f9660417704 completed successfully and deployed development Worker version ebc2c337-9c47-471f-9b20-60a5f30e295c. The remote D1 migration step reported 'No migrations to apply'.
- The Cloudflare build ran 48 Worker tests: 48 passed, 0 failed, 0 skipped. This is automated test evidence, not a substitute for real customer-account acceptance.
- Live read-only smoke checks against https://bidlens-ai-cloudflare-dev.bidlens-ai.workers.dev: GET /health returned HTTP 200 with database connected; GET /api/opportunities?limit=2 returned HTTP 200; GET /api/organizations/smoke-test-org/documents returned HTTP 401 with 'Authentication required'.
- The TED filter returned HTTP 200 and records. The tested source=TUNEPS and region=TUN filters each returned zero records. This development index therefore does not currently demonstrate Tunisian tender coverage through those filters.
- The health response reported TED sync status success, 22,653 notices processed against 23,148 expected, and last_cycle_completed_at null. Do not describe the TED synchronization cycle as complete.
- The GitHub Actions Cloudflare deploy/live-smoke steps remain skipped because CLOUDFLARE_API_TOKEN is not configured in GitHub Actions. The successful deployment above used the separate Cloudflare Workers Builds integration; it does not retroactively make those GitHub steps pass.
- Supabase project remains ACTIVE_HEALTHY; its organization is on the Free plan. Supabase documentation states built-in leaked-password protection is available on Pro and above. The advisor warning remains unresolved; do not enable billing or claim the setting is fixed.
- Supabase Edge Functions remain active: bidlens-api v40, customer-portal v27, and document-intelligence v36.
- PR #18 remains draft and unmerged. No production Worker, DNS, Supabase schema/function, customer file, or Render service was changed by this development deployment.
- Still unverified: real signup/login and session lifecycle; upload/download/delete with a real user; isolation between two real organizations/accounts; scanned-PDF OCR; customer email; billing; and production acceptance. The dev Worker smoke tests above do not satisfy these release gates.

## Incident handling

If credentials are suspected to be exposed:
1. Revoke/rotate the affected credential using its provider's supported workflow.
2. Review audit logs and access history.
3. Remove exposed values from active configuration and repository history where applicable.
4. Re-deploy from a clean revision.
5. Verify the old credential no longer works.
6. Record the incident without copying secret values into tickets, commits, or chat.
