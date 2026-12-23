# BidLens AI — Global Procurement Intelligence

BidLens AI is a global-first procurement discovery and company-fit platform.

## Implemented MVP
- Remote MCP server over Streamable HTTP at `/mcp`.
- PostgreSQL persistence on Supabase (with SQLite fallback for local development), source/source-ID upsert deduplication.
- Official TED Search API v3 read-only connector.
- Official World Bank Procurement Notices API read-only connector (no key required; CC BY 4.0 attribution).
- `sync_ted_opportunities`: manually fetch up to 10 pages (maximum 100 notices each).
- Best-effort in-process TED and World Bank sync every six hours by default.
- Company profiles, keyword-overlap opportunity matching and database overview.
- Original content brief and queue tools.
- GitHub Actions CI for Python compilation, unit tests and production Docker image build validation.

## Deployment responsibilities
- **GitHub** is the source of truth for code, change history, automated tests and Docker build validation. Every push to `main` and every pull request runs the CI workflow.
- **Render** runs the deployed web service and provides the public HTTPS endpoint. Automatic deployment from the connected `main` branch is enabled; Render should deploy only code that passes the repository's CI checks when branch protection is configured to require the workflow.
- The GitHub Docker build is a validation step, not a separate image registry or deployment. Render continues to build and run the repository's Dockerfile.
- Keep application secrets in the relevant provider's secret store; do not commit credentials to GitHub.

## Candidate official sources
- TED EU: https://docs.ted.europa.eu/api/latest/search.html
- World Bank Procurement Notices: https://search.worldbank.org/api/v2/procnotices (public API, no key required; CC BY 4.0 attribution).
- SAM.gov: https://open.gsa.gov/api/get-opportunities-public-api/ (API key required)
- UNGM: https://developer.ungm.org/ (OAuth access required)
- World Bank procurement: https://financesone.worldbank.org/d/DS00979 (check dataset reuse terms)
- Tunisia HAICOP/TUNEPS: https://www.tuneps.tn/ (not integrated)

## Limits
Supabase project `BidLens-AI` is provisioned in the Frankfurt-adjacent EU Central region with the initial PostgreSQL schema. Set `DATABASE_URL` in the Render service to the Supabase PostgreSQL connection string (use the Supabase Dashboard's Connect panel and database password); do not commit it. Until this secret is configured, the service falls back to SQLite, which is ephemeral on Render free. The in-process scheduler is best-effort, not a guaranteed 24/7 scheduler. A durable scheduled worker is still required for guaranteed ingestion. Authentication, email delivery, billing, AI document extraction, and bid submission are not implemented.

## Run
```bash
python -m pip install -r requirements.txt
python -m app.server
```

For Supabase, set `DATABASE_URL` to the PostgreSQL connection string. Otherwise `DATABASE_PATH` selects local SQLite. Optionally set `TED_SYNC_INTERVAL_SECONDS` (default 21600).
