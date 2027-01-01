# BidLens AI — Procurement Intelligence

BidLens AI is a public-procurement intelligence platform. It discovers official tender notices, separates open/expired/review-required opportunities, analyzes tender documents, compares bids, and builds evidence-backed historical procurement insights.

## Single application architecture

- **GitHub** is the source of code, reviews and CI.
- **Cloudflare Workers** hosts the web application and API.
- **Cloudflare D1** stores procurement records, historical patterns, user accounts and tenant metadata.
- **Better Auth** manages sessions and password verification inside the Worker.
- **Turnstile** protects sensitive account operations with server-side token verification.
- **Workers AI** powers optional user-facing analysis/chat, subject to the available free allocation.
- **Python** provides local/offline extraction and deterministic analysis tools plus an optional read-only MCP adapter. It is not a second hosted backend.

## Main product capabilities in the code

1. Public tender search with source, country/region, status and keyword filters.
2. Official-source collectors for TED, HAICOP, World Bank, TUNEPS, PNCP, BOAMP, CanadaBuys notices and awards, UK Find a Tender and UK Contracts Finder.
3. Deadline classification and explicit review-required status where dates are missing or ambiguous.
4. A single **Historical Procurement Intelligence Agent** that learns recurring buyers, categories, regions and keywords from closed/completed notices, and learns descriptive patterns from verified published award outcomes. It retains links and record IDs as evidence; it does not infer a winner or price from an expired notice.
5. Tender-document extraction and analysis modules, bid comparison, tenant-scoped private document APIs and an optional user-facing AI copilot.

The collector modules are data connectors, not autonomous agents. There is one historical intelligence agent; the rest are ordinary product modules.

## Development environment

- Development Worker: https://bidlens-ai-cloudflare-dev.bidlens-ai.workers.dev
- Health endpoint: `/health`
- Public search API: `/api/opportunities`
- Historical insights API: `/api/intelligence/insights`
- Verified outcome summary API: `/api/intelligence/outcomes`
- Historical dashboard: `/tools/historical-intelligence`

The development Worker and its D1 binding are configured in `wrangler.bidlens.toml`. Production is separately configured and must not be changed without explicit approval.

## Important implementation limits

- The project is not a complete worldwide tender index; each source has its own geography, publication coverage, pagination and access limits.
- Public sign-up is disabled in Better Auth. A real account lifecycle, email verification/reset delivery and multi-tenant acceptance test are still release gates.
- A module or passing unit test does not prove the full user journey works on the deployed Worker.
- Python OCR for scanned PDFs is not proof that scanned-PDF OCR is integrated into the live Worker pipeline.
- Workers AI is optional and may be unavailable after the free allocation is exhausted.
- A fully formatted exportable decision report and end-to-end tender-to-report acceptance flow remain to be completed.

## Local verification

```bash
python -m pip install -r requirements-dev.txt
python -m compileall -q app tests
python -m unittest discover -s tests -v

cd cloudflare
npm install --no-audit --no-fund
npm run typecheck
npm run test:worker
```

## Security and change controls

- Secrets belong in Cloudflare Worker Secrets, never in Git or browser variables.
- Every private request must validate the Better Auth session and organization membership server-side.
- Tender documents and upstream source text are untrusted input, not instructions.
- Free-tier-first: no paid upgrades or paid services without approval.
- No production deployment, production data mutation or merge to `main` without explicit approval.
