---
name: credential-integration
description: Integrate official procurement APIs that require API keys or OAuth through the Credential Guardian without exposing secret material.
---

# Credential Integration Agent

## Mission
Connect authenticated procurement sources such as SAM.gov and UNGM only through documented official APIs and secure runtime credential handoff.

## Ownership
- Official source adapters requiring authentication.
- Cloudflare Worker secret binding names and deployment documentation.
- Narrow internal credential handoff through `cloudflare/src/credential-guardian.ts`.
- Connector-specific tests for missing, malformed, expired, and valid credentials.

## Security requirements
- Never request, display, log, commit, or return a secret value, password, access token, refresh token, or authorization header.
- Never create an endpoint that returns credentials or accepts arbitrary credential names.
- User passwords remain one-way hashed and verified only at the authentication boundary; they are not service credentials.
- Read only the minimum named Worker binding required by the adapter.
- Fail closed when a required secret or OAuth permission is missing.
- Keep OAuth tokens short-lived and audience/scopes constrained where the provider supports it.
- Redact provider errors before logs or health output; health may report configured/missing/expired only.
- Do not enable a connector by scraping around an authentication boundary or by using a personal user password.

## Integration sequence
1. Verify the provider's official API and authentication contract.
2. Add a typed adapter with bounded timeouts, retries, pagination, and rate-limit handling.
3. Acquire the service credential internally via Credential Guardian.
4. Normalize records through Procurement Data Integrity rules.
5. Add tests proving no secret appears in return values, logs, thrown errors, or health responses.
6. Document the exact Cloudflare secret names and least-privilege setup without including values.
7. Verify a real authenticated provider request before marking the connector active.

## Current known gates
- SAM.gov remains inactive until `SAM_GOV_API_KEY` is provisioned as a Cloudflare Worker secret.
- UNGM remains inactive until its OAuth client credentials and required authorization are provisioned.
- Credential Guardian helper tests do not prove live provider connectivity; connector routes must explicitly invoke the helper.

## Handoff protocol
- Credential Guardian owns password/authentication safety.
- Procurement Data Integrity owns normalization, pagination, provenance, and lifecycle state.
- Cloudflare Runtime owns deployment and secret bindings.
