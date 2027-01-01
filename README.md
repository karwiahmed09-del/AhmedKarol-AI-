# BidLens AI — Procurement Intelligence

BidLens AI helps users discover public tenders, inspect requirements, analyze procurement documents and compare competing bids with source-backed evidence.

## Architecture

- **GitHub** — the single source of code, reviews and automated tests.
- **Cloudflare Workers** — the web application and API runtime.
- **Cloudflare D1** — application data, tenant membership, procurement records and bounded private document storage.
- **Better Auth** — user identity and sessions inside the Worker.
- **Cloudflare Turnstile** — server-verified abuse protection.
- **Cloudflare Workers AI** — optional inference subject to the account's available quota.
- **Python modules** — local/offline document extraction, deterministic analysis tests and an optional MCP adapter; not a hosted application backend.

## Development application

- Cloudflare development Worker: https://bidlens-ai-cloudflare-dev.bidlens-ai.workers.dev
- Health check: https://bidlens-ai-cloudflare-dev.bidlens-ai.workers.dev/health
- Account security: `/account-security`
- Sign-in: `/login`

The development Worker uses the D1 binding configured in `wrangler.bidlens.toml`. The production Worker is not changed by development work.

## Implemented Cloudflare modules

- Tender ingestion: TED, HAICOP and World Bank public procurement notices.
- Deadline expiry and opportunity status handling.
- Better Auth sessions, password hashing/security and organization membership checks.
- Private document storage with bounded chunking, integrity checks and tenant-scoped routes.
- Tender analysis and competing-bid comparison.
- Public search UI in Arabic, French and English.
- Optional assistant chat using Workers AI.

A module's presence in the repository is not proof of successful live operation. Check its tests and the exact deployed Worker before relying on it. AI inference may stop when the free daily allocation is exhausted.

## Local checks

```bash
python -m pip install -r requirements-dev.txt
python -m compileall -q app tests
python -m unittest discover -s tests -v

cd cloudflare
npm install --no-audit --no-fund
npm run typecheck
npm run test:worker
```

## Procurement coverage

The connected source adapters have distinct geographic and data coverage. The product is not a complete index of every public tender worldwide. Source-specific limitations and missing credentials must be disclosed in the UI and reports.

## Security

- Secrets belong in Cloudflare Worker secret bindings, never in Git or browser variables.
- Every private endpoint must verify the Better Auth session and organization membership.
- Do not trust organization identifiers supplied by the browser without a server-side membership check.
- Do not send passwords, cookies, private customer documents or secret values to AI prompts or logs.
- No production deployment, destructive data operation or paid upgrade without explicit owner approval.
