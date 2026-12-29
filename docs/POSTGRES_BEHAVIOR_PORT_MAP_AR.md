# BidLens AI — PostgreSQL runtime behavior port map

**Audit date:** 2026-12-26  
**Source:** live `pg_policies`, `pg_indexes`, `pg_constraint` and `cron.job` inspection. This is the behavioral source of truth for the Cloudflare port; do not treat RLS as a schema-only concern.

## 1. Scheduled jobs to replace

| Existing Cron job | Current schedule (UTC) | Target |
|---|---|---|
| `bidlens-ai-global-sync` | `15 */6 * * *` | Cron Trigger enqueues the global ingestion workflow. |
| `bidlens-canadabuys-new-notices` | `5 * * * *` | Hourly Queue job for CanadaBuys daily-new-notice feed. |
| `bidlens-close-expired-notices` | `*/15 * * * *` | Quarter-hour deadline reconciliation job. Preserve date-only end-of-day semantics. |
| `bidlens-find-tender-fetch` | `27 */6 * * *` | Fetch job for UK Find a Tender. |
| `bidlens-find-tender-process` | `32,37,42 */6 * * *` | Separate processing/retry job; preserve page cursor and bounded pagination. |
| `bidlens-uk-contracts-finder-fetch` | `20 */6 * * *` | Fetch job for UK Contracts Finder. |
| `bidlens-uk-contracts-finder-process` | `25 */6 * * *` | Separate response-processing job. |

These schedules are confirmed in the live database. Preserve their UTC interpretation, idempotency, retry windows, bounded pagination and operational status. Do not replace multiple fetch/process stages with one unbounded cron request.

## 2. Tenant authorization contract

D1 has no PostgreSQL RLS. The Worker must enforce the following rules in trusted server code, using a verified session identity. Every SQL query must scope tenant-owned rows to the authenticated user’s current organization membership; browser-provided `organization_id` is never proof of access.

| Domain | Required authorization behavior |
|---|---|
| User profile | A user can read/update only their own profile. |
| Organizations | Members can read their organizations; admins can update; only a verified creator can bootstrap an organization. |
| Memberships | Members can list memberships in their organization; admins can update/remove members, but cannot remove or demote the owner through ordinary team actions. |
| Saved searches | Members can read/create; creator or organization admin can update/delete, with organization membership checked on every operation. |
| Company profile/capabilities | Members can read; organization admins can create/update; company profile deletion is admin-only. |
| Subscriptions | Organization members can read subscription status; only trusted billing/webhook/admin code can mutate it. |
| Alerts | Only the owning user within a current organization member relationship can read/mark their alert events. |
| Tender assessments | Members can read; writes are server-side only; preserve organization, creator and opportunity linkage. |
| Document analyses | Members can read their organization’s analyses; upload/extraction/update/delete operations stay server-side and validate ownership of the corresponding object. |
| Assistant conversations/messages | User and organization ownership must both match; no cross-user conversation reads. |
| Invitations | No direct client table access. Use hashed token lookup, expiry, target email checks, one-time acceptance and server-side role assignment. |
| Plan catalog | Public read only for plans explicitly marked public. |
| Sync state, platform admins, runtime secrets, source request logs | Never expose to ordinary client sessions. Keep privileged access in server-only code. |

Additional invariants:
- Organization role values are `owner`, `admin`, `member`; invitation roles are `admin` or `member`.
- A member cannot assign or transfer the `owner` role through team-management endpoints.
- Platform-admin status is separate from organization membership and must be independently checked and audited.
- All mutation endpoints use parameterized SQL, validate input and use transactions for multi-row operations.
- Every file operation checks both the authenticated user and the tenant-scoped document record before accessing R2.

## 3. Live constraints to preserve

- Organization name length: 2–160 characters after trimming.
- Saved-search name length: 2–120 characters after trimming.
- Invitation email length: 3–320 characters; invitation role is `admin` or `member`.
- Membership role: `owner`, `admin` or `member`.
- Plan codes: `free`, `starter`, `professional`, `enterprise`.
- Subscription states: `trialing`, `incomplete`, `active`, `past_due`, `canceled`, `paused`.
- Notification frequency: `instant`, `daily`, `weekly`, `off`.
- Assessment score: integer 0–100; readiness is `strong_fit`, `review_required`, `weak_fit` or `insufficient_data`.
- Document extraction state: `pending`, `processed`, `failed`.
- Assistant message role: `user` or `assistant`.
- Opportunity source identity is unique by `(source, source_id)`.
- Invitation token hashes are unique; never persist raw invitation tokens.
- Alert deduplication is unique by `(user_id, match_key)`.
- A company capability record is unique per organization; a tender assessment is unique per organization/opportunity.
- Foreign-key relationships from current `auth.users` must be redirected to the new identity user ID table only after the identity migration design is finalized.

## 4. Index port requirements

Preserve all primary/unique keys and organization/user lookup indexes from the live catalog, including:
- `opportunities(source, source_id)` unique; `(status, published_at DESC)`.
- `organization_members(organization_id, user_id)` unique and `user_id` lookup.
- `saved_searches(organization_id, is_active)` and creator lookup.
- `alert_events(user_id, match_key)` unique and partial unread lookup `(user_id, created_at DESC) WHERE read_at IS NULL`.
- `tender_assessments(organization_id, opportunity_id)` unique; organization/created, creator and opportunity lookups.
- `tender_document_analyses(storage_path)` unique and organization/created plus uploader lookups.
- Conversation/message indexes for organization, user, conversation and chronological access.
- Invitation indexes for organization/created, inviter and unaccepted email/expiry.
- Foreign-key lookup indexes and subscription/plan relationships.

PostgreSQL GIN trigram indexes on opportunity title, buyer, category, region and summary cannot be copied verbatim to SQLite. The search implementation must choose and test a D1-compatible strategy (FTS5 or carefully indexed prefix/normalized search) against actual product query behavior and representative data. Do not claim equivalent substring-search performance until measured.

## 5. PostgreSQL-specific behavior to replace

- `auth.uid()`, `auth.users`, Supabase JWT validation and Auth lifecycle become the selected identity provider plus verified Worker session context.
- `private.is_bid_lens_org_member/admin/creator` and `public.is_bid_lens_platform_admin` become reusable server authorization functions; authorization must occur before data reads/writes.
- `create_bid_lens_organization_for_user` becomes a transaction that creates the organization, owner membership and initial subscription atomically.
- `private.runtime_secrets` becomes Cloudflare Worker secrets; do not copy its secret column to D1.
- `pg_cron` and `pg_net` become Cron Triggers, Queues and explicit outbound fetch handlers.
- `net._http_response` processing becomes persisted job state plus queue retry/dead-letter handling.
- `jsonb_array_elements`, `->>`, `string_agg`, PL/pgSQL and PostgreSQL-specific date/index operators must be rewritten and tested; SQL syntax substitution alone is unsafe.

## 6. Migration gate

Before writing the executable D1 schema:
1. Finish the identity/session design and user ID strategy.
2. Translate every foreign key, unique constraint, check constraint, index and server-side function.
3. Decide how to replace trigram search and test it with a representative opportunity corpus.
4. Design queue message schemas and job idempotency keys for all seven schedules.
5. Add cross-tenant negative tests for every private API action.
