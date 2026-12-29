# Scanned PDF OCR with Cloudflare Workers AI

## Status

This is a code-path addition on the `migration/cloudflare-native` branch only. It has **not** been deployed to Supabase and has not yet passed a live OCR request. Production continues using the currently deployed Edge Function until a separately approved rollout.

## Provider and limits

- Primary scanned-PDF OCR provider: Cloudflare Workers AI `@cf/cloudflare/clairic-flash`.
- Request format: embedded PDF bytes sent to the Workers AI REST API, with `options.return_state_text=true`.
- Per-request limits enforced by the function: 4 MiB PDF and 32 pages.
- Extracted text is capped at 1.2 million characters, consistent with the existing document-intelligence storage limit.
- Cloudflare reports zero data retention for this model and bills input tokens at the published model rate. Do not describe this as guaranteed free: account plan, current pricing, quota and usage must be checked before enabling it.
- OpenAI visual PDF OCR remains an optional compatibility fallback only when Cloudflare OCR secrets are absent and an OpenAI key is explicitly configured. It is not required for the Cloudflare path.

## Required server-side secrets

Set these as Supabase Edge Function secrets for `document-intelligence` (never in browser code, GitHub files, or public Worker variables):

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN` — scoped to the account's Workers AI inference permission only.

The health endpoint reports configuration presence, not inference availability. A successful live request against a representative scanned PDF is required before calling OCR operational.

## Rollout checklist

1. Configure the two secrets in a non-production/test Supabase project or isolated test environment.
2. Deploy the branch version to that test project only.
3. Test a scanned PDF in Arabic and French, including tables, stamps, dates, amounts and multi-column layouts.
4. Compare OCR text against a human transcription; verify that unreadable sections are marked rather than invented.
5. Test limits: 4 MiB, 32 pages, over-limit rejection, timeout, provider quota/error and retry behavior.
6. Confirm organization authorization and that no file or extracted text is exposed across workspaces.
7. Only after acceptance, prepare a production deployment with rollback instructions.

## Important

OCR is transcription support, not a legal interpretation or eligibility decision. Procurement deadlines, guarantees, lot quantities and amounts extracted from scans require human verification.
