# BidLens AI — Global Procurement Intelligence

BidLens AI is an early public beta for discovering public procurement notices from official sources and tracking opportunities that match a company's saved searches.

## Live deployment

- Public website: https://ahmedkarol-ai-mcp.onrender.com/
- Customer workspace: https://ahmedkarol-ai-mcp.onrender.com/app
- Health endpoint: https://ahmedkarol-ai-mcp.onrender.com/health
- MCP endpoint for compatible external AI clients: https://ahmedkarol-ai-mcp.onrender.com/mcp
- Persistent data and authentication: Supabase project in EU Central
- Hosting: Render web service (current website and MCP runtime)

The MCP endpoint is a protocol endpoint for compatible clients, not a browser chatbot. The website's main call to action opens the customer workspace.

## Data index — audit snapshot, 24 December 2026

The persistent opportunities table contains 3,499 unique records at the latest verified check (2026-12-24 10:44 UTC):
- TED (European Union): 2,271 indexed notices; 2,269 marked open.
- World Bank Procurement Notices: 1,000 most recently indexed records; 885 marked open.
- UK Contracts Finder: 79 unique notices; 62 marked open.
- UK Find a Tender: 149 unique notices; 128 marked open.

TED and World Bank sync through the protected Supabase Edge API; the latest scheduled global sync completed successfully at 06:15 UTC. UK Contracts Finder and UK Find a Tender are fetched through Supabase database egress and processed by private SQL functions because their public OCDS APIs work from database egress. All five pg_cron jobs are active and their latest recorded runs succeeded: the global sync at minute 15, Contracts Finder fetch/process at minutes 20/25, and Find a Tender fetch/process at minutes 27/32, 37 and 42, every six hours. The health API reports per-source counts and open counts; region labels are not equivalent to sovereign countries. A manual production sync was verified at 10:44 UTC, importing 1,000 TED and 1,000 World Bank notices; the scheduled six-hour jobs remain active. Deadline fields are absent from many TED and World Bank notices (1,370 TED, 697 World Bank); the UI labels these as "not listed" and users must verify the issuing authority's notice before bidding.

These are indexed public notices, not a complete global tender feed. Users must verify amendments, eligibility and deadlines at the issuing authority's source.

## Implemented capabilities

- Public tender search by keyword and region, with official source links.
- Persistent procurement index in Supabase Postgres.
- Official-source ingestion from TED Search API v3, World Bank Procurement Notices API, UK Contracts Finder OCDS API and UK Find a Tender OCDS API.
- Customer authentication using Supabase Auth.
- Customer workspace creation with an owner membership.
- Organization-scoped saved tender searches and row-level security.
- Matching of saved searches against open indexed opportunities.
- In-app alerts stored per user, with duplicate prevention.
- Protected customer-portal Edge Function requiring a valid user JWT.
- Separate platform-administrator registry and restricted owner console.
- Manual procurement sync gated by a private 256-bit shared credential; scheduled sync uses the same protected path.
- Server-role-only database RPCs for platform-admin checks and sync credential retrieval.
- Indexes for previously unindexed foreign-key columns.
- Read-only MCP tools for procurement search and data health; ingestion is controlled by the authenticated owner console and Supabase scheduler.
- GitHub source control and Render deployment.

## Known limitations and launch requirements

- Supabase Auth Site URL still needs to be changed from `http://localhost:3000` to `https://ahmedkarol-ai-mcp.onrender.com`; Additional Redirect URLs should include the production root and `/app`. Until this dashboard setting is confirmed, email confirmation and password-reset links may fall back to an incorrect URL.
- Supabase Auth leaked-password protection remains disabled and must be enabled in Auth security settings.
- The owner account is confirmed, and a default `BidLens AI` workspace has been created with the account assigned the `owner` role and the free plan.
- In-app alerts are implemented; outbound email, SMS and WhatsApp delivery are not implemented.
- Subscription tables and plan labels exist, but pricing, checkout and payment collection are not implemented.
- The embedded company copilot and document-intelligence pipeline are implemented. The document-intelligence health endpoint currently reports that an OpenAI API key is configured, but a signed-in generative request has not yet passed acceptance testing. Scanned-document OCR is not enabled. The `/mcp` endpoint is for external MCP-compatible clients and should not be presented as a browser chat button.
- A private Supabase Storage bucket for procurement documents is provisioned with organization-scoped RLS. The customer document UI for upload/list/download/delete is deployed on Render; signed-in end-to-end testing of actual file operations remains pending. AI document reading, compliance/eligibility analysis, bid drafting and bid submission are not implemented.
- Active sources: TED, World Bank Procurement Notices, UK Contracts Finder and UK Find a Tender. SAM.gov needs an API key; UNGM needs OAuth credentials; HAICOP/TUNEPS access and reuse conditions remain to be validated. These sources are not yet connected.
- Matching is transparent keyword/region matching, not a legal eligibility decision or a trained AI ranking model.
- The unused local SQLite database and in-process scheduler prototypes have been removed; all persistent customer and tender data lives in Supabase.

## Architecture and platform responsibilities

- **GitHub** is the source-of-truth repository: application code, Supabase Edge Functions, SQL migrations, tests and CI. It is not a runtime server.
- **Supabase** is the persistent backend: Postgres, Auth, RLS, Edge Functions, private secrets, pg_cron and the tender index. A private `bidlens-documents` bucket is provisioned (50 MB/file limit, PDF/Office/text MIME allowlist) with organization-member access and owner/admin deletion policies. The upload/list/download/delete interface is included in the live Render deploy; actual upload/download/delete still needs a signed-in acceptance test.
- **Render** currently runs the Python Streamable HTTP MCP server and serves the landing page/customer portal. It is not the database and must not be treated as durable storage.
- Supabase Edge Functions are API/data-processing runtimes, not general frontend hosting: HTML responses are rewritten to plain text on the normal project URL. Supabase custom domains are a paid API-domain feature and are explicitly not intended for hosting frontend apps. GitHub Pages is also unsuitable for this commercial SaaS because GitHub policy excludes sites primarily facilitating commercial transactions or commercial SaaS, and Pages cannot run Python server code.
- The public data API is read-only for health/search, supports source filtering and offset pagination, and reports source coverage. Privileged TED/World Bank ingestion is gated by a private 256-bit secret; the authenticated owner console can request manual sync, while pg_cron runs the six-hour schedule. UK Contracts Finder and UK Find a Tender ingestion run via private database functions because their public APIs are reachable from Supabase database egress; the contracts data API rejects Edge Function egress.
- The public MCP tool surface is now read-only for tender search/status. The previous local SQLite write tools and duplicate in-process sync scheduler were removed from production exposure.\n- Company capability profiles are stored per workspace with RLS; owner/admin users can save sectors, geographic coverage, keywords, delivery capabilities, certifications and optional turnover.\n- Tender-fit assessments compare company terms, geography, deadline availability and record completeness using a transparent rules-based score; reports are saved per workspace with a pre-bid checklist, strengths, risks and missing information. This is preliminary screening, not an AI legal decision or a win-probability prediction.\n- The owner workspace includes a Tender Intelligence view. Public tender cards link to the assessment flow after sign-in.\n- LLM-based tender-document extraction, clause-by-clause compliance review, bid drafting and statistical win-probability models remain pending; they require a configured model provider and secure API credential, plus document parsing and evaluation tests.

## Data attribution

World Bank Procurement Notices data is attributed to the World Bank and used under CC BY 4.0. BidLens AI is independent and is not affiliated with TED or the World Bank.

## Local development

```bash
python -m pip install -r requirements.txt
python -m app.server
```


## Platform administration and security update — 23 December 2026

The initial platform administrator is provisioned separately from company workspace roles. The platform console is exposed only to that administrator after a server-side database check; ordinary workspace owners do not inherit platform-admin privileges.

The public data API still supports public read-only health/search. The privileged ingestion action now requires a random 256-bit credential held in the non-exposed `private` schema. The six-hour pg_cron job sends that credential without embedding it in GitHub source code. Service-role-only RPCs expose the credential only to backend service-role clients. The public health response no longer includes internal sync error text.

The owner console includes a restricted Platform Administration view with aggregate counts, workspace/subscription summaries, sync status and a manual sync control. CI covers Python compilation/unit tests and Docker image validation. Production migrations are now named to match the versions recorded in the Supabase migration history.

## Remaining external launch dependencies

These cannot be truthfully activated without provider credentials, verified sender domains, commercial decisions or source access:

- LLM provider API key and model choice for document extraction, eligibility analysis and tender Q&A.
- Email provider API key and verified sender domain for outbound notifications and password-related branded mail.
- Payment provider account, legal business details, currency, tax/invoice policy and approved plan pricing.
- API credentials or approved access for SAM.gov; source-specific access/review for UNGM, HAICOP and TUNEPS.
- Supabase Auth production Site URL and leaked-password protection settings.
- End-to-end acceptance tests using a real authenticated browser session and a customer-created saved search.

The current web/MCP process still depends on Render. A migration to another runtime must first prove Streamable HTTP compatibility, browser authentication redirects, health checks and the full customer workflow before the existing service is retired.


## Multi-company SaaS workspace

The product is designed as a multi-tenant SaaS: one platform administrator manages BidLens AI, while each customer company receives an isolated organization workspace. A user can belong to multiple companies and switch the active workspace. New account registration collects the person's name and company name; when email confirmation is enabled, the company name is retained as onboarding metadata and the user completes workspace creation after signing in.

Workspace owners and administrators maintain the private company capability profile. All company members can read that profile and run tender assessments. Company data is scoped by organization membership and RLS; alerts are filtered to the active organization.

Team management supports owner/admin member lists, invitations by hashed one-time token, seven-day expiry, exact invited-email matching, role-limited invitations, cancellation and member removal. Invitation delivery is currently by copyable link; outbound email delivery is not configured.

Known launch dependencies: configure Supabase Auth leaked-password protection (currently flagged by the project security advisor); configure an email provider/template for automatic invitations and account emails; configure a payment provider before charging subscriptions; and complete a real two-account invitation/tenant-isolation acceptance test. Tender document AI extraction and bid drafting remain separate upcoming modules.


## Tender document intelligence and company copilot

- Added a private, company-scoped document analysis pipeline for PDF, DOCX, XLSX/XLS, CSV and TXT uploads. PDF text extraction, Word text extraction and spreadsheet sheet extraction run in the authenticated Supabase Edge Function; scanned PDFs still need OCR.
- Extracted text is stored in `tender_document_analyses`, with detected sections for deadlines, eligibility, bid security, performance security, financial capacity, experience, technical requirements, award criteria, delivery, submission method and certificates.
- Added private company copilot conversations and message history. Every request verifies the Supabase user token and active organization membership. Data tables have RLS; direct client writes are revoked and privileged writes run through the Edge Function.
- The copilot retrieves excerpts from the selected company's analysed documents and company capability profile. The document-intelligence health endpoint reports an `OPENAI_API_KEY` is present in Supabase Edge Function secrets. Actual model invocation still requires a signed-in acceptance test; the interface falls back to grounded source retrieval if the key is absent. Scanned PDFs still require OCR.
- The private storage bucket remains non-public and now accepts CSV MIME type.
- Remaining for full AI production: configure the model provider key, test a real PDF/DOCX/XLSX upload using a signed-in company account, verify cross-company isolation with two independent accounts, and add OCR for scanned PDFs.


## Verified source coverage

See [SOURCE_COVERAGE_AR.md](./SOURCE_COVERAGE_AR.md) for the verified live source counts, health checks, data-quality limits, and integrations that still require credentials or a supported public feed.
