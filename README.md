# BidLens AI — Global Procurement Intelligence

BidLens AI is being designed as a multilingual, multi-country procurement intelligence product. It helps suppliers discover relevant public tenders, understand requirements, track deadlines and match opportunities to company profiles.

## Global-first strategy
The data model and product are country-neutral. Country-specific sources are added as independent connectors, with source attribution, original links, publication/deadline timestamps, country, language, currency and reuse-policy metadata.

## Candidate official sources
- European Union: TED Search API — published notices can be searched anonymously: https://docs.ted.europa.eu/api/latest/search.html
- United States: SAM.gov Get Opportunities API — public API key required: https://open.gsa.gov/api/get-opportunities-public-api/
- United Nations: UNGM Notices API — OAuth access token required: https://developer.ungm.org/Article/GetNotices
- Global development projects: World Bank Procurement Notices dataset/API — public dataset; verify applicable reuse terms: https://financesone.worldbank.org/d/DS00979
- Tunisia: HAICOP / TUNEPS — integration pending; verify access and reuse terms.

These are candidate sources, not all active integrations. Each connector must respect rate limits, authentication, robots/access rules, source terms and applicable data licenses. Always retain source URL and timestamps and avoid implying endorsement by issuing bodies.

## Current MVP
- Remote MCP server over Streamable HTTP at `/mcp`.
- SQLite opportunity registry with source/source-id deduplication.
- Company profiles and keyword search.
- MCP tools to add/search opportunities and manage company profiles.
- `list_supported_sources` describes source candidates and their access requirements.

## Not implemented yet
- Automated ingestion/scheduling from external sources.
- Global normalized taxonomy, country/currency/language normalization.
- AI extraction from tender attachments and eligibility scoring.
- Personalized alerts and customer dashboard.
- Authentication, subscriptions, billing, durable database and backups.

The current Render free deployment uses ephemeral storage. Do not use it for production customer records or promise uninterrupted monitoring. This MVP is not yet an autonomous revenue-generating service and does not submit bids on behalf of users.

## Operating locally
`docker build -t bidlens .`
`docker run -p 10000:10000 -e PORT=10000 bidlens`
