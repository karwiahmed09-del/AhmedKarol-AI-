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

- Cloudflare Worker CI passed on commit `ca27d3889c6e3921c70fb4bbabf27cbea8345736`, including TypeScript, Wrangler dry-run, and the deployed development health check.
- The public opportunity search endpoint has a live smoke test for bounded pagination and source filtering. Unsupported methods and private routes must remain closed.
- D1 contains the development schema only; production customer/opportunity data has not been migrated.

## Incident handling

If credentials are suspected to be exposed:
1. Revoke/rotate the affected credential using its provider's supported workflow.
2. Review audit logs and access history.
3. Remove exposed values from active configuration and repository history where applicable.
4. Re-deploy from a clean revision.
5. Verify the old credential no longer works.
6. Record the incident without copying secret values into tickets, commits, or chat.
