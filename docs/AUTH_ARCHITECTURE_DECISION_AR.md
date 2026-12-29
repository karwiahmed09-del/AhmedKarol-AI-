# BidLens AI — Authentication architecture decision

**Decision status:** recommended for the Cloudflare-native migration; implementation spike and end-to-end tests are still required.  
**Decision date:** 2026-12-26

## Context

The current application uses Supabase Auth, JWT validation in Edge Functions, organization membership tables and PostgreSQL RLS. The target is a Cloudflare Worker + D1 application with no Supabase runtime dependency. D1 does not provide PostgreSQL RLS, so authentication and authorization must be implemented as separate, explicit layers.

## Recommended choice: Better Auth with native D1 adapter

Use Better Auth's built-in D1/Kysely integration directly against the D1 binding. This avoids introducing a separate hosted identity provider or a second database. Better Auth supports email/password and session management; its Cloudflare guide documents Worker-specific requirements.

Implementation constraints:
- Create one Better Auth instance per request/environment lifecycle in the supported Cloudflare pattern; do not retain request-bound database clients globally.
- Add `nodejs_compat` explicitly in Wrangler configuration for compatibility clarity. The current compatibility date is newer than the date from which Cloudflare enables Node.js compatibility by default.
- Store `BETTER_AUTH_SECRET`, mail credentials and Turnstile secret as Worker secrets, never as vars or committed files.
- Configure trusted origins and secure cookies for the final application hostname.
- Read client IP from `CF-Connecting-IP` for rate limiting; do not trust arbitrary `X-Forwarded-For`.
- Do not use Workers KV as Better Auth's secondary session store: its consistency/atomicity/TTL characteristics do not satisfy the documented secondary-storage contract.
- Use Better Auth's generated schema for its own user/session/account/verification tables. Do not hand-edit generated auth tables without a migration.
- Keep BidLens business tables separate. `user_profiles.id`, `organization_members.user_id`, invitations and admin records will reference the new Better Auth user ID.
- Use a custom ID generator only if the migration spike proves it is supported safely; preserving the existing UUID for the single current account is desirable but not a blocker.

## Turnstile enforcement

The browser widget alone is not security enforcement. Before Better Auth processes signup, password login or password-reset requests, the Worker must:
1. Require a fresh Turnstile response token.
2. POST the token and server-held secret to Cloudflare Siteverify.
3. Include the visitor IP from `CF-Connecting-IP` where available.
4. Reject invalid, expired, duplicate or mismatched-action tokens.
5. Never log the token or secret.

Tokens are short-lived and single-use. The current open PR #17 only forwards CAPTCHA tokens to Supabase Auth, so it must not be merged as the final Cloudflare-native implementation.

## Existing-account migration

- Do not copy Supabase internal Auth tables, refresh tokens or session records into D1.
- Do not assume the current password hash is portable or compatible.
- Preserve the current user UUID only if Better Auth's supported ID generation and user import path can do so without bypassing its invariants.
- Otherwise map the legacy user UUID to the new Better Auth ID in a restricted migration table and rewrite all foreign keys deterministically.
- Require a password reset / re-verification flow for the existing account unless a separately tested hash migration is proven safe.
- Do not create a production identity record or send an email during the design phase.

## Email delivery

Better Auth's email verification and password reset require a working mail transport. The current project documentation says mail delivery is not yet fully configured. Implement a provider adapter (Resend is already referenced by the legacy code) but do not claim delivery until a real credential and verified sender are installed and a live test email succeeds.

## Acceptance tests for the implementation spike

- New user signup, email verification, login, logout, session refresh, password reset and revocation.
- Invalid/expired/replayed Turnstile token rejected before any auth mutation.
- Rate limiting uses the actual Cloudflare client IP and fails safely.
- Cookies are secure, HttpOnly and correctly scoped; CSRF/origin protections are tested.
- Cross-tenant access attempts fail for every organization-scoped route, even with a valid session.
- Platform-admin checks are independent of organization membership.
- User ID mapping and password-reset migration are tested with a non-production fixture.
- No secrets appear in GitHub, browser bundles, logs or API responses.

## References reviewed

- Better Auth Cloudflare guide: https://better-auth.com/docs/guides/cloudflare
- Better Auth database concepts and D1 support: https://better-auth.com/docs/concepts/database
- Better Auth email/password setup: https://better-auth.com/docs/installation
- Cloudflare Turnstile server-side validation requirements: https://developers.cloudflare.com/turnstile/get-started/

## Revisit conditions

Reconsider this choice only if the compatibility spike fails on Cloudflare Workers/D1, if the project requires an identity feature Better Auth cannot safely provide, or if a managed identity provider materially reduces operational risk without violating the Cloudflare-only target.
