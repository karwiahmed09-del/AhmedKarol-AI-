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


## Implemented runtime stage (2026-12-29)
- Workflow: `.github/workflows/agent-specialist-runtime.yml`.
- Triggers: newly opened/reopened issues, an explicit `agent-queued` label, or manual workflow dispatch.
- Engine: Cloudflare Workers AI via the account inference API using the existing `CLOUDFLARE_API_TOKEN` GitHub Actions secret and the non-secret account identifier.
- Current execution mode: bounded analysis/triage only. It posts a specialist plan, then marks the issue `agent-done`; missing credentials, permission errors, empty output or API failures are marked `agent-blocked`.
- Security: least-privilege GitHub token (`contents: read`, `issues: write`), 8-minute job timeout, per-issue concurrency group, bounded prompt size, explicit untrusted-issue-content handling, no shell execution, no patch application, no D1 access.
- Important activation constraint: GitHub issue events and manual dispatch require the workflow to exist on the repository's default branch. This implementation is on `migration/cloudflare-native` and remains behind draft PR #18, so it cannot be live-triggered until the owner reviews and approves merging the workflow. Do not merge or deploy automatically.
- The first patch-producing runtime is tracked in issue #35. It must add isolated branches, validated diffs, mocked tests, duplicate-claim protection and draft PR delivery before it can be described as an autonomous coding agent.


## Patch-producing execution stage (2026-12-29)
- The workflow now supports a bounded patch proposal and isolated draft-PR delivery, not just triage.
- Trigger: explicitly add `agent-queued` to an open issue or dispatch manually. A per-issue concurrency group and a completion marker prevent duplicate PR generation for the same issue.
- Context: at most five eligible existing source/test/documentation files are fetched from the fixed base branch. No secrets, customer documents, D1 rows, or environment values are supplied to the model.
- Model: Cloudflare Workers AI Llama 3.3 70B; output must be JSON containing at most three full-file edits.
- Write scope: only existing files under `cloudflare/src/`, `cloudflare/tests/`, `app/bid_analysis/`, `tests/`, or `docs/`. Workflow files, package manifests, lockfiles, deployment config, auth/password/tenant authorization, document storage/routing, credentials, and production settings are excluded.
- Guards: path allowlist, source-size bounds, secret/token pattern rejection, network/process execution pattern rejection, no dependencies, no arbitrary shell, no default-branch writes, and no automated merge/deployment.
- Delivery: create a unique `agent/issue-<number>-run-<id>` branch from `migration/cloudflare-native`, commit the bounded edits, and open a draft PR. CI runs through the repository's existing pull-request workflows. Human review is mandatory.
- A run is not counted as a successful engineering change until the draft PR exists and its CI evidence is reviewed. The workflow currently creates the PR but does not merge it or certify the CI outcome itself.
- Activation gate remains: this workflow is part of draft PR #18 and must be merged into the repository default branch before GitHub issue-label/manual-dispatch events can execute it. No merge or production deployment was performed as part of this stage.
- Scope limitation: high-risk authentication, account lifecycle, tenant authorization, malware scanning, provider credential configuration, migrations, and deployment workflows remain human-gated. The patch runtime is a controlled PR author, not an unrestricted autonomous operator.
