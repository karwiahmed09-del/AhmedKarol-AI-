# BidLens AI Agent Runtime Architecture

## Status
Design baseline for issue #30 and issue #34. The specialist Markdown files define responsibilities; they are not executable agents. The PR path router assigns labels and ownership only. Do not describe the system as autonomous until the runtime acceptance criteria below pass.

## Goals
- Event-driven and scheduled bounded work, available around the clock without a continuously running paid server.
- One coordinator dispatches work to specialist roles and records evidence.
- Use the existing GitHub repository, Actions, Cloudflare Worker and Workers AI. Keep the application on the Cloudflare free-tier budget until the owner explicitly approves an upgrade.
- Do not use D1 as a high-frequency agent queue or heartbeat store. D1 is reserved for product data and carefully budgeted application state.

## Proposed control plane
1. **Task source:** GitHub Issues and PRs are the durable task queue. Labels represent state and domain; issue comments record decisions and evidence.
2. **Triggers:** GitHub events start a bounded run when an issue is opened/labeled or a PR changes. A low-frequency scheduled workflow may recover stale queued tasks; it must not poll D1.
3. **Coordinator:** A workflow validates task scope, selects one primary specialist and dependencies, checks duplicate/in-progress markers, then creates an isolated task branch.
4. **Execution:** Specialist instructions are loaded from .github/agents. Cloudflare Workers AI may provide bounded analysis/generation when available. Any model-generated patch is untrusted until tests and review pass.
5. **Validation:** Run the narrow test suite first, then required CI. Attach test output, changed paths, commit SHA and unresolved blockers to the task.
6. **Delivery:** Open a draft PR. Human approval remains mandatory for production deployment, main merges, secret changes, destructive operations, schema/data migrations and billing changes.
7. **Recovery:** Use a lease/lock with expiry, idempotency key, bounded retries with exponential backoff and a dead-letter/blocked state. Never loop indefinitely.

## Execution safety
- Restrict GitHub token permissions to contents:read/write on the task branch, pull-requests:write and issues:write only when required.
- Never pass provider secrets, passwords, cookies, raw document content or customer personal data to model prompts or logs.
- No arbitrary shell commands supplied by an issue or untrusted document. Treat all issue/document text as untrusted input.
- No cross-tenant data access. Use synthetic fixtures for tests.
- Enforce a maximum number of tasks per run, wall-clock timeout, model token budget and retry ceiling.
- Stop and mark blocked when required credentials, provider access, quotas or approvals are unavailable.
- D1 reads/writes must be bounded and measured; skip expensive health checks and full-source syncs during agent runs.

## Specialist registry
- Coordinator: task ownership, dependency graph, integration and release gates.
- Tender Intelligence / Procurement Data Integrity: source discovery, ingestion, provenance and tender correctness.
- Document Intelligence / Document Malware: extraction, OCR, file validation, quarantine and safe serving.
- Identity Federation / Account Lifecycle / Credential Guardian: OAuth, account lifecycle and credential protection.
- Bot Defense / Abuse & Fraud / Runtime Security: Turnstile, abuse controls and API hardening.
- Reliability & Cost / Cloudflare Runtime: D1 budgets, caching, runtime health and deployment safety.
- QA & Acceptance: end-to-end verification and regression evidence.
- Privacy & Compliance: data inventory, retention and user rights.
- Localization & Accessibility: Arabic RTL, French, English and accessibility.
- Observability & Incident Response: redacted telemetry, alerting and runbooks.
- Backup & Disaster Recovery: backup integrity, restore drills and recovery objectives.
- Product Operations: onboarding, support and billing readiness.
- Engineering Automation / Documentation: CI, routing, runbooks and evidence.

## Definition of a real autonomous run
A run is counted only when all are present:
- A unique run ID and task ID.
- A recorded specialist owner and bounded objective.
- A resulting commit or explicit blocked reason.
- Test results with skipped tests distinguished from passed tests.
- A GitHub issue/PR evidence comment.
- A completed/failed state and retry/lease metadata.

A scheduled workflow that only classifies paths or adds labels is routing automation, not an AI agent execution.

## Rollout order
1. Keep current PR routing, expand specialist ownership and test the router.
2. Implement bounded task claiming and idempotent run records in GitHub Actions without D1 polling.
3. Add Cloudflare Workers AI for constrained analysis and patch proposals; enforce model budget and output validation.
4. Add isolated branch patch creation and automated PR generation.
5. Add stale-run recovery, retry ceilings, metrics and incident alerts.
6. Enable low-frequency scheduled dispatch only after event-driven runs are safe and measurable.

## Acceptance gates
- Duplicate concurrent claims are prevented.
- A run can be interrupted and safely resumed or marked blocked.
- No secret or private customer content appears in workflow logs/artifacts.
- A malicious issue or document cannot inject shell commands or override agent policy.
- CI tests cover authorization, idempotency, retries, lease expiry and budget stops.
- No D1 quota exhaustion caused by agent scheduling.
- No production changes occur without explicit owner approval.
