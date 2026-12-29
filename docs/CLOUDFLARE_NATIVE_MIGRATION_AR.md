# BidLens AI — Cloudflare-native migration plan

> **وثيقة تاريخية وليست حالة تشغيل مباشرة:** أُعدّت هذه الخطة في 2026-12-26 على فرع هجرة قديم. بعض الأرقام وأسماء الملفات وحالة الموارد أدناه تغيّرت منذ ذلك التاريخ. المرجع الحالي هو [سجل المصدر الواحد والجرد المباشر](SINGLE_SOURCE_OF_TRUTH_AR.md). لا تُنفّذ أوامر الترحيل من هذه الوثيقة قبل إعادة التحقق من الحالة الحالية.

**Status:** Phase 1 isolated foundation in progress; no production resources changed.
**Branch:** `migration/cloudflare-native`
**Baseline:** `main` at `9f77c00e00f685b63e51e4498cd28209b535793a` (2026-12-26).
**Target operating model:** GitHub is the sole source of code, reviews, CI and releases. Cloudflare is the intended runtime and data platform. Render and Supabase remain live only as temporary legacy dependencies until a verified cutover.

## 1. Verified current-state inventory

### GitHub
- Repository: `karwiahmed09-del/AhmedKarol-AI-`; default branch: `main`.
- CI workflows include Python tests and Docker build; CodeQL and Dependabot configuration are present.
- Existing Cloudflare worker source is `cloudflare/worker.mjs`; Wrangler config is `wrangler.toml`.
- PR #17 (Turnstile integration) is still open and unmerged. Its implementation sends CAPTCHA tokens to Supabase Auth; it is not yet a Cloudflare-native server-side Siteverify implementation.

### Runtime
- Render service `ahmedkarol-ai-mcp` is active on the free plan in Frankfurt, auto-deploying from `main`. Its current health route is `/health`.
- Cloudflare Worker `bidlens-ai-edge` is deployed on workers.dev. Its verified bindings show Workers AI only; no D1, R2, KV, Durable Objects or Queue binding was observed.
- The Worker currently forwards ordinary requests to the Render origin. Its AI chat route verifies organization membership by calling the Supabase `customer-portal` Edge Function. Therefore, the Worker is not yet an independent application backend.

### Supabase
- Project is active and healthy in `eu-central-1`, PostgreSQL 17.
- The database contains 18 public application tables and 3 private application tables, plus Supabase-managed Auth, Storage and Cron schemas.
- Verified key row counts include: `public.opportunities` 34,431; `auth.users` 1; `storage.objects` 3; `public.organizations` 1; `public.organization_members` 1; `public.tender_document_analyses` 4; assistant conversations 1 and messages 4.
- The project has 40 recorded Supabase migrations and 3 active Edge Functions: `bidlens-api` v40, `customer-portal` v27, and `document-intelligence` v36.
- Supabase currently has 34,431 opportunities across seven sources. The isolated D1 copy now matches the total and per-source row counts, but its status distribution is not yet identical: D1 has 20 more open and 20 fewer closed records.
- Seven PostgreSQL Cron jobs are present. At least one scheduled job calls the Supabase Edge API and reads a private runtime secret.
- Supabase security advisor currently reports **Leaked Password Protection Disabled**. This is not fixed by Cloudflare Turnstile or by merely moving the Worker.

## 2. Target architecture

- **GitHub:** source of truth, protected review flow, tests, CodeQL, dependency updates and release history.
- **Cloudflare Workers:** public web/API/MCP runtime and all server-side authorization.
- **D1:** relational application data after explicit PostgreSQL-to-SQLite schema conversion.
- **D1 chunked BLOB storage:** private tender documents for the initial free-tier MVP, with organization-scoped authorization, 1 MiB chunks, checksums and a 350 MiB global quota. R2 remains a future scale-out option only if explicitly approved.
- **Queues + Cron Triggers:** ingestion, notifications, document processing and scheduled refreshes.
- **Workers AI:** retain where model quality and workload tests justify it.
- **KV:** only for cache/session-adjacent ephemeral state, never as the authoritative relational store.

GitHub Pages alone is not a backend and is not a substitute for Workers.

## 3. Migration blockers and design requirements

1. **PostgreSQL to D1 is not a direct dump/restore.** Convert data types, identity/sequence behavior, JSONB, timestamps, indexes, constraints, triggers, functions, RPCs and SQL queries to SQLite/D1 semantics. Audit every migration before generating the D1 schema.
2. **Tenant security must be reimplemented.** D1 does not provide PostgreSQL RLS. Every private read/write must pass authenticated user identity, organization membership, role checks and object ownership inside trusted Worker code. Never rely on browser-supplied organization IDs.
3. **Authentication is the critical path.** Replace Supabase Auth only after choosing and implementing a supported identity/session design. Required controls: strong password hashing, email verification, password reset, refresh-token rotation, session revocation, rate limiting, tenant RBAC and audit events. Cloudflare Access is not assumed to be a customer-SaaS login replacement. The branch includes a free HIBP Pwned Passwords k-anonymity check for Better Auth password creation/reset/change; only a five-character SHA-1 prefix is sent, and the check fails closed. This is not deployed and does not change the live Supabase Auth advisor warning.
4. **Turnstile must be verified server-side.** The Worker must call Cloudflare Siteverify and bind the token to the relevant action/hostname before allowing signup, login or password reset. A browser-only widget is insufficient.
5. **Scheduled work must be preserved.** Inventory all seven Cron jobs and move each to a Worker Cron Trigger and/or Queue consumer with retries, idempotency, dead-letter handling and observable run status. One 15-minute deadline-expiry handler is now implemented and tested in the branch; it is not deployed. The other six jobs remain on Supabase.
6. **Private files require a controlled move.** Three private objects (151,902 bytes total) remain in Supabase Storage. A free-tier D1 chunked-BLOB implementation has been added to the migration branch: 1 MiB chunks, 50 MiB per file, SHA-256 verification, organization-scoped reads, uploader/admin deletion, and a 350 MiB global quota. It is code-only until CI passes and the migration is deliberately applied to the development D1 database. D1 Free is limited to 500 MB per database and 2 MB per BLOB/row, so this is an MVP storage path, not a high-volume object-store replacement.
7. **External-source ingestion and AI calls need parity tests.** Port the three Edge Functions and verify every source adapter, pagination cursor, timeout, retry and secret use.

## 4. Safe execution sequence

- **Phase 0 — discovery (recorded here):** map GitHub, Render, Worker, Supabase schema, migrations, functions, data counts, cron and security findings.
- **Phase 1 — isolated foundation (in progress):** add D1 schema, tenant checks, expiry automation, password-breach checks, chunked private-file storage and tests on this branch. Existing development D1/Worker resources are used; new migrations are not yet applied to the deployed development database. No live traffic changes.
- **Phase 2 — parity implementation:** complete auth lifecycle, document routes, API/MCP, all ingestion adapters and the remaining scheduled jobs. Avoid paid subscriptions or paid plans without explicit approval.
- **Phase 3 — parity implementation:** port API, MCP, auth, document intelligence and ingestion. Add tenant-isolation, auth lifecycle, rate-limit, Turnstile Siteverify and data-integrity tests.
- **Phase 4 — copy and shadow verification:** take recoverable backups; copy data and objects; compare per-table counts, key relationships, representative records and file checksums. Run read-only shadow comparisons while the legacy system remains authoritative.
- **Phase 5 — controlled cutover:** switch traffic only after all acceptance tests pass and the user explicitly approves the production cutover. Keep Render/Supabase available for rollback during the agreed observation window.
- **Phase 6 — retirement:** remove old services only after rollback is no longer required, backups are verified, and explicit approval for irreversible deletion is obtained.

## 5. Acceptance gates (must all pass before cutover)

- All public/private table mappings and constraints accounted for; no silent data loss.
- All 34,431 currently observed opportunity rows reconciled, with exact final counts captured at migration time.
- Every customer route enforces tenant membership and role authorization; automated cross-tenant denial tests pass.
- Signup, login, email confirmation, password reset, session refresh/revocation and Turnstile server verification pass end-to-end.
- All three Edge Function responsibilities and seven scheduled jobs have tested replacements.
- Private document upload, download, analysis and deletion pass with D1 chunk storage, checksum verification, tenant isolation and quota enforcement.
- MCP, health, search, source ingestion and AI chat pass production-like tests.
- GitHub CI passes on the exact release commit; live Cloudflare release SHA and health/user journeys are verified.
- A tested backup and rollback procedure exists.

## 6. Explicit non-actions

The migration branch does **not** change DNS or production Worker routes, deploy the new storage/auth code, migrate production data or private file bytes, merge this PR, disable Render/Supabase, or delete any resource. The existing development Worker and D1 database remain isolated; new D1 storage migrations have not been applied to the live development database.


## Free-tier document storage design (2026-12-27)

The branch now includes `cloudflare/migrations/0003_private_document_storage.sql` and `cloudflare/src/document-storage.ts`.

- D1 Free limits used for this design: 500 MB per database, 5 GB total account storage, and a 2,000,000-byte maximum BLOB/row. The Worker Free request-body limit is 100 MB. See https://developers.cloudflare.com/d1/platform/limits/ and https://developers.cloudflare.com/workers/platform/limits/.
- Each document is split into 1 MiB BLOB rows; the application limit remains 50 MiB per file.
- The database enforces a 350 MiB aggregate file quota, leaving headroom below D1's 500 MB database ceiling.
- Uploads are transactional; downloads verify chunk count, total byte size and SHA-256; reads are scoped by organization; deletion is restricted to the uploader or an authorized organization admin.
- The helper functions are not exposed as HTTP routes yet. Routes must call Better Auth session validation and the tenant membership/role resolver before invoking storage operations.
- CI must pass against real SQLite migrations and tests before the migration is applied to the development D1 database. A live 50 MiB upload/download test and storage-usage monitoring are required before enabling customer uploads.
- If usage approaches the 350 MiB cap or concurrency/throughput requires it, evaluate R2 only after an explicit cost approval; do not silently activate a paid product.


## Cloudflare PR preview pipeline (2026-12-27)

The Workers Builds trigger for PR #18 was corrected to use the `cloudflare/` package directory and `wrangler.bidlens.toml`, rather than the production `wrangler.toml`. It now installs dependencies, runs typecheck and all Worker tests, then invokes `wrangler preview`.

- Build: `989b3c80-5389-44a5-a123-16e1b86ebdbb` — success.
- Preview: https://migration-cloudflare-native-bidlens-ai-edge.bidlens-ai.workers.dev
- Unique build URL: https://095978ea-bidlens-ai-edge.bidlens-ai.workers.dev
- Preview uses the isolated development D1 database and a non-production APP_URL. It does not receive `BETTER_AUTH_SECRET` or production Supabase credentials, so auth routes remain unavailable in this preview.
- This is a preview build only. The production Worker and the separate development Worker deployment lists were unchanged by this build. The preview has not yet received an external HTTP smoke test from this environment.
