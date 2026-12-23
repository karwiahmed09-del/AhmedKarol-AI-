# BidLens AI — Global Procurement Intelligence

BidLens AI is an early public beta for discovering public procurement notices from official sources and tracking opportunities that match a company's saved searches.

## Live deployment

- Public website: https://ahmedkarol-ai-mcp.onrender.com/
- Customer workspace: https://ahmedkarol-ai-mcp.onrender.com/app
- Health endpoint: https://ahmedkarol-ai-mcp.onrender.com/health
- MCP endpoint for compatible external AI clients: https://ahmedkarol-ai-mcp.onrender.com/mcp
- Persistent data and authentication: Supabase project in EU Central
- Hosting: Render free web service

The MCP endpoint is a protocol endpoint for compatible clients, not a browser chatbot. The website's main call to action opens the customer workspace.

## Data index — audit snapshot, 23 December 2026

The persistent opportunities table contains 540 records:
- TED (European Union): 340
- World Bank Procurement Notices: 200

The latest recorded import completed successfully at 2026-12-23 18:15 UTC. TED's latest import timestamp was 18:15 UTC; the World Bank import timestamp was 12:18 UTC. A Supabase pg_cron job named `bidlens-ai-global-sync` is active on a six-hour schedule (`15 */6 * * *`).

These are indexed public notices, not a complete global tender feed. Users must verify amendments, eligibility and deadlines at the issuing authority's source.

## Implemented capabilities

- Public tender search by keyword and region, with official source links.
- Persistent procurement index in Supabase Postgres.
- Official-source ingestion from TED Search API v3 and World Bank Procurement Notices API.
- Customer authentication using Supabase Auth.
- Customer workspace creation with an owner membership.
- Organization-scoped saved tender searches and row-level security.
- Matching of saved searches against open indexed opportunities.
- In-app alerts stored per user, with duplicate prevention.
- Protected customer-portal Edge Function requiring a valid user JWT.
- MCP tools for search, sync, health/status and prototype workflows.
- GitHub source control and Render deployment.

## Known limitations and launch requirements

- Supabase Auth's Site URL / Additional Redirect URLs must include the production URL `https://ahmedkarol-ai-mcp.onrender.com` and the workspace callback `https://ahmedkarol-ai-mcp.onrender.com/app`. Until this dashboard setting is confirmed, email confirmation and password-reset links may fall back to an incorrect URL.
- The owner account is confirmed, and a default `BidLens AI` workspace has been created with the account assigned the `owner` role and the free plan.
- In-app alerts are implemented; outbound email, SMS and WhatsApp delivery are not implemented.
- Subscription tables and plan labels exist, but pricing, checkout and payment collection are not implemented.
- There is no embedded conversational AI assistant yet. The `/mcp` endpoint is for external MCP-compatible clients and should not be presented as a browser chat button.
- AI document reading, compliance/eligibility analysis, bid drafting and bid submission are not implemented.
- TED and World Bank are the only integrated sources. SAM.gov, UNGM, HAICOP and TUNEPS remain planned.
- Matching is transparent keyword/region matching, not a legal eligibility decision or a trained AI ranking model.
- Company-profile and content-queue legacy functions still use local SQLite and are not durable customer features on Render free.
- Render free may sleep after inactivity; cold starts can occur.

## Architecture

- **GitHub** stores source code and migrations.
- **Render** hosts the web application and MCP transport.
- **Supabase** stores the opportunity index, authentication, customer workspaces, saved searches and alerts; pg_cron runs scheduled ingestion.
- The public data API uses a service-role credential server-side. The customer portal uses publishable credentials and validates the signed-in user's JWT.

## Data attribution

World Bank Procurement Notices data is attributed to the World Bank and used under CC BY 4.0. BidLens AI is independent and is not affiliated with TED or the World Bank.

## Local development

```bash
python -m pip install -r requirements.txt
python -m app.server
```
