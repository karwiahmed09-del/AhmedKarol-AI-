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

The Supabase advisor also reports an anonymous-access policy warning. A direct read-only inspection found:

- Row-level security is enabled on all 18 public application tables.
- No `anon` table grants for SELECT, INSERT, UPDATE or DELETE were found on customer-data tables.
- `plan_catalog` is intentionally public-read. The other observed public-role policies are scoped to the current database role on `cron.job` / `cron.job_run_details`, or explicitly deny public client access to invitations and sync-control data.
- `auth.users` currently contains one user and zero anonymous users.

This does not prove that anonymous sign-in is disabled. Confirm the Auth anonymous-sign-in setting before calling the advisor warning resolved. Do not remove tenant RLS policies or cron policies blindly; the current database checks did not show direct anonymous grants to organization, document, assessment or conversation data.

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

Latest verified GitHub Actions runs for PR head commit `e7eceef85a5187f15cb10197f3d18e97ab37a817` (2026-12-27):

- Cloudflare Worker CI run **#275** passed typecheck, all Worker unit tests (including tenant-isolation, deadline-expiry, private-document storage and password-breach checks), isolated local D1 migrations, Wrangler dry-run/config validation, schedule validation, and source-level security-header checks.
- Important: the same run **skipped** the development Worker deployment and every live Worker smoke-test step because `CLOUDFLARE_API_TOKEN` was not configured in GitHub Actions. Therefore run #275 is not evidence of a fresh dev deployment or live endpoint acceptance.
- GitHub CI run **#601** passed the Python/unit-test checks, Supabase Edge Function type-check, and production Docker image build.
- CodeQL run **#183** completed successfully for JavaScript/TypeScript and Python. A successful scan run is not a substitute for reviewing the repository's code-scanning alerts; do not claim a clean vulnerability inventory until those alerts are accessible and reviewed.
- Cloudflare's Git integration separately reported a successful PR preview deployment for commit `e7eceef` to `bidlens-ai-edge` at `https://34ef2c62-bidlens-ai-edge.bidlens-ai.workers.dev`. This is a PR preview, not proof that the development Worker or production customer routes have passed acceptance tests.
- The development D1 database contains 34,431 public opportunities across seven sources, matching Supabase by row count and source count. Status distribution is still different: D1 has 20 more open and 20 fewer closed notices.
- The development D1 database also contains one test workspace. This is not proof of production multi-tenant readiness.
- The D1 private-document migration and storage helper are committed to the branch and pass local SQLite tests, but the new migration has not been applied to the live D1 database and no upload/download/delete routes are exposed yet.
- The scheduled deadline-expiry handler and 15-minute cron are configured in the branch but have not been deployed to the development Worker.
- The deployed development Worker still exposes only health and public opportunity search; authentication and private document routes remain closed.
- Supabase remains active. Three private binary objects (151,902 bytes total) remain in Supabase Storage. Supabase Auth credentials and sessions have not been migrated.
- No production Worker deployment, DNS change, Supabase function deployment, Supabase cron change, or Render service change was made during this audit.

## Incident handling

If credentials are suspected to be exposed:
1. Revoke/rotate the affected credential using its provider's supported workflow.
2. Review audit logs and access history.
3. Remove exposed values from active configuration and repository history where applicable.
4. Re-deploy from a clean revision.
5. Verify the old credential no longer works.
6. Record the incident without copying secret values into tickets, commits, or chat.
