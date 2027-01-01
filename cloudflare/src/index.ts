import { betterAuth } from "better-auth";
import { hashPassword, verifyPassword } from "./password-hashing.ts";
import { listUserOrganizations, resolveOrganizationAccess } from "./tenant-authorization.ts";
import { checkAuthPasswordRequest, isPasswordCompromised } from "./password-security.ts";
import { checkAuthRateLimit, pruneAuthRateLimits } from "./auth-rate-limit.ts";
import { handlePrivateDocumentRequest } from "./document-routes.ts";
import { handleAssistantChat } from "./assistant-chat.ts";
import { handleBidAnalysisRequest, handleBidComparisonRequest } from "./bid-analysis.ts";
import { publicSearchPage } from "./public-search-page.ts";
import { handleTenderAnalysisRequest } from "./tender-analysis.ts";
import { tenderAnalysisPage } from "./tender-analysis-page.ts";
import { verifyGitHubActionsOidcToken } from "./github-oidc.ts";
import { requiresTurnstileVerification, verifyTurnstileToken } from "./turnstile.ts";
import { authPage } from "./auth-page.ts";
import { accountSecurityPage } from "./account-security-page.ts";
import { noStoreResponse } from "./cache-policy.ts";
import { bidComparisonPage } from "./bid-comparison-page.ts";
import { getHistoricalIntelligenceInsights, learnHistoricalOpportunities, learnHistoricalOutcomes } from "./intelligence-agent.ts";
import { historicalIntelligencePage } from "./historical-intelligence-page.ts";
import { getHaicopOutcomeSummary, syncHaicopAwardResults } from "./haicop-results.ts";
import { runGlobalProcurementCollectors } from "./global-collector.ts";
import { syncBoampOpportunities } from "./boamp-ingestion.ts";

export interface Env {
  DB: D1Database;
  AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> };