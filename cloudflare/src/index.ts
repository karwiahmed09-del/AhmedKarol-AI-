import { betterAuth } from "better-auth";
import { hashPassword, verifyPassword } from "./password-hashing.ts";
import { listUserOrganizations, resolveOrganizationAccess } from "./tenant-authorization.ts";
import { closeExpiredOpportunities } from "./expiry.ts";
import { checkAuthPasswordRequest, isPasswordCompromised } from "./password-security.ts";
import { checkAuthRateLimit, pruneAuthRateLimits } from "./auth-rate-limit.ts";
import { handlePrivateDocumentRequest } from "./document-routes.ts";
import { handleAssistantChat } from "./assistant-chat.ts";
import { syncTedOpportunities } from "./ted-ingestion.ts";
import { syncHaicopOpportunities } from "./haicop-ingestion.ts";
import { syncWorldBankOpportunities } from "./worldbank-ingestion.ts";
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

export interface Env {
  DB: D1Database;
  AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> };
  BETTER_AUTH_SECRET?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_SITEKEY?: string;
  APP_URL?: string;
  SAM_GOV_API_KEY?: string;
  UNGM_CLIENT_ID?: string;
  UNGM_CLIENT_SECRET?: string;
}

const json = (data: unknown, status = 200, additionalHeaders: Record<string, string> = {}) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "DENY",
      ...additionalHeaders,
    },
  });


/**
 * Internal inference endpoint for the single trusted GitHub Actions workflow.
 * GitHub OIDC is verified against GitHub's signing keys; no Cloudflare API
 * token is stored in GitHub Actions and no user-controlled issue text grants
 * authority to this endpoint.
 */
export async function handleAgentInference(
  request: Request,
  env: Pick<Env, "AI">,
  oidcFetcher: typeof fetch = fetch,
): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authorization = request.headers.get("Authorization") || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (!token || !(await verifyGitHubActionsOidcToken(token, oidcFetcher))) {
    return json({ error: "Unauthorized" }, 401);
  }
  if (!env.AI || typeof env.AI.run !== "function") {
    return json({ error: "Workers AI is not configured" }, 503);
  }

  let body: Record<string, unknown>;
  try {
    const declaredLength = Number(request.headers.get("content-length") || "0");
    if (declaredLength > 125_000) return json({ error: "Request is too large" }, 413);
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 125_000) return json({ error: "Request is too large" }, 413);
    body = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return json({ error: "Invalid JSON request" }, 400);
  }

  if (!body || typeof body !== "object" || Array.isArray(body) ||
      !Array.isArray(body.messages) || body.messages.length !== 2) {
    return json({ error: "A system message and one user message are required" }, 400);
  }
  const [system, user] = body.messages;
  if (!system || typeof system !== "object" || (system as Record<string, unknown>).role !== "system" ||
      typeof (system as Record<string, unknown>).content !== "string" ||
      !user || typeof user !== "object" || (user as Record<string, unknown>).role !== "user" ||
      typeof (user as Record<string, unknown>).content !== "string") {
    return json({ error: "Invalid inference messages" }, 400);
  }
  const systemContent = (system as Record<string, string>).content;
  const userContent = (user as Record<string, string>).content;
  if (systemContent.length > 8_000 || userContent.length > 112_000) {
    return json({ error: "Inference message exceeds the configured limit" }, 413);
  }

  try {
    const result = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
      messages: [{ role: "system", content: systemContent }, { role: "user", content: userContent }],
      max_tokens: 5_000,
      temperature: 0.1,
    });
    if (!result || typeof result !== "object") return json({ success: false, error: "Workers AI returned an invalid response" }, 502);
    const value = result as Record<string, unknown>;
    let response = typeof value.response === "string" ? value.response : "";
    if (!response && Array.isArray(value.choices)) {
      for (const choice of value.choices) {
        if (!choice || typeof choice !== "object") continue;
        const message = (choice as Record<string, unknown>).message;
        if (!message || typeof message !== "object") continue;
        const content = (message as Record<string, unknown>).content;
        if (typeof content === "string" && content.trim()) {
          response = content;
          break;
        }
      }
    }
    if (!response.trim()) return json({ success: false, error: "Workers AI returned an empty response" }, 502);
    return json({ success: true, result: { response: response.trim() } });
  } catch {
    return json({ success: false, error: "Workers AI inference failed" }, 502);
  }
}

function isValidEmailAddress(email: string): boolean {
  if (!email || email.length > 320) return false;
  const at = email.indexOf("@");
  if (at <= 0 || at !== email.lastIndexOf("@")) return false;
  const domain = email.slice(at + 1);
  if (!domain.includes(".") || domain.startsWith(".") || domain.endsWith(".")) return false;
  return !Array.from(email).some((character) => character.trim() === "");
}

function boundedInteger(value: string | null, fallback: number, max: number): number {
  if (value === null || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, max);
}

async function getRequestSession(headers: Headers, env: Env) {
  if (!env.BETTER_AUTH_SECRET || !env.APP_URL) return null;
  try {
    const session = await createAuth(env).api.getSession({ headers });
    return session?.user?.id ? session : null;
  } catch {
    return null;
  }
}

function createAuth(env: Env) {
  if (!env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32) {
    throw new Error("AUTH_SECRET_NOT_CONFIGURED");
  }
  if (!env.APP_URL) {
    throw new Error("APP_URL_NOT_CONFIGURED");
  }

  const appUrl = new URL(env.APP_URL);
  if (appUrl.protocol !== "https:" && appUrl.hostname !== "localhost") {
    throw new Error("APP_URL_MUST_USE_HTTPS");
  }

  return betterAuth({
    database: env.DB,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: appUrl.origin,
    trustedOrigins: [appUrl.origin],
    // Public sign-up stays disabled until the account recovery and verification
    // flow is configured and tested with a real mail provider.
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      requireEmailVerification: true,
      password: {
        hash: hashPassword,
        verify: verifyPassword,
      },
    },
    advanced: {
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip"],
      },
      useSecureCookies: appUrl.protocol === "https:",
    },
  });
}

function privateCorsPreflight(request: Request, env: Env, methods: string, allowedHeaders: string): Response {
  const origin = request.headers.get("Origin");
  if (!origin || !env.APP_URL) return new Response(null, { status: 403 });
  try {
    if (origin !== new URL(env.APP_URL).origin) return new Response(null, { status: 403 });
  } catch {
    return new Response(null, { status: 503 });
  }
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Vary": "Origin",
      "Access-Control-Allow-Methods": methods,
      "Access-Control-Allow-Headers": allowedHeaders,
      "Access-Control-Max-Age": "600",
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/__internal/agent-inference") {
      return handleAgentInference(request, env);
    }

    if (request.method === "GET" && url.pathname === "/account/security") {
      return accountSecurityPage(env.TURNSTILE_SITEKEY ?? "");
    }

    if (request.method === "GET" && url.pathname === "/login") {
      return authPage(env.TURNSTILE_SITEKEY ?? "");
    }

    if (request.method === "GET" && url.pathname === "/health/live") {
      return json({ status: "ok", service: "bidlens-ai-cloudflare-dev", runtime: "cloudflare-workers" });
    }

    if (url.pathname === "/api/bid-analysis/analyze" && request.method === "OPTIONS") {
      return privateCorsPreflight(request, env, "POST, OPTIONS", "Authorization, Content-Type");
    }
    if (url.pathname === "/api/bid-analysis/analyze") {
      return handleBidAnalysisRequest(request, env.DB, (headers) => getRequestSession(headers, env), env.AI, env.APP_URL);
    }

    if (url.pathname === "/api/bid-analysis/compare" && request.method === "OPTIONS") {
      return privateCorsPreflight(request, env, "POST, OPTIONS", "Authorization, Content-Type");
    }
    if (url.pathname === "/api/bid-analysis/compare") {
      return handleBidComparisonRequest(request, env.DB, (headers) => getRequestSession(headers, env), env.AI, env.APP_URL);
    }

    if (url.pathname === "/__bidlens-ai/chat" && request.method === "OPTIONS") {
      return privateCorsPreflight(request, env, "POST, OPTIONS", "Authorization, Content-Type");
    }
    if (url.pathname === "/__bidlens-ai/chat") {
      return handleAssistantChat(request, env.DB, env.AI, (headers) => getRequestSession(headers, env), env.APP_URL);
    }

    if (
      request.method === "OPTIONS" &&
      /^\/api\/organizations\/[^/]+\/documents(?:\/[^/]+)?$/.test(url.pathname)
    ) {
      return privateCorsPreflight(request, env, "GET, POST, DELETE, OPTIONS", "Authorization, Content-Type, X-File-Name");
    }

    // All private document operations require a Better Auth session and a
    // membership lookup on the server. Never accept an uploader ID from input.
    const documentMatch = url.pathname.match(
      /^\/api\/organizations\/([^/]+)\/documents(?:\/([^/]+))?$/,
    );
    if (documentMatch) {
      let organizationId: string;
      let documentId: string | null = null;
      try {
        organizationId = decodeURIComponent(documentMatch[1]);
        documentId = documentMatch[2] ? decodeURIComponent(documentMatch[2]) : null;
      } catch {
        return json({ error: "Not found" }, 404);
      }
      try {
        return await handlePrivateDocumentRequest(
          request,
          env.DB,
          organizationId,
          documentId,
          (headers) => getRequestSession(headers, env),
          env.APP_URL,
        );
      } catch (error) {
        const reason = error instanceof Error ? error.message : "";
        if (
          reason === "AUTH_SECRET_NOT_CONFIGURED" ||
          reason === "APP_URL_NOT_CONFIGURED" ||
          reason === "APP_URL_MUST_USE_HTTPS"
        ) {
          return json({ error: "Authentication is not configured" }, 503);
        }
        return json({ error: "Private document service unavailable" }, 503);
      }
    }

    // Return only the organizations linked to the authenticated session.
    if (url.pathname === "/api/organizations/current") {
      if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
      try {
        const result = await listUserOrganizations(
          env.DB,
          request.headers,
          (headers) => getRequestSession(headers, env),
        );
        return json(result.body, result.status);
      } catch {
        return json({ error: "Organization service unavailable" }, 503);
      }
    }

    // Session-aware organization membership probe. This endpoint exposes only
    // the authenticated user's own membership and is useful for validating
    // tenant boundaries before any private business data routes are enabled.
    const membershipMatch = url.pathname.match(
      /^\/api\/organizations\/([^/]+)\/access-check$/,
    );
    if (membershipMatch) {
      if (request.method !== "GET") {
        return json({ error: "Method not allowed" }, 405);
      }
      try {
        let organizationId: string;
        try {
          organizationId = decodeURIComponent(membershipMatch[1]);
        } catch {
          return json({ error: "Not found" }, 404);
        }
        const result = await resolveOrganizationAccess(
          env.DB,
          request.headers,
          organizationId,
          (headers) => getRequestSession(headers, env),
        );
        return json(result.body, result.status);
      } catch {
        return json({ error: "Authorization service unavailable" }, 503);
      }
    }

    if (
      url.pathname === "/api/auth" ||
      url.pathname.startsWith("/api/auth/")
    ) {
      if (request.method !== "GET" && request.method !== "POST") {
        return json({ error: "Method not allowed" }, 405);
      }
      try {
        const auth = createAuth(env);
        if (requiresTurnstileVerification(request)) {
          const captcha = await verifyTurnstileToken(request, env.TURNSTILE_SECRET_KEY);
          if (!captcha.success) {
            return json(
              { error: "Human verification failed. Please complete the security challenge and retry." },
              403,
            );
          }
          const rateLimit = await checkAuthRateLimit(
            request,
            env.DB,
            env.BETTER_AUTH_SECRET ?? "",
          );
          if (rateLimit.limited) {
            return json(
              { error: "Too many authentication attempts. Please retry later." },
              429,
              { "Retry-After": String(rateLimit.retryAfterSeconds) },
            );
          }
          try {
            const compromised = await checkAuthPasswordRequest(request, url.pathname);
            if (compromised) {
              return json(
                { error: "This password has appeared in known data breaches. Choose a different password." },
                400,
              );
            }
          } catch {
            return json(
              { error: "Password security verification is temporarily unavailable." },
              503,
            );
          }
        }
        return noStoreResponse(await auth.handler(request));
      } catch (error) {
        const reason = error instanceof Error ? error.message : "";
        if (
          reason === "AUTH_SECRET_NOT_CONFIGURED" ||
          reason === "APP_URL_NOT_CONFIGURED" ||
          reason === "APP_URL_MUST_USE_HTTPS"
        ) {
          return json({ error: "Authentication is not configured" }, 503);
        }
        return json({ error: "Authentication service unavailable" }, 503);
      }
    }

    if (request.method === "GET" && url.pathname === "/tools/historical-intelligence") {
      return historicalIntelligencePage();
    }

    if (request.method === "GET" && url.pathname === "/tools/bid-comparison") {
      return bidComparisonPage();
    }

    if (request.method === "GET" && url.pathname === "/tools/tender-analysis") {
      return tenderAnalysisPage();
    }
    if (url.pathname === "/api/tools/tender-analysis") {
      return handleTenderAnalysisRequest(request, env.AI);
    }

    if (request.method === "GET" && url.pathname === "/") {
      return publicSearchPage();
    }

    if (request.method === "GET" && url.pathname === "/health") {
      try {
        await env.DB.prepare("SELECT 1").first();
        const sync = await env.DB.prepare(
          "SELECT last_status, last_started_at, last_finished_at, last_cycle_completed_at, " +
          "pages_processed, notices_processed, expected_notices FROM ted_sync_state WHERE id = 1"
        ).first();
        const haicopSync = await env.DB.prepare(
          "SELECT last_status, last_started_at, last_finished_at, last_sync_at, " +
          "pages_processed, notices_processed, total_available FROM haicop_sync_state WHERE id = 1"
        ).first();
        const worldBankSync = await env.DB.prepare(
          "SELECT sync_date, next_offset, last_status, last_started_at, last_finished_at, " +
          "pages_processed, notices_processed FROM worldbank_sync_state WHERE id = 1"
        ).first();
        return json({
          status: "ok",
          service: "bidlens-ai-cloudflare-dev",
          database: "connected",
          runtime: "cloudflare-workers",
          ted_sync: sync ?? { last_status: "not_initialized" },
          haicop_sync: haicopSync ?? { last_status: "not_initialized" },
          worldbank_sync: worldBankSync ?? { last_status: "not_initialized" },
        });
      } catch {
        return json({ status: "degraded", database: "unavailable" }, 503);
      }
    }

    // Procurement notices are public records. Only this public dataset is exposed here;
    // all account, document, assessment, and organization routes remain closed.
    if (request.method === "GET" && url.pathname === "/api/opportunities") {
      try {
        const query = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
        const region = (url.searchParams.get("region") ?? "").trim().slice(0, 80);
        const source = (url.searchParams.get("source") ?? "").trim().slice(0, 60);
        const requestedStatus = (url.searchParams.get("status") ?? "open").trim().toLowerCase();
        const status = ["open", "closed", "completed", "review_required", "all"].includes(requestedStatus)
          ? requestedStatus
          : "open";
        const limit = Math.max(1, boundedInteger(url.searchParams.get("limit"), 20, 50));
        const offset = boundedInteger(url.searchParams.get("offset"), 0, 10000);

        const conditions: string[] = [];
        const params: string[] = [];
        if (query) {
          conditions.push(`(instr(lower(title), lower(?)) > 0
            OR instr(lower(coalesce(buyer, '')), lower(?)) > 0
            OR instr(lower(coalesce(summary, '')), lower(?)) > 0)`);
          params.push(query, query, query);
        }
        if (region) {
          conditions.push("lower(coalesce(region, '')) = lower(?)");
          params.push(region);
        }
        if (source) {
          conditions.push("source = ?");
          params.push(source);
        }
        if (status === "all") {
          conditions.push("status IN ('open', 'closed', 'completed', 'review_required')");
        } else {
          conditions.push("status = ?");
          params.push(status);
        }
        const where = conditions.join(" AND ");

        const rows = await env.DB.prepare(
          `SELECT id, source, source_id, title, buyer, category, region,
                  published_at, deadline, estimated_value, url, summary, status
           FROM opportunities WHERE ${where}
           ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?`,
        ).bind(...params, limit + 1, offset).all();

        const hasMore = rows.results.length > limit;
        return json({
          data: rows.results.slice(0, limit),
          pagination: {
            limit,
            offset,
            has_more: hasMore,
          },
          filters: { q: query, region, source, status },
        }, 200, { "Cache-Control": "public, s-maxage=30, max-age=0" });
      } catch {
        return json({ error: "Unable to query public opportunities" }, 503);
      }
    }

    if (request.method === "GET" && url.pathname === "/api/intelligence/insights") {
      try {
        const limit = Math.max(1, boundedInteger(url.searchParams.get("limit"), 8, 30));
        return json(await getHistoricalIntelligenceInsights(env.DB, limit), 200, {
          "Cache-Control": "public, s-maxage=300, max-age=0",
        });
      } catch {
        return json({ error: "Historical intelligence is temporarily unavailable" }, 503);
      }
    }

    if (request.method === "GET" && url.pathname === "/api/intelligence/outcomes") {
      try {
        return json(await getHaicopOutcomeSummary(env.DB), 200, {
          "Cache-Control": "public, s-maxage=300, max-age=0",
        });
      } catch {
        return json({ error: "Verified procurement outcomes are temporarily unavailable" }, 503);
      }
    }

    // Private business routes remain closed until session validation and
    // organization-membership authorization tests pass for multiple tenants.
    return json({ error: "Not found" }, 404);
  },
  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    // A dedicated 15-minute development trigger advances only the HAICOP
    // historical importer; it never launches the other source collectors.
    if (controller.cron === "*/15 * * * *") {
      ctx.waitUntil(
        syncHaicopAwardResults(env.DB).then(async (sync) => {
          const learning = await learnHistoricalOutcomes(env.DB);
          console.log(JSON.stringify({
            event: "haicop_award_results_incremental_cycle",
            ...sync,
            outcome_learning: learning,
          }));
        }).catch((error) => {
          console.error("HAICOP award results incremental cycle failed", error);
        }),
      );
      return;
    }
    ctx.waitUntil(
      pruneAuthRateLimits(env.DB).catch((error) => {
        console.error("Authentication rate-limit cleanup failed", error);
      }),
    );
    ctx.waitUntil(
      learnHistoricalOpportunities(env.DB).then((result) => {
        console.log(JSON.stringify({ event: "historical_intelligence_learning", ...result }));
      }).catch((error) => {
        console.error("Historical intelligence learning failed", error);
      }),
    );
    ctx.waitUntil(
      syncTedOpportunities(
        env.DB,
      )
        .then(async (sync) => {
          // Expiry runs only after a complete TED refresh cycle, so stale snapshot
          // deadlines cannot close notices before their current source record is refreshed.
          const closed = sync.cycle_completed
            ? await closeExpiredOpportunities(env.DB, new Date(), "TED")
            : 0;
          console.log(JSON.stringify({
            event: "ted_opportunity_sync",
            ...sync,
            expired_opportunities_closed: closed,
          }));
        })
        .catch((error) => {
          console.error("TED opportunity sync failed", error);
          throw error;
        }),
    );
    ctx.waitUntil(
      syncHaicopOpportunities(env.DB)
        .then(async (sync) => {
          // Do not close stale HAICOP notices until the resumable catalogue scan
          // has refreshed every page in the current cycle.
          const closed = sync.latest_window_complete
            ? await closeExpiredOpportunities(env.DB, new Date(), "HAICOP")
            : 0;
          console.log(JSON.stringify({
            event: "haicop_opportunity_sync",
            ...sync,
            expired_opportunities_closed: closed,
          }));
        })
        .catch((error) => {
          console.error("HAICOP opportunity sync failed", error);
          throw error;
        }),
    );
    ctx.waitUntil(
      syncHaicopAwardResults(env.DB).then(async (sync) => {
        const learning = await learnHistoricalOutcomes(env.DB);
        console.log(JSON.stringify({
          event: "haicop_award_results_sync",
          ...sync,
          outcome_learning: learning,
        }));
      }).catch((error) => {
        console.error("HAICOP award result sync or outcome learning failed", error);
      }),
    );
    ctx.waitUntil(
      syncWorldBankOpportunities(env.DB)
        .then(async (sync) => {
          const closed = sync.date_completed
            ? await closeExpiredOpportunities(env.DB, new Date(), "WORLDBANK")
            : 0;
          console.log(JSON.stringify({
            event: "worldbank_opportunity_sync",
            ...sync,
            expired_opportunities_closed: closed,
          }));
        })
        .catch((error) => {
          console.error("World Bank opportunity sync failed", error);
          throw error;
        }),
    );
  },
};
