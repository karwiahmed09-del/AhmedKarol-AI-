<!-- Current operational source of truth -->
> **Current project baseline (29 December 2026):** [Single source of truth and verified resource inventory](docs/SINGLE_SOURCE_OF_TRUTH_AR.md). This document supersedes older dated snapshots below for current branch, runtime, and infrastructure status. Historical notes remain for migration history only.

# BidLens AI — Global Procurement Intelligence

> **Document processing update — 25 December 2026.** The `document-intelligence` Edge Function is deployed as v35 from GitHub commit `f97b107cf5837315e282656897819dccccef5cb2`. CI for this exact commit passed all three jobs: Python/unit tests, Supabase Edge TypeScript type-check, and production Docker build. The parser derives format from the actual Storage object name (not the client display name), rejects unsupported stored extensions, and reports when PDF pages (over 300) or extracted text (over 1.2 million characters) were truncated. The workspace UI displays these warnings. Post-deploy health returned HTTP 200; an unauthenticated POST returned HTTP 401 as intended. No authenticated live extraction was run in this verification window.


> **Current verified snapshot — 25 December 2026, 20:10 UTC.** This block supersedes older dated snapshots and historical status notes later in this README.
>
> - GitHub `main`: `9fb1f9ed628492b3fc3081ea77ea02b376c54861`. GitHub Actions CI for this exact commit completed successfully (run 51840557988). No open pull requests were found.
> - Supabase project is active. Current Edge Function versions: `bidlens-api` v40, `document-intelligence` v34, `customer-portal` v27. The document-intelligence health endpoint returned HTTP 200 and reports Cloudflare Workers AI as primary and OpenAI as secondary. Its health check deliberately does not probe inference; `openai_chat_available=null` and `ocr_availability_verified=false`. A configured binding/key is not proof that a new customer chat or OCR request succeeds.
> - Cloudflare Worker `bidlens-ai-edge` has the AI binding and enforces a Supabase bearer session plus organization membership before chat inference. Earlier telemetry recorded a successful authenticated Worker chat request, but the current deployed document-intelligence v34 customer round trip has not been re-tested in this verification window.
> - Database security snapshot: RLS enabled on all 18 public tables; no remaining client grants for `TRUNCATE`, `REFERENCES` or `TRIGGER`. Real second-account isolation and full authenticated Storage upload/download/delete acceptance tests remain outstanding.
> - Render remains the web/MCP origin and was not redeployed by the latest Supabase-only and documentation commits. Do not infer that Render serves the latest GitHub commit.
> - Tunisia's HAICOP/TUNEPS automated ingestion is still not enabled; no documented API authorization or reuse permission has been verified. SAM.gov and UNGM credentials, email sender and billing setup also remain unconfigured. Tender-fit scoring is preliminary screening, not a legal eligibility decision.


BidLens AI is an early public beta for discovering procurement notices, matching them against a company's capability profile, and tracking saved searches. It is **not yet a complete worldwide tender feed or a final legal eligibility system**.

## Current deployment

- Website: https://ahmedkarol-ai-mcp.onrender.com/
- Customer workspace: https://ahmedkarol-ai-mcp.onrender.com/app
- Health endpoint: https://ahmedkarol-ai-mcp.onrender.com/health
- MCP endpoint: https://ahmedkarol-ai-mcp.onrender.com/mcp
- Persistent backend: Supabase (Postgres, Auth, Storage, Edge Functions and pg_cron)
- Runtime: Render Docker web service

The latest verified live Render deploy is commit `4f4f1a3bfd6e460cdd1c2f8a838978fefc2f8c06` (deploy `dep-dcmnh9vb9u1s73dth7ug`), live at 2026-12-24 19:56 UTC. The `BIDLENS_RELEASE` health field reports the same commit SHA. Live checks returned HTTP 200 for `/health`, `/`, `/app`, `/api/opportunities?source=CanadaBuys` and `/api/opportunities?source=BOAMP&region=France`; the homepage now exposes both BOAMP and CanadaBuys filters.

## Data index — verified 24 December 2026, 19:53 UTC

| Source | Stored records | Open | Manual review | Closed |
|---|---:|---:|---:|---:|
| TED (EU) | 29,978 | 26,890 | 3,046 | 42 |
| World Bank Procurement Notices | 2,000 | 281 | 1,430 | 289 |
| BOAMP (France) | 1,946 | 1,944 | 0 | 2 |
| CanadaBuys (daily new federal notices) | 33 | 33 | 0 | 0 |
| UK Find a Tender | 150 | 129 | 0 | 21 |
| UK Contracts Finder | 79 | 61 | 0 | 18 |
| HAICOP (Tunisia) | 1 | 1 | 0 | 0 |

**Total:** 34,187 records — 29,339 open, 4,476 requiring manual deadline review, 372 closed.

The TED backfill completed its 27,032-notice cycle; the next rolling refresh is scheduled for the next sync run. BOAMP France is ingested through its official free open-data API: 1,946 notices from the 17–24 December window, paginated across two runs. CanadaBuys is ingested hourly through its official daily “New tender notices” CSV: 33 new federal notices published on 24 December. The feed runs independently of the global tender sync. This is an incremental new-notice feed, not the complete current Canadian open-tender catalogue. All open records passed the current deadline checks: no open record has a missing, unparseable or past calendar date. The Health API reports 558 distinct region values; this is **not** a verified count of countries.

For full source scope, data-quality details and official API references, see [SOURCE_COVERAGE_AR.md](./SOURCE_COVERAGE_AR.md).

## Implemented capabilities

- Public procurement search by keyword and region, with source links.
- Persistent tender index in Supabase.
- Automated ingestion from TED Search API v3, BOAMP France, hourly CanadaBuys daily new federal notices, World Bank Procurement Notices, UK Contracts Finder and UK Find a Tender.
- Customer authentication and organization-scoped workspaces.
- Company capability profiles, saved searches and in-app alerts.
- Preliminary rules-based tender-fit assessments with strengths, risks and missing-information checklist.
- Protected customer portal and private document storage bucket.
- Document text extraction for supported PDF, DOCX, XLSX/XLS, CSV and TXT files; scanned-PDF visual OCR now uses OpenAI Responses PDF input (15 MB per-file cap).
- Company-scoped document-analysis records and copilot conversation storage.
- Read-only MCP search/health tools for compatible external clients.
- GitHub CI for Python tests, Supabase Edge TypeScript checks and Docker build.

## Important limitations

- Coverage is not global completeness. TED, BOAMP France, CanadaBuys, World Bank and UK sources have distinct geographic and procurement scopes. CanadaBuys currently contributes hourly-ingested daily new federal notices, not a complete open-tender backfill. HAICOP currently has one manually added reference only; there is no automated HAICOP/TUNEPS feed.
- SAM.gov requires an official API key; UNGM developer access requires OAuth. Neither is connected.
- Records without a structured deadline are marked `review_required`; they are not confirmed open opportunities.
- Tender-fit scores are transparent keyword/geography/completeness screening aids, not legal, financial or technical eligibility decisions, and not win-probability predictions. The 63/100 demonstration used a synthetic company profile and must not be used for a real bid.
- RLS isolation was transaction-tested: a simulated second organization without membership was invisible to the signed-in owner. A true second-user test and real Storage upload/download/delete lifecycle test still require a second authenticated account/session.
- The OpenAI key variable exists, but a real API generation test returned HTTP 401 (`invalid_api_key`). The health endpoint now correctly reports `ai_configured=false` and `ocr_enabled=false`; OCR code is deployed but cannot run until a valid provider key is installed.
- SAM.gov adapter is deployed and key-gated; the API key is not configured, so no SAM notices have been imported. UNGM OAuth, HAICOP/TUNEPS authorized feeds, Resend sender credentials and Paddle vendor credentials/price IDs are not configured. No external integration is reported active without credentials.
- Supabase organization is on the Free tier. Supabase documents leaked-password protection as Pro+ only; the warning cannot be removed on the current tier through SQL or app code.
- Render's autoDeploy setting is On Commit, but it did not catch up after 63 GitHub commits. A verified manual deploy brought the app to commit `e9336e23`; `/health`, `/api/opportunities` and `/app` returned HTTP 200. Runtime code is live; documentation/test-only commits after that do not change the app container.

## Cloudflare Edge — Git-connected deployment

- Cloudflare Worker: https://bidlens-ai-edge.bidlens-ai.workers.dev
- The Worker is a reverse-proxy edge layer in front of the existing Render Python application. Render remains the origin for the website, customer portal and MCP transport; Supabase remains the persistent database, authentication, storage, Edge API and scheduled-ingestion platform.
- Public GET requests to `/health` and `/api/opportunities` are eligible for short edge caching (10 seconds for health, 20 seconds for public search). Requests carrying Authorization or Cookie headers bypass cache. Customer workspace and MCP routes are not cached.
- Cloudflare Workers Builds is connected to this GitHub repository (`main`) with automatic builds enabled. Production builds watch only `cloudflare/**` and `wrangler.toml`; build caching is enabled. This avoids redeploying the edge Worker for unrelated Python or database changes.
- Worker source of truth: [cloudflare/worker.mjs](./cloudflare/worker.mjs); deployment config: [wrangler.toml](./wrangler.toml).
- The first Git-connected build from commit `56a13ede242ce692ac796bdbfb0252980e287621` completed successfully and produced Worker version 3 on 25 December 2026. GitHub CI run 325 also completed successfully, including Python tests, Supabase Edge TypeScript checks, Docker build and Worker syntax validation.
- Important: this is an edge proxy/cache layer, not a full migration of the Python app to Cloudflare Pages. The Pages project list is empty; the customer portal and MCP remain served by Render. The Worker deployment is verified in Cloudflare control-plane metadata, but a complete external browser acceptance test of login, search, file upload and MCP through the Worker URL is still pending.

## Architecture

- **GitHub:** source code, SQL migrations and CI.
- **Supabase:** Auth, Postgres, RLS, Storage, Edge Functions, private secrets, cron and tender index.
- **Render:** current website and Python MCP runtime; do not retire until an alternative is deployed and tested.

## Data attribution

World Bank Procurement Notices data is attributed to the World Bank and used under CC BY 4.0. BidLens AI is independent and is not affiliated with TED or the World Bank.

## Local development

```bash
python -m pip install -r requirements.txt
python -m app.server
```

## Administration links

- GitHub: https://github.com/karwiahmed09-del/AhmedKarol-AI-
- Supabase: https://supabase.com/dashboard/project/kqnlpbqmlxwcjvaqujic
- Render: https://dashboard.render.com/web/srv-dclc87gn74is73a1il60


## Verified platform snapshot — 24 December 2026

- Supabase stores **30,763** procurement records across TED (28,684), World Bank (2,000), UK Find a Tender (149), UK Contracts Finder (79) and one manually referenced HAICOP record.
- Search returns 30,544 non-closed records by default; 375 closed records are excluded. 26,068 are marked open and 4,476 require manual review.
- The 34 migration files now match all 34 migrations recorded as applied in Supabase.
- All three Supabase Edge Functions are active. The latest Render app deployment is live and its health, search and customer portal endpoints returned HTTP 200.
- CI includes Python tests, inline JavaScript syntax and DOM-ID checks, Supabase Edge TypeScript checks, and a production Docker build.
- Remaining launch blockers are listed in [PROJECT_AUDIT_AR.md](PROJECT_AUDIT_AR.md): invalid OpenAI key, provider credentials for SAM.gov/UNGM/Resend/Paddle, Tunisian source access authorization, authenticated file lifecycle and second-user acceptance tests, and Supabase Auth leaked-password protection on the Free plan.


- Latest manual ingestion cycle (24 Dec 2026, 13:20–13:21 UTC) completed successfully: 30 TED pages processed, 7,312 TED upserts and 2,000 World Bank upserts; net database growth was 150 records. TED backfill remains in progress at 14,596 / 27,032 notices. SAM.gov imported zero records because its API key is not configured.


## Three-platform integration — verified 24 December 2026, 14:32 UTC

- GitHub repository `karwiahmed09-del/AhmedKarol-AI-` on `main` is the source connected to the Render web service.
- Render's `BIDLENS_DATA_API_URL` points to the Supabase `bidlens-api` Edge Function. Live HTTP checks from the Supabase project to Render health, Render search and Supabase health all returned HTTP 200; Render and Supabase health both reported 31,197 indexed opportunities.
- Supabase project `BidLens-AI` is ACTIVE_HEALTHY in Frankfurt; active Edge Functions: `bidlens-api` v33, `customer-portal` v17 and `document-intelligence` v10.
- The customer workspace includes an AI assistant interface. However, the latest document-intelligence health check reports `ai_provider_status=invalid_api_key` and `ocr_enabled=false`; UI presence is not proof of successful live generation.
- A Render Blueprint `BidLens AI — GitHub + Render` has been created and planned with adoption of the existing service. It is pending owner approval; no infrastructure changes have been applied by that plan. The Render workspace currently has no Render Project grouping, and Supabase remains an external managed backend connected by API.


## AI assistant resilience update — 24 Dec 2026

- Supabase `document-intelligence` v12 is deployed and active.
- Assistant status now verifies the OpenAI provider rather than treating a merely present key as valid; chat falls back to clearly labeled, source-grounded document retrieval when generation is unavailable.
- Health check returns HTTP 200 with `ai_configured=false` and `ocr_enabled=false` because the current key returns `invalid_api_key`; unauthenticated POST remains HTTP 401.
- Full generative AI and scanned-PDF OCR remain disabled until a valid OpenAI API key is configured.


## Free-tier AI fallback — verified 25 December 2026

- Cloudflare Worker `bidlens-ai-edge` is deployed as version 7 with the Workers AI binding and a Supabase publishable key.
- The private `/__bidlens-ai/chat` route requires a Supabase bearer session and verifies company-workspace membership through `customer-portal?action=bootstrap` before inference. It caps request context at 28,000 characters and output at 1,000 tokens.
- The Supabase `document-intelligence` Edge Function is active at version 15. It tries OpenAI when valid, then falls back to the authenticated Cloudflare Workers AI route when the OpenAI key is missing or invalid; if both providers fail, it returns source-grounded document excerpts instead of inventing an answer.
- Model selected after live inference checks: `@cf/meta/llama-3.3-70b-instruct-fp8-fast`. Direct Cloudflare inference tests passed in English and Arabic. This validates model availability, not a complete authenticated customer-chat round trip.
- Cloudflare Workers AI currently includes 10,000 Neurons per account per day at no charge; the Free plan stops further inference when the daily allocation is exhausted. It is not unlimited. See [Cloudflare Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/).
- The customer portal now uses `window.location.origin` for email confirmation and password-reset redirects, and document-intelligence CORS permits the Cloudflare proxy origin.
- Render deployment `dep-dcn4cv4s728c73d64bmg` is live on commit `adee47957e7a50e92d4703ca0de1897d3f59cd68`; GitHub CI run #330 passed all three jobs. Cloudflare Workers Build from commit `a2185057a14d2873f4e2aba8e21b539cc99673c9` succeeded and deployed Worker version 7.
- Remaining validation: a real signed-in customer's end-to-end assistant request through the Worker, storage upload/download/delete lifecycle, and second-organization isolation with a separate real account. Scanned-PDF visual OCR still depends on a valid OpenAI key; Workers AI text chat does not automatically enable scanned-PDF OCR.


## Assistant runtime fix — 25 December 2026

- Reproduced from customer screenshot: assistant returned `aiProviderStatus is not defined` while the banner incorrectly indicated generative AI was active.
- Root cause addressed at the Supabase Edge Function provider orchestration layer: provider status is now explicitly initialized in the chat request scope and returned consistently. Conversation history is fetched independently of OpenAI key availability.
- OpenAI is attempted first when configured. On missing key, provider error, timeout, or empty response, the function now calls the authenticated Cloudflare Worker endpoint `/__bidlens-ai/chat`; the Worker independently validates the Supabase bearer session and organization membership before Workers AI inference.
- If both providers fail, the function returns grounded document excerpts with an explicit provider status instead of throwing an undefined-variable error or fabricating a response.
- Context controls: 4 prior messages, 1,000 characters each, 16,000 characters of document context. Supabase Edge Function `document-intelligence` deployed successfully as version 16 (ACTIVE) on 25 Dec 2026.
- The Worker hostname and AI binding were verified from Cloudflare's deployed architecture. Full customer-path verification still requires a signed-in browser request; deployment success alone is not proof of that round trip.


## Verified free AI fallback and data readiness — 25 Dec 2026

- Cloudflare deployed settings read-back confirms the `bidlens-ai-edge` Worker has an active AI binding named `AI`, observability enabled, and a deployed version receiving 100% traffic.
- Cloudflare telemetry records a real authenticated `POST /__bidlens-ai/chat` with HTTP 200 and successful Worker outcome (4.6 s wall time). The Worker code returns HTTP 200 only after receiving a non-empty generated answer from Workers AI.
- Supabase Edge logs record matching `document-intelligence` POST 200 responses on version 17. The latest assistant exchange is persisted in `bidlens_assistant_messages`, proving the request, fallback response, and database save completed.
- OpenAI currently returns 429. Chat does not depend on OpenAI availability because Cloudflare Workers AI is the fallback. OpenAI-dependent scanned-PDF visual OCR remains unavailable while the OpenAI quota/key issue persists; text-based PDF, DOCX, XLSX, XLS, CSV and TXT extraction is implemented.
- Database snapshot: 34,293 procurement opportunities; 0 analyzed tender documents; 1 tender assessment; 4 assistant messages. The latest user test was explicitly hypothetical and had no tender source document, so the assistant correctly refused to invent eligibility conditions, guarantees or risks.
- Next meaningful acceptance test: upload a real tender PDF with selectable text, verify extraction status and extracted text, then ask the assistant to cite exact requirements from that file. Test a scanned PDF separately because visual OCR currently depends on OpenAI.


## RFP and competing bid analysis

The `migration/cloudflare-native` development branch now includes an authenticated RFP/bid analysis workspace at `/bid-analysis`. It adds bounded PDF/DOCX/XLSX/CSV/TXT extraction, evidence-linked requirement detection, an optional Cloudflare Workers AI enrichment layer, deterministic scoring, risk flags, same-currency price comparison, English/French/Arabic/Spanish/German UI, JSON export and print-to-PDF reporting.

- Architecture, assumptions, API examples, scoring and security limits: [`docs/BID_ANALYSIS.md`](docs/BID_ANALYSIS.md)
- Runtime dependencies: `requirements.txt`
- Test dependencies: `requirements-dev.txt`
- Test suite: `tests/test_bid_analysis.py`
- Reproducible mock documents: `samples/`

The new analysis API validates the Supabase bearer session and workspace membership for each request. Uploaded bytes are transient and are not persisted by these routes. Scores are preliminary evidence-based screening indicators, not legal eligibility or award decisions. OCR for scanned PDFs is not claimed as complete.
