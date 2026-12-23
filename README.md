# BidLens AI — Global Procurement Intelligence

BidLens AI is an early public beta for discovering public procurement notices from official sources.

## Live public beta
- Public website: https://ahmedkarol-ai-mcp.onrender.com/
- Health endpoint: https://ahmedkarol-ai-mcp.onrender.com/health
- Streamable HTTP MCP endpoint: https://ahmedkarol-ai-mcp.onrender.com/mcp
- Public data API: Supabase Edge Function `bidlens-api`
- Persistent index: Supabase Postgres in EU Central
- Scheduled ingestion: Supabase pg_cron every six hours

## Current verified data
At the latest verification, the persistent index contained 455 records:
- TED (European Union): 255
- World Bank Procurement Notices: 200

The Edge API health and keyword-search requests returned HTTP 200. The latest recorded sync completed successfully with no recorded error. Counts change as new notices are imported and deduplicated.

## Current capabilities
- Search indexed notices by keyword and region.
- View source, buyer, CPV/category, publication date, deadline when supplied, and official notice URL.
- MCP tools for project status, supported sources, searching, triggering refresh, database health, and basic company-profile/content-queue workflows.
- Official-source links so users can verify details before bidding.

## Architecture
- **GitHub** stores source code, migrations, tests and CI.
- **Render** hosts the public web app and MCP endpoint. The service is on the free plan; cold starts and sleeping after inactivity may occur.
- **Supabase** stores the procurement index persistently and runs the six-hour ingestion schedule. Render calls a bounded Edge API and does not store the database service-role key.
- **TED** and **World Bank** are the only integrated procurement sources in this beta.

## Important beta limitations
- No customer login, multi-tenant accounts, saved customer searches or access controls yet.
- Company profiles and the video content queue still use the local SQLite adapter; on Render free this local data is ephemeral. Do not use them as durable customer records.
- Company-to-tender matching is a basic keyword-overlap prototype, not an AI eligibility or legal assessment.
- Email/WhatsApp alerts, billing/subscriptions, AI tender-document extraction, bid preparation/submission and guaranteed deadlines are not implemented.
- SAM.gov, UNGM, HAICOP/TUNEPS and other national portals are not integrated yet.
- Public search is read-only. The sync endpoint is rate-limited and imports public notices only.
- Search results are an index, not a substitute for the issuing authority's official notice. Always confirm eligibility, amendments and deadlines at the source.

## Data attribution
World Bank Procurement Notices data is attributed to the World Bank and used under CC BY 4.0. BidLens AI is independent and is not affiliated with TED or the World Bank.

## Run locally
```bash
python -m pip install -r requirements.txt
python -m app.server
```

For the legacy SQLite-backed profile and queue functions, local development uses `DATABASE_PATH`. A Postgres connection string can be supplied through `DATABASE_URL`, but the public Render deployment intentionally does not expose database credentials to the web service.
