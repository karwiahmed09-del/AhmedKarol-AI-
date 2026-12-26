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

## Supabase leaked-password protection

The Supabase security advisor currently reports `auth_leaked_password_protection` as disabled.

Remediation:
1. Open the Supabase Dashboard for the BidLens AI project.
2. Navigate to Authentication → Settings / Password Security.
3. Enable leaked-password protection (HaveIBeenPwned-backed check).
4. Save the setting.
5. Re-run the project's security issues/advisors check and confirm the warning is absent.

The connected Supabase tools available to this automation can inspect project issues and database resources, but do not expose an Auth configuration update action. Do not claim this control is enabled until the dashboard or authenticated Management API update succeeds and the advisor is rechecked.

Reference: https://supabase.com/docs/guides/auth/password-security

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
