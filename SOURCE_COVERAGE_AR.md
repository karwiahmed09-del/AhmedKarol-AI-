# BidLens AI — Source coverage and verification

**Verification snapshot:** 2026-12-24 11:35 UTC  
**Database:** Supabase project `kqnlpbqmlxwcjvaqujic`  
**API:** `bidlens-api` Edge Function, deployed version 20

## Live ingestion sources

| Source | Records currently stored | Open status records | Automated ingestion | Notes |
|---|---:|---:|---|---|
| TED (EU Tenders Electronic Daily) | 5,066 | 5,060 | Yes | Public Search API v3. Latest 30-day query; 250 notices/page; current job processes up to 20 pages (5,000 notices/run). |
| World Bank Procurement Notices | 2,000 | 1,711 | Yes | Public API; current job processes up to 20 pages of 100. Latest publication date observed in this snapshot: 2026-12-16. |
| UK Find a Tender | 149 | 128 | Yes | OCDS release-package API; page processing recorded in source request log. |
| UK Contracts Finder | 79 | 62 | Yes | OCDS search/record APIs; page processing recorded in source request log. |
| HAICOP (Tunisia) | 1 | 1 | No | One manually added reference notice. This is not evidence of an automated HAICOP/TUNEPS feed. |

**Total stored:** 7,295 opportunity rows.  
The API health endpoint also reports 161 distinct values in the `region` field. This is a count of distinct region strings, **not a verified count of countries**.

## Verification performed

- `bidlens-api` deployed and active at version 20.
- A forced ingestion run with the expanded page window returned HTTP 200 and `status: success`: 5,000 TED notices processed and 2,000 World Bank notices processed.
- Database totals after ingestion: 7,295 rows.
- Health endpoint returned HTTP 200 and reported the same total and successful sync state.
- Search endpoint returned HTTP 200 and a filtered result set (example query: `construction`, count 666).
- An unauthenticated sync attempt returned HTTP 401 as expected.
- The company capability save operation was observed in Supabase logs as `PUT 200`.
- All 18 ordinary tables in the public schema had Row Level Security enabled in the audit.
- The sync-secret RPC is not executable by `anon` or `authenticated`; its grants are limited to the database owner/service role.
- Render service `ahmedkarol-ai-mcp` is not suspended; the latest deploy is live. Render logs show successful `/app` and `/health` requests.

## Known coverage and data-quality limits

1. This is a multi-source international index, **not a complete worldwide tender feed**. Countries are covered only where the connected publishers expose usable data.
2. TED and World Bank data are not equivalent in scope: the World Bank API includes notices from World Bank-financed procurement, not every public tender in each country.
3. A large share of World Bank rows has no deadline in the source payload. Those records must be treated as requiring manual verification before bidding.
4. Many TED rows also have no deadline field populated by the current field mapping. A missing deadline must never be interpreted as proof that a notice is still open.
5. The World Bank API's latest publication date observed here is 2026-12-16; the sync succeeded on 2026-12-24 but did not produce newer notices in this dataset.
6. The current first-stage tender-fit score is a keyword/capability screening aid. It is not a legal, financial, technical, or final eligibility determination.

## Sources investigated but not integrated automatically

- **UNGM:** Public procurement notices can be viewed free of charge on the public notice page. The documented developer API for retrieving notices requires an OAuth access token. Public HTML availability alone is not sufficient proof of a stable, permitted machine interface; no scraper has been deployed.
- **SAM.gov:** The official Get Opportunities API requires a public API key. No key is configured. Do not claim SAM.gov ingestion until credentials are provisioned and a real import is verified.
- **HAICOP / TUNEPS:** A public-facing procurement portal is available, but no supported public API or feed has been confirmed in this implementation. The single HAICOP row is manually entered, not automated.
- **OCP Data Registry:** It indexes 100+ OCDS publishers and offers bulk datasets. Each publisher's coverage, update cadence, licence, and downloadable package need to be checked before onboarding. The registry itself is not one uniform live API.

## Next engineering priorities

1. Add a dedicated source adapter for UNGM only after validating a supported public feed/API or obtaining the documented OAuth integration.
2. Add SAM.gov through its official API after a key is supplied; keep secrets server-side.
3. Validate HAICOP/TUNEPS with the portal operator or documented feed before automating collection.
4. Improve deadline extraction and distinguish `open`, `closed`, and `deadline_unknown/manual_review` rather than treating missing deadlines as open.
5. Add source freshness, last successful fetch, and per-source error state to the product UI.
6. Expand OCDS publisher coverage through individually validated data packages, preserving source attribution and publisher licensing.

## Official references

- TED Search API: https://api.ted.europa.eu/swagger-ui/index.html
- SAM.gov Get Opportunities API: https://open.gsa.gov/api/get-opportunities-public-api/
- UNGM public notices: https://www.ungm.org/Public/Notice
- UNGM developer API authentication: https://developer.ungm.org/Article/GetNotices
- Open Contracting Data Registry: https://data.open-contracting.org/en/
- UK OCDS data/API overview: https://www.gov.uk/government/publications/open-contracting


## Security and database audit

- Row Level Security is enabled on all 18 ordinary tables in the `public` schema.
- Platform secrets and platform-admin records are in the non-exposed `private` schema with explicit deny policies for client roles.
- The sync-secret retrieval RPC is executable only by the database owner and `service_role`; the audit confirmed `anon` and `authenticated` cannot execute it.
- Four missing foreign-key indexes identified by Supabase's database linter were added to the live database and committed as migration `20261224113330_add_missing_foreign_key_indexes.sql`.
- Supabase Auth's leaked-password protection is still disabled. The connected Supabase actions expose no Auth security-settings update operation, so I did not claim to enable it or bypass the supported control plane. Enable it in the Supabase Dashboard under Authentication → Security and Protection → Leaked password protection.
- Supabase's remaining informational notices are unused-index warnings. Newly added foreign-key indexes may appear unused until normal application traffic exercises those paths; do not remove them solely on an immediate post-deployment lint snapshot.
