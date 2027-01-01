# Cloudflare Bid Analysis API

Tender analysis and bid comparison are implemented in the Cloudflare Worker. Private operations must validate the Better Auth session and organization membership before reading or writing tenant data.

- Analysis routes: `cloudflare/src/bid-analysis.ts`
- Extraction: `cloudflare/src/document-extraction.ts`
- Tender analysis UI: `cloudflare/src/tender-analysis-page.ts`
- Comparison UI: `cloudflare/src/bid-comparison-page.ts`
- Tests: `cloudflare/tests/bid-analysis.test.mjs` and related document tests

The result is evidence-backed decision support, not a legal eligibility determination. AI output is optional and must never override missing or contradictory source evidence.
