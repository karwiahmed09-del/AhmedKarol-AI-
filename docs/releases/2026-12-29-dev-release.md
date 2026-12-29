# BidLens AI development release — 2026-12-29

## Release identity

- Environment: Cloudflare development Worker only.
- Worker: `bidlens-ai-cloudflare-dev`
- Active version: `102`
- Version ID: `3a91aba3-f652-40cf-8d2f-1eb28a257990`
- Deployment ID: `50518281-083b-4fa9-abb7-611225eeabbf`
- Deployed: `2026-12-29T13:23:47Z`
- Traffic allocation: 100%.
- Upload source: Wrangler. This deployment is not attributed to GitHub Actions.

## Included changes

- PR #26: bounded World Bank pagination, cycle-completion guard, and specialist-agent ownership/routing profiles.
- PR #31: malformed World Bank responses fail closed instead of being treated as an empty completed page.
- PR #32: exact-origin CORS for private APIs, assistant provider error redaction, and lower-copy document upload buffering/chunk storage.

The active Worker bundle was inspected after deployment and contains the PR #32 markers: `privateCorsPreflight`, `DOCUMENT_INVALID_LENGTH`, `input.bytes.subarray`, and the redacted assistant error path. No `detail: reason` provider-error field remains.

## Verification evidence

- Cloudflare Worker CI: 90 tests passed, 0 failed, 0 skipped on PR #32.
- General CI: Python/unit checks, Supabase Edge Function type-check, and production Docker image validation passed.
- Agent Work Router: succeeded and applied domain labels.
- Cloudflare Observability detected-issues endpoint: 0 active issues for this Worker at verification time.
- CodeQL Security Analysis run #52530324236 completed successfully for Python and JavaScript/TypeScript.
- General CI run #52530324274 completed successfully, including Supabase Edge Function type-check, Python/unit checks, and production Docker image build.
- Agent Work Router run #52530324323 completed successfully.
- Post-deployment smoke tests against the active development Worker passed: health/status and security headers, public opportunity search, TED-filtered search, anonymous private-route rejection, assistant/document authentication boundaries, and unsupported-method rejection. GitHub Worker CI run #52530324159 completed successfully.

## Source synchronization state

- World Bank source state table exists but has not yet recorded a sync cycle.
- New `WORLDBANK` source rows: 0 at verification time.
- Existing 2,000 rows labelled `World Bank` are legacy records and are not evidence that the new adapter has run.
- Daily scheduled handler remains `0 4 * * *` (04:00 UTC). No manual all-source sync was triggered.
- The next scheduled run is expected at 04:00 UTC on 2026-12-30; verify `worldbank_sync_state` and new source rows after it completes.

## Remaining release gates

- GitHub Actions still skips the Wrangler deployment step because repository secret `CLOUDFLARE_API_TOKEN` is absent. Version 102 was deployed through Wrangler outside that CI step. Add the least-privilege token to GitHub Actions to restore reproducible CI deployment.
- SAM.gov and UNGM remain inactive until their official API/OAuth credentials are provisioned.
- Specialist agent profiles and the path router are present, but a true autonomous agent execution runtime is not yet enabled.
- Production Worker `bidlens-ai-edge` was not changed.
