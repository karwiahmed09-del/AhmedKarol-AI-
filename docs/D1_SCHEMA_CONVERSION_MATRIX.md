# BidLens AI — PostgreSQL to D1 conversion matrix

**Audit date:** 2026-12-26  
**Source:** live Supabase schema inspection; 18 public and 3 private application tables.  
**Target:** Cloudflare D1 (SQLite). This is a conversion design, not an executable migration.

## Conversion rules

| PostgreSQL / Supabase type or feature | D1 representation | Required handling |
|---|---|---|
| `uuid` | `TEXT` | Preserve existing UUID strings; generate UUIDs in trusted Worker code. |
| `bigint` / identity | `INTEGER` | Preserve IDs; SQLite integer is signed 64-bit. Reconcile maximum ID and next ID before writes. |
| `integer` | `INTEGER` | Preserve range and check constraints. |
| `boolean` | `INTEGER` (0/1) | Normalize values and enforce CHECK constraints. |
| `numeric` / `numeric(p,s)` | Prefer canonical decimal `TEXT` for exact monetary/turnover values; alternatively integer minor units only after currency/scale is defined. | Never silently coerce financial values to floating point. |
| `timestamptz` / `date` | ISO-8601 UTC `TEXT` / ISO date `TEXT` | Preserve original date-only deadline semantics; normalize timestamps consistently. |
| `jsonb` | `TEXT` containing canonical JSON | Validate with `json_valid()`; preserve arrays/objects and test every query that currently uses JSON operators. |
| `text` | `TEXT` | Preserve source text exactly unless a separate, reviewed data-cleaning migration is approved. |
| RLS / policies | No direct D1 equivalent | Reimplement authorization in Worker service layer; fail closed for every organization-scoped query and file operation. |
| PL/pgSQL functions / RPC | Worker TypeScript functions and parameterized SQL | Port behavior, transactions, authorization and error semantics explicitly. |
| pg_cron / pg_net | Workers Cron Triggers + Queues + outbound fetch | Preserve schedules, idempotency, retries, timeout, cursors and run history. |
| Supabase Storage | R2 | Copy object bytes and metadata; enforce tenant authorization before issuing short-lived access. |
| Supabase Auth | Dedicated identity/session subsystem | Do not copy Supabase-managed auth tables as if they were application tables. Choose migration/reset strategy and verify password/session lifecycle. |

## Live application table inventory

| Current table | Observed rows | D1 treatment |
|---|---:|---|
| `public.opportunities` | 34,340 | Core high-volume table; preserve source/source_id uniqueness, IDs, deadline text and source URLs. Build search/filter indexes from the actual query patterns. |
| `public.company_profiles` | 0 | Preserve for compatibility or explicitly retire after proving no route uses it. |
| `public.content_queue` | 0 | Preserve/port only if still part of product roadmap; do not confuse it with the ingestion job queue. |
| `public.sync_control` | 1 | Port sync locks, source cursors, page-window state and status fields; make updates atomic and lease-based. |
| `public.user_profiles` | 1 | Port to application user profile linked to the replacement identity system. |
| `public.organizations` | 1 | Core tenant table. |
| `public.organization_members` | 1 | Core membership/role table; every private action must check it server-side. |
| `public.saved_searches` | 0 | Port organization ownership, creator, filters JSON and active state. |
| `public.notification_preferences` | 0 | Port per-user preferences and frequency validation. |
| `public.alert_events` | 0 | Port tenant/user ownership, deduplication key and read state. |
| `public.plan_catalog` | 4 | Port plan definitions; preserve monetary precision and feature JSON. |
| `public.subscriptions` | 1 | Port subscription state and provider references; do not fabricate billing state. |
| `public.bidlens_company_capabilities` | 1 | Port tenant-owned capability profile and numeric turnover without precision loss. |
| `public.tender_assessments` | 1 | Port tenant/user/opportunity relationships, score, readiness and assessment JSON. |
| `public.organization_invitations` | 0 | Port only hashed invitation tokens, expiry and acceptance state; never store raw invitation tokens. |
| `public.tender_document_analyses` | 4 | Port metadata/status/text and object key; verify every corresponding file exists in R2 before cutover. |
| `public.bidlens_assistant_conversations` | 1 | Port tenant/user conversation ownership and timestamps. |
| `public.bidlens_assistant_messages` | 4 | Port conversation/tenant/user links, role, content and sources JSON. |

### Private application tables

| Current table | Observed rows | D1 treatment |
|---|---:|---|
| `private.platform_admins` | 1 | Port to a restricted admin-role table with audited access. |
| `private.runtime_secrets` | 1 | **Do not copy secret values into D1.** Move each required value to Cloudflare Worker secrets; keep only non-secret configuration metadata if needed. |
| `private.source_http_requests` | 56 | Port operational request history with retention limits and redaction of sensitive headers/bodies. |

Supabase-managed schemas (`auth`, `storage`, `realtime`, `cron`, `net`, `vault`) are not application tables to bulk-copy into D1. Their required product behaviors must be replaced deliberately.

## Edge Function responsibility map

| Current function | Live version | Actions observed | Target responsibility |
|---|---:|---|---|
| `bidlens-api` | 40 | `health`, `search`, `sync`, `canadabuys-sync` | Worker API plus Queue/Cron ingestion workers. Keep public read routes rate-limited; protect every privileged sync route with a separate secret or authenticated control plane. |
| `customer-portal` | 27 | `bootstrap`, `profile`, `admin-overview`, `admin-sync`, `team`, `invite-member`, `accept-invitation`, `cancel-invitation`, `remove-member`, `company-capabilities`, `assess-tender`, `assessment-history`, `plans`, `create-organization`, `saved-searches`, `save-search`, `delete-search`, `update-search`, `alerts`, `mark-alert-read`, `preferences` | Worker account/tenant API with explicit authorization on every action. |
| `document-intelligence` | 36 | `list`, `history`, `extract`, `chat` | Worker document API; R2 object access; bounded extraction jobs; tenant-scoped assistant history; model calls via Workers AI or approved external provider. |

Environment variable names observed in the functions include external-source credentials, email sender credentials, billing credentials, and AI credentials. Treat all values as secrets: never place them in this document, D1 seed data, GitHub, or browser configuration. Each credential must be inventoried by purpose, tested in the new runtime, and moved to Worker secrets only when its replacement path is ready.

## Required pre-DDL checks

1. Read every applied migration and enumerate all indexes, unique constraints, check constraints, triggers, functions, RLS policies and Cron jobs. The live table list alone does not expose all these semantics.
2. Map each function action to its SQL operations and authorization preconditions.
3. Determine actual maximum identity values, row counts at migration time, table sizes and foreign-key consistency.
4. Determine the exact Storage bucket name, object keys, byte sizes, content types and metadata; verify object bytes, not just database metadata.
5. Define identity provider/session design and user password migration or reset procedure before creating a replacement user table.
6. Design D1 indexes from measured query patterns; do not mechanically port PostgreSQL index syntax or assume PostgreSQL full-text behavior exists unchanged.
7. Add a migration ledger and deterministic import scripts with resumable checkpoints, conflict policy, row-count reconciliation and checksums.

## Current decision

No D1 database or R2 bucket was created by this audit. Do not generate or apply production DDL until the migration semantics above are fully mapped and reviewed. No Supabase or Render resource is disabled or deleted.
