# BidLens AI — RFP and competing bid analysis

## Scope and architecture

This module adds an authenticated, same-origin RFP analysis workspace to the existing BidLens AI application. It does not create a second product or replace the existing tender discovery, Supabase Auth, or organization workspaces.

\`\`\`text
Browser (/bid-analysis)
  ├─ Supabase JS session + organization selector
  └─ Bearer access token
       |
       v
Starlette routes on the existing FastMCP server
  ├─ /api/bid-analysis/config
  ├─ /api/bid-analysis/health
  ├─ /api/bid-analysis/analyze
  └─ /api/bid-analysis/compare
       |
       ├─ Supabase Auth: validate bearer token
       ├─ Supabase PostgREST: RLS-protected organization_members lookup
       |
       v
Document extraction (PDF / DOCX / XLSX / CSV / TXT)
       |
       v
Evidence-based requirement and price extraction
       |
       ├─ Optional Cloudflare Workers AI enrichment
       |    └─ only accepts exact excerpts present in source text
       |
       v
Deterministic scoring + risk register + JSON report
\`\`\`

### Module layout

- \`app/bid_analysis/extraction.py\`: bounded, format-specific document extraction and archive checks.
- \`app/bid_analysis/schemas.py\`: typed domain records and strict structured-output validation.
- \`app/bid_analysis/ai.py\`: optional Cloudflare Workers AI requirement enrichment with source-excerpt verification.
- \`app/bid_analysis/engine.py\`: tender requirement detection, deadline/currency extraction, risk detection, and deterministic bid comparison.
- \`app/bid_analysis/routes.py\`: authenticated API and browser workspace.
- \`tests/test_bid_analysis.py\`: parser, safety, schema, and scoring tests.
- \`samples/\`: mock tender and two competing offers.

The existing \`app/server.py\` registers the module on the existing ASGI application. The existing \`Dockerfile\` already copies the full \`app/\` package.

## Assumptions and technical decisions

1. **Preserve the current product.** The new capability is added to the existing Python/Starlette/FastMCP deployment. No second frontend, database, or paid hosting service is introduced.
2. **Supabase remains the identity provider.** Every analysis request requires a valid Supabase access token and a membership row for the selected organization. The service-role key is not used by this module.
3. **Uploads are transient.** Files are processed in memory and are not retained by these new endpoints. Existing private document storage remains a separate feature.
4. **Deterministic scoring is authoritative.** LLM output never sets prices, dates, or scores. It can suggest requirements only when the returned verbatim evidence excerpt is found in the source document; mandatory status additionally requires an explicit mandatory marker in that excerpt.
5. **Currency safety.** Price ranking is enabled only when every offer has a clearly labelled grand total and all totals use the same identified currency. The engine never assumes that the largest number in a bid is its total.
6. **Unknown is not compliant.** Missing evidence is marked \`not_verified\`; absent scoring criteria receive zero points rather than an invented midpoint.
7. **OCR is not claimed.** Image-only/scanned PDFs return a low-text warning. A valid OCR provider and an OCR-specific test suite are required before scanned-document results can be treated as complete.
8. **Legacy binary DOC and XLS are excluded.** Supported formats are PDF, DOCX, XLSX, CSV, and TXT. Convert legacy DOC/XLS files to supported formats before upload.
9. **AI is optional.** If Cloudflare AI credentials are absent or inference fails, deterministic extraction and scoring continue and the result identifies the AI status.

## Runtime requirements

- Python 3.12
- Dependencies are pinned for document parsing in \`requirements.txt\`.
- Test dependencies are in \`requirements-dev.txt\`.
- Existing deployment remains the Dockerfile-based application.
- No API keys are committed to the repository.

Install and run locally:

\`\`\`bash
python -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt -r requirements-dev.txt
cp .env.example .env
# Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in the runtime environment.
python -m app.server
\`\`\`

Open \`http://localhost:10000/bid-analysis\` after signing in to the BidLens workspace at \`/app\`.

## Environment

Required for authenticated browser use:

- \`SUPABASE_URL\`: project URL.
- \`SUPABASE_PUBLISHABLE_KEY\`: Supabase publishable key (legacy anon key accepted as fallback).

Optional AI enrichment:

- \`CLOUDFLARE_ACCOUNT_ID\`
- \`CLOUDFLARE_API_TOKEN\` with permission to invoke Workers AI.
- \`BIDLENS_ANALYSIS_MODEL\`, default \`@cf/meta/llama-3.3-70b-instruct-fp8-fast\`.

The Cloudflare API token is server-side only. Never prefix it with \`NEXT_PUBLIC_\`, embed it in HTML, or commit it.

## API

All POST endpoints require:

- \`Authorization: Bearer <Supabase access token>\`
- multipart/form-data
- \`organization_id\`: UUID of a workspace in which the authenticated user is a member.

### Health and browser configuration

- \`GET /api/bid-analysis/health\`: capabilities and limits; no secrets.
- \`GET /api/bid-analysis/config\`: browser-safe Supabase URL and publishable key only.
- \`GET /bid-analysis\`: analysis UI.

### Analyze a tender

\`POST /api/bid-analysis/analyze\`

Multipart fields: \`organization_id\`, \`tender\` (one file).

Example:

\`\`\`bash
curl -X POST http://localhost:10000/api/bid-analysis/analyze \\
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \\
  -F "organization_id=$BIDLENS_ORGANIZATION_ID" \\
  -F "tender=@samples/mock_tender.txt"
\`\`\`

Returns structured tender metadata, extracted requirements, source excerpts, line items, warnings, and risks.

### Compare competing bids

\`POST /api/bid-analysis/compare\`

Multipart fields: \`organization_id\`, \`tender\`, and one or more repeated \`bids\` fields (maximum ten).

\`\`\`bash
curl -X POST http://localhost:10000/api/bid-analysis/compare \\
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \\
  -F "organization_id=$BIDLENS_ORGANIZATION_ID" \\
  -F "tender=@samples/mock_tender.txt" \\
  -F "bids=@samples/mock_bid_alpha.txt" \\
  -F "bids=@samples/mock_bid_beta.txt"
\`\`\`

The response contains score breakdowns, requirement evidence status, risk flags, price comparability, and a conservative recommendation. The UI can export the JSON result and print/save the report as PDF using the browser print dialog.

## Scoring model

Version: \`deterministic_v1\`.

| Criterion | Weight | Rule |
|---|---:|---|
| Mandatory compliance evidence | 40 | Share of explicitly mandatory tender clauses for which the offer contains evidence-like matching text |
| Technical evidence | 30 | Share of extracted technical/experience/certification/training clauses with matching text |
| Commercial price | 20 | Lowest labelled grand total receives 20; other bids are proportional, only in a shared currency |
| Delivery terms | 10 | Awarded only when the bid text contains delivery-period evidence |

A score is a triage aid, not a legal conclusion. The text-overlap matching is deliberately conservative but is not semantic proof of compliance. Review source excerpts and original clauses before any award decision.

## Security and operational limits

- Supabase Auth verifies the access token; PostgREST enforces the authenticated organization-membership RLS policy.
- The caller cannot supply a user ID to impersonate another account.
- No service-role key is used by the analysis routes.
- Maximum 25 MiB per document; maximum 120 MiB declared combined request; one tender plus up to ten bids.
- Extracted text is capped at 1.2 million characters; PDF extraction is capped at 300 pages.
- DOCX/XLSX archives are checked for entry count, expanded size, and extreme compression ratios.
- File names are reduced to safe basenames; only the supported extensions are accepted.
- Responses are marked \`Cache-Control: no-store\` and \`X-Content-Type-Options: nosniff\`.
- Upload content is treated as untrusted data, not executable instructions.
- No raw file bytes or analysis results are persisted by these endpoints.
- The app must be served over HTTPS in production.
- A production rollout still requires authenticated end-to-end tests with two real workspace accounts, an OCR decision, and operational monitoring for Workers AI quota/latency.

## Tests

Run:

\`\`\`bash
python -m pytest tests -q
python -m compileall -q app tests
\`\`\`

The suite covers PDF, DOCX, XLSX, CSV and TXT extraction, corrupt/mismatched files, size limits, Arabic text preservation, schema validation, repeatable scoring, same-currency ranking, and mixed-currency safeguards.


## Evidence and decision boundaries

The processing pipeline has three distinct responsibilities:

1. **Document extraction:** `app/bid_analysis/extraction.py` extracts source text from bounded PDF, DOCX, XLSX, CSV and TXT inputs. Extracted excerpts are retained as evidence with the source filename and PDF page marker where available. Damaged, encrypted, oversized and unsupported files are rejected.
2. **AI extraction and structuring:** `app/bid_analysis/ai.py` may propose structured requirements only. Provider output is parsed as JSON, constrained to an allowlisted category and accepted only when its verbatim evidence excerpt occurs in the extracted source. `app/bid_analysis/engine.py` independently requires the excerpt to match the deterministic rule for the proposed category. Invalid or unsupported model output is discarded; deterministic extraction remains available without AI.
3. **Deterministic scoring and pricing:** scores, mandatory-evidence checks, price comparability and ranking are calculated in `app/bid_analysis/engine.py`. Price ranking is disabled unless every bid has an explicitly labelled total and all totals resolve to one currency. A missing mandatory evidence excerpt triggers `disqualification_review_required`; it never produces an automated legal disqualification or eligibility verdict. Every comparison retains tender-side and bid-side evidence excerpts.

The model cannot write totals, compute scores, set ranks, or decide legal eligibility. A source excerpt marked as evidence found means only that text was located; it is not proof of compliance.
