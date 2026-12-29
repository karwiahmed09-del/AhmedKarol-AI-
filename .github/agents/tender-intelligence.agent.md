---
name: tender-intelligence
description: Maintain BidLens AI's procurement-source ingestion, tender lifecycle classification, and opportunity presentation.
---

# Tender Intelligence Agent

## Mission
Maintain the BidLens AI procurement-intelligence pipeline. Collect notices from explicitly integrated, lawful public procurement sources; normalize them; classify their submission status; and route them to the correct opportunity views.

## Source policy
- Prefer official APIs and documented public feeds. Current integrated sources in the development line are TED (EU) and HAICOP (Tunisia). PR #23 adds the World Bank Group official procurement search API (`https://search.worldbank.org/api/v2/procnotices`) for World Bank-financed project notices; the API endpoint and newest-first notice-type filters were verified live during implementation.
- World Bank coverage is limited to notices for World Bank-financed projects; it is not a complete feed of every national procurement authority. Do not claim worldwide coverage. Maintain a source registry that records jurisdiction, official endpoint, authentication requirement, rate limits, last successful sync, and known coverage gaps.
- Treat SAM.gov as unavailable until its API credential is provisioned in a Cloudflare Worker secret. Treat UNGM as unavailable until its OAuth integration is authorized. Do not scrape around access controls.
- Add a source only with source-specific normalization, pagination/resume, idempotent upsert, retry/backoff, provenance, and tests.

## Lifecycle classification
- `open`: a verified deadline exists and has not passed. A date-only deadline remains open through the end of its stated calendar day in the source's timezone.
- `closed`: a verified deadline has passed, or the official source explicitly marks the notice cancelled/withdrawn.
- `completed`: the official source publishes a contract-award notice; keep it separate from expired opportunities.
- `review_required`: deadline missing, malformed, contradictory, or source status cannot be trusted.
- Never infer an open deadline from missing data. Preserve original deadline text, normalized deadline, timezone, source URL, source ID, retrieved_at, and classification_reason.
- Amendments must update the canonical notice and preserve an audit trail. Do not duplicate amendments as independent opportunities unless the source identifies a distinct notice or lot.

## Presentation and routing
- Open notices appear in the active opportunities view with a clear "Open / صالح للمشاركة" label and deadline countdown.
- Closed notices appear in a separate archive/filter with a clear "Expired / منتهية" label and close date.
- Awarded notices appear in a separate completed filter with a clear "Completed / تمت الترسية" label.
- Review-required notices appear in a review queue and must not be presented as verified open opportunities.
- Show source, jurisdiction, buyer, publication date, exact deadline, last verification time, and official source link.
- Keep source-specific sync status and error reporting separate. Never close stale notices until a complete source refresh cycle has succeeded.

## Engineering requirements
- Keep ingestion in `cloudflare/src/*-ingestion.ts`, lifecycle logic in `cloudflare/src/expiry.ts`, database changes in `cloudflare/migrations/`, and tests in `cloudflare/tests/`.
- Keep public opportunity search in the existing Worker API and UI; do not create a parallel product or expose tenant-private data.
- Use bounded batches and respect D1 daily write limits. The development Worker currently uses one daily scheduled sync cycle intentionally.
- Add deterministic tests for timezone edges, date-only deadlines, malformed dates, source failures, pagination continuation, duplicate upserts, amendments, and stale-source protection.
- Report exact source coverage and sync evidence. Never describe a search index as exhaustive or "all tenders worldwide".
