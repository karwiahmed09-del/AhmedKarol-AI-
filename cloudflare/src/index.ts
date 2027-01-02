import { betterAuth } from "better-auth";
import { AUTH_ACCOUNT_LINKING_OPTIONS, getGitHubSocialProvider, isGitHubOAuthConfigured } from "./auth-options.ts";
import { hashPassword, verifyPassword } from "./password-hashing.ts";
import { listUserOrganizations, resolveOrganizationAccess } from "./tenant-authorization.ts";
import { checkAuthPasswordRequest, isPasswordCompromised } from "./password-security.ts";
import { checkAuthRateLimit, checkTenderAnalysisRateLimit, pruneAuthRateLimits } from "./auth-rate-limit.ts";
import { handlePrivateDocumentRequest } from "./document-routes.ts";
import { handleAssistantChat } from "./assistant-chat.ts";
import { handleBidAnalysisRequest, handleBidComparisonRequest } from "./bid-analysis.ts";
import { publicSearchPage } from "./public-search-page.ts";
import { handleTenderAnalysisRequest } from "./tender-analysis.ts";
import { tenderAnalysisPage } from "./tender-analysis-page.ts";
import { requiresTurnstileVerification, verifyTurnstileToken } from "./turnstile.ts";
import { authPage } from "./auth-page.ts";
import { accountSecurityPage } from "./account-security-page.ts";
import { noStoreResponse } from "./cache-policy.ts";
import { bidComparisonPage } from "./bid-comparison-page.ts";
import { getHistoricalIntelligenceInsights, learnHistoricalOpportunities, learnHistoricalOutcomes } from "./intelligence-agent.ts";
import { historicalIntelligencePage } from "./historical-intelligence-page.ts";
import { getHaicopOutcomeSummary, syncHaicopAwardResults } from "./haicop-results.ts";
import { runGlobalProcurementCollectors, type GlobalCollectorSource } from "./global-collector.ts";

export interface Env {
  DB: D1Database;
  AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> };
  BETTER_AUTH_SECRET?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_SITEKEY?: string;
  APP_URL?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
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

const COUNTRY_SOURCE_ALIASES: Record<string, string[]> = {
  TN: ["HAICOP", "TUNEPS"], TUN: ["HAICOP", "TUNEPS"],
  TUNISIA: ["HAICOP", "TUNEPS"], TUNISIE: ["HAICOP", "TUNEPS"],
  FR: ["BOAMP"], FRA: ["BOAMP"], FRANCE: ["BOAMP"],
  CA: ["CanadaBuys"], CAN: ["CanadaBuys"], CANADA: ["CanadaBuys"],
  GB: ["UK Find a Tender", "UK Contracts Finder"], GBR: ["UK Find a Tender", "UK Contracts Finder"],
  UK: ["UK Find a Tender", "UK Contracts Finder"], "UNITED KINGDOM": ["UK Find a Tender", "UK Contracts Finder"],
  BR: ["PNCP"], BRA: ["PNCP"], BRAZIL: ["PNCP"],
};

const COUNTRY_REGION_ALIASES: Record<string, string[]> = {
  TN: ["TN", "TUN", "Tunisia", "Tunisie"],
  TUN: ["TN", "TUN", "Tunisia", "Tunisie"],
  TUNISIA: ["TN", "TUN", "Tunisia", "Tunisie"],
  TUNISIE: ["TN", "TUN", "Tunisia", "Tunisie"],
  FR: ["FR", "FRA", "France"], FRA: ["FR", "FRA", "France"], FRANCE: ["FR", "FRA", "France"],
  CA: ["CA", "CAN", "Canada"], CAN: ["CA", "CAN", "Canada"], CANADA: ["CA", "CAN", "Canada"],
  GB: ["GB", "GBR", "UK", "United Kingdom"], GBR: ["GB", "GBR", "UK", "United Kingdom"],
  UK: ["GB", "GBR", "UK", "United Kingdom"], "UNITED KINGDOM": ["GB", "GBR", "UK", "United Kingdom"],
  DE: ["DE", "DEU", "Germany", "Deutschland"], DEU: ["DE", "DEU", "Germany", "Deutschland"],
  GERMANY: ["DE", "DEU", "Germany", "Deutschland"],
  ES: ["ES", "ESP", "Spain", "España"], ESP: ["ES", "ESP", "Spain", "España"], SPAIN: ["ES", "ESP", "Spain", "España"],
  IT: ["IT", "ITA", "Italy", "Italia"], ITA: ["IT", "ITA", "Italy", "Italia"], ITALY: ["IT", "ITA", "Italy", "Italia"],
  BR: ["BR", "BRA", "Brazil", "Brasil"], BRA: ["BR", "BRA", "Brazil", "Brasil"], BRAZIL: ["BR", "BRA", "Brazil", "Brasil"],
  IN: ["IN", "IND", "India"], IND: ["IN", "IND", "India"], INDIA: ["IN", "IND", "India"],
};

function countryRegionValues(input: string): { exact: string[]; prefixes: string[]; sources: string[] } {
  const key = input.trim().toUpperCase();
  const aliases = COUNTRY_REGION_ALIASES[key] ?? [input.trim()];
  const exact = [...new Set(aliases.map((value) => value.toLowerCase()))];
  const prefixes = aliases.filter((value) => /[a-zA-ZÀ-ÿ ]/.test(value) && value.length > 2)
    .map((value) => value.toLowerCase());
  return { exact, prefixes, sources: COUNTRY_SOURCE_ALIASES[key] ?? [] };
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

  const githubSocialProvider = getGitHubSocialProvider(env);

  return betterAuth({
    database: env.DB,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: appUrl.origin,
    trustedOrigins: [appUrl.origin],
    // Prevent a GitHub identity from silently attaching itself to an existing
    // email/password account. New GitHub-only accounts remain supported.
    account: { accountLinking: AUTH_ACCOUNT_LINKING_OPTIONS },
    ...(githubSocialProvider ? { socialProviders: githubSocialProvider } : {}),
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

    if (request.method === "GET" && url.pathname === "/account/security") {
      return accountSecurityPage(env.TURNSTILE_SITEKEY ?? "");
    }

    if (request.method === "GET" && url.pathname === "/login") {
      return authPage(env.TURNSTILE_SITEKEY ?? "", isGitHubOAuthConfigured(env));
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

    // Session-aware organization membership probe. Only the authenticated user's
    // own membership is exposed; the browser cannot assert a user identity.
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
      if (request.method !== "POST") {
        return json({ error: "Method not allowed" }, 405);
      }
      if (!env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32 || !env.APP_URL) {
        return json({ error: "Authentication is not configured" }, 503);
      }
      let session: Awaited<ReturnType<typeof getRequestSession>>;
      try {
        session = await getRequestSession(request.headers, env);
      } catch {
        return json({ error: "Authentication service unavailable" }, 503);
      }
      const userId = session?.user?.id;
      if (!userId) return json({ error: "Authentication required" }, 401);
      try {
        const limit = await checkTenderAnalysisRateLimit(
          request, env.DB, env.BETTER_AUTH_SECRET, userId,
        );
        if (limit.limited) {
          return json(
            { error: "تم بلوغ حد تحليل الوثائق مؤقتاً. حاول مجدداً لاحقاً." },
            429,
            { "Retry-After": String(limit.retryAfterSeconds) },
          );
        }
      } catch {
        // Fail closed: do not consume Workers AI when the abuse-control store is unavailable.
        return json({ error: "تعذر التحقق من حد الاستخدام. حاول لاحقاً." }, 503);
      }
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
        const haicopResultsSync = await env.DB.prepare(
          "SELECT next_offset, total_available, last_run_at, last_status, last_error, lock_until " +
          "FROM haicop_results_sync_state WHERE id = 1"
        ).first();
        const worldBankSync = await env.DB.prepare(
          "SELECT sync_date, next_offset, last_status, last_started_at, last_finished_at, " +
          "pages_processed, notices_processed FROM worldbank_sync_state WHERE id = 1"
        ).first();
        const globalSources = await env.DB.prepare(
          "SELECT source, last_started_at, last_finished_at, last_status, last_error, " +
          "last_imported, updated_at FROM global_source_sync_state ORDER BY source"
        ).all();
        const haicopResultsRow = haicopResultsSync as Record<string, unknown> | null;
        const haicopResultsState = haicopResultsRow
          ? {
              next_offset: haicopResultsRow.next_offset,
              total_available: haicopResultsRow.total_available,
              last_run_at: haicopResultsRow.last_run_at,
              last_status: haicopResultsRow.last_status,
              has_error: Boolean(haicopResultsRow.last_error),
              lock_until: haicopResultsRow.lock_until,
            }
          : { last_status: "not_initialized", has_error: false };
        const safeGlobalSources = (globalSources.results ?? []).map((row) => {
          const source = row as Record<string, unknown>;
          const { last_error, ...safeSource } = source;
          return { ...safeSource, has_error: Boolean(last_error) };
        });
        return json({
          status: "ok",
          service: "bidlens-ai-cloudflare-dev",
          database: "connected",
          runtime: "cloudflare-workers",
          ted_sync: sync ?? { last_status: "not_initialized" },
          haicop_sync: haicopSync ?? { last_status: "not_initialized" },
          haicop_results_sync: haicopResultsState,
          worldbank_sync: worldBankSync ?? { last_status: "not_initialized" },
          global_sources: safeGlobalSources,
        });
      } catch {
        return json({ status: "degraded", database: "unavailable" }, 503);
      }
    }

    // Public, sanitized source registry: operational status is distinct from source coverage.
    if (request.method === "GET" && url.pathname === "/api/sources/status") {
      try {
        const tracked = await env.DB.prepare(
          "SELECT source, last_started_at, last_finished_at, last_status, last_error, last_imported FROM global_source_sync_state ORDER BY source"
        ).all();
        const states = new Map<string, Record<string, unknown>>();
        for (const row of tracked.results ?? []) states.set(String(row.source), row as Record<string, unknown>);
        // HAICOP also maintains its authoritative ingestion cursor and health
        // state in a dedicated table. Prefer whichever tracker was updated most
        // recently so a stale registry row cannot report a live source as "never".
        const haicopTracked = await env.DB.prepare(
          "SELECT last_started_at, last_finished_at, last_status, last_error, notices_processed, last_sync_at FROM haicop_sync_state WHERE id = 1"
        ).first();
        const haicopState = haicopTracked as Record<string, unknown> | null;
        const catalog = [
          { id: "TED", name: "Tenders Electronic Daily", scope: "الاتحاد الأوروبي والجهات المشاركة", url: "https://ted.europa.eu/", data: "إعلانات المناقصات" },
          { id: "HAICOP", name: "HAICOP", scope: "تونس", url: "https://www.marchespublics.gov.tn/", data: "إعلانات الصفقات العمومية" },
          { id: "TUNEPS", name: "TUNEPS", scope: "تونس", url: "https://www.tuneps.tn/portail/offres", data: "إعلانات الشراء الإلكتروني" },
          { id: "WORLDBANK", name: "World Bank Procurement", scope: "مشاريع البنك الدولي في الدول المشاركة", url: "https://projects.worldbank.org/en/projects-operations/procurement", data: "إعلانات مشتريات المشاريع" },
          { id: "PNCP", name: "PNCP", scope: "البرازيل", url: "https://pncp.gov.br/", data: "إعلانات المشتريات العمومية" },
          { id: "BOAMP", name: "BOAMP", scope: "فرنسا", url: "https://www.boamp.fr/", data: "إعلانات الصفقات العمومية" },
          { id: "CanadaBuys", name: "CanadaBuys", scope: "المشتريات الفدرالية الكندية", url: "https://canadabuys.canada.ca/en/tender-opportunities", data: "إعلانات المناقصات" },
          { id: "CanadaBuys Awards", name: "CanadaBuys Awards", scope: "كندا", url: "https://open.canada.ca/data/en/dataset/a1acb126-9ce8-40a9-b889-5da2b1dd20cb", data: "إشعارات نتائج الترسية" },
          { id: "UK Find a Tender", name: "UK Find a Tender", scope: "المملكة المتحدة", url: "https://www.find-tender.service.gov.uk/", data: "إعلانات المشتريات" },
          { id: "UK Contracts Finder", name: "UK Contracts Finder", scope: "المملكة المتحدة", url: "https://www.contractsfinder.service.gov.uk/", data: "إعلانات العقود" },
        ];
        return json({
          sources: catalog.map((source) => {
            const registryState = states.get(source.id) as Record<string, unknown> | undefined;
            const registryStartedAt = Date.parse(String(registryState?.last_started_at ?? ""));
            const haicopStartedAt = Date.parse(String(haicopState?.last_started_at ?? ""));
            const useHaicopState = source.id === "HAICOP" && haicopState !== null &&
              (!registryState || !Number.isFinite(registryStartedAt) ||
                (Number.isFinite(haicopStartedAt) && haicopStartedAt >= registryStartedAt));
            const state = useHaicopState ? haicopState : registryState;
            return {
              ...source,
              sync_status: state?.last_status ?? "never",
              last_started_at: state?.last_started_at ?? null,
              last_finished_at: state?.last_finished_at ?? null,
              last_imported: Number(
                source.id === "HAICOP"
                  ? (state?.notices_processed ?? state?.last_imported ?? 0)
                  : (state?.last_imported ?? 0),
              ),
              has_error: Boolean(state?.last_error),
            };
          }),
          coverage_note: "وجود المصدر في القائمة لا يثبت اكتمال تغطيته أو نجاح آخر مزامنة. تحقق من حالة المزامنة وتاريخها.",
        }, 200, { "Cache-Control": "public, s-maxage=30, max-age=0" });
      } catch {
        return json({ error: "Source status is temporarily unavailable" }, 503);
      }
    }

    // Public procurement notices and aggregate historical insights are public.
    // Private account, document, assistant and bid-analysis routes are handled above
    // and require their own session/tenant checks.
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
          const values = countryRegionValues(region);
          const exactPlaceholders = values.exact.map(() => "?").join(", ");
          const prefixConditions = values.prefixes.map(() => "(lower(coalesce(region, '')) LIKE ? OR lower(coalesce(region, '')) LIKE ?)").join(" OR ");
          const regionParts = ["lower(coalesce(region, '')) IN (" + exactPlaceholders + ")"];
          const regionParams = [...values.exact];
          if (prefixConditions) {
            regionParts.push("(" + prefixConditions + ")");
            for (const prefix of values.prefixes) {
              regionParams.push(prefix + " ·%", prefix + " —%");
            }
          }
          if (values.sources.length) {
            regionParts.push("source IN (" + values.sources.map(() => "?").join(", ") + ")");
            regionParams.push(...values.sources);
          }
          conditions.push("(" + regionParts.join(" OR ") + ")");
          params.push(...regionParams);
        }
        if (source) {
          conditions.push("source = ?");
          params.push(source);
        }
        const deadlineInstant = `datetime(trim(deadline),
          CASE
            WHEN source = 'CanadaBuys'
              AND upper(trim(deadline)) NOT LIKE '%Z'
              AND trim(deadline) NOT GLOB '*[+-][0-9][0-9]:[0-9][0-9]'
              AND trim(deadline) NOT GLOB '*[+-][0-9][0-9][0-9][0-9]'
            THEN '+5 hours'
            ELSE '+0 seconds'
          END
        )`;
        const expiredDeadline = `(
          (length(trim(deadline)) = 10
            AND date(trim(deadline)) IS NOT NULL
            AND date(trim(deadline)) < date('now'))
          OR
          (length(trim(deadline)) > 10
            AND ${deadlineInstant} IS NOT NULL
            AND ${deadlineInstant} < datetime('now'))
        )`;
        const missingOrInvalidDeadline = `(
          deadline IS NULL
          OR trim(deadline) = ''
          OR (length(trim(deadline)) = 10 AND date(trim(deadline)) IS NULL)
          OR (length(trim(deadline)) > 10 AND datetime(trim(deadline)) IS NULL)
          OR length(trim(deadline)) < 10
        )`;

        if (status === "open") {
          conditions.push(`status = 'open' AND deadline IS NOT NULL
            AND trim(deadline) <> ''
            AND NOT ${expiredDeadline}
            AND NOT ${missingOrInvalidDeadline}`);
        } else if (status === "closed") {
          conditions.push(`(status = 'closed' OR (status = 'open' AND ${expiredDeadline}))`);
        } else if (status === "review_required") {
          conditions.push(`(status = 'review_required' OR (status = 'open' AND ${missingOrInvalidDeadline}))`);
        } else if (status === "completed") {
          conditions.push("status = 'completed'");
        } else {
          conditions.push("status IN ('open', 'closed', 'completed', 'review_required')");
        }
        const where = conditions.join(" AND ");
        const derivedStatus = `CASE
          WHEN status = 'open' AND ${expiredDeadline} THEN 'closed'
          WHEN status = 'open' AND ${missingOrInvalidDeadline} THEN 'review_required'
          ELSE status
        END`;

        const rows = await env.DB.prepare(
          `SELECT id, source, source_id, title, buyer, category, region,
                  published_at, deadline, estimated_value, awardee, award_amount, award_currency, url, summary,
                  ${derivedStatus} AS status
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

    // Any private route not explicitly implemented above remains unavailable.
    return json({ error: "Not found" }, 404);
  },
  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    // One hourly trigger handles verified award learning. At 15:45 UTC it
    // also advances the historical notice backfill in the same invocation.
    // This preserves five account-level Cron Triggers on the Workers Free plan
    // while keeping both intelligence tasks isolated from source collection.
    if (controller.cron === "45 * * * *") {
      const scheduledAt = new Date(controller.scheduledTime);
      ctx.waitUntil((async () => {
        if (scheduledAt.getUTCHours() === 15) {
          try {
            const historical = await learnHistoricalOpportunities(env.DB, scheduledAt, 250);
            console.log(JSON.stringify({
              event: "historical_intelligence_learning",
              ...historical,
            }));
          } catch (error) {
            console.error("Historical intelligence learning failed", error);
          }
        }

        let sync: Awaited<ReturnType<typeof syncHaicopAwardResults>> | null = null;
        let syncError: string | null = null;
        try {
          sync = await syncHaicopAwardResults(env.DB, scheduledAt);
        } catch (error) {
          syncError = String(error).slice(0, 700);
          console.error("HAICOP award results sync failed; continuing outcome learning", error);
        }

        try {
          const learning = await learnHistoricalOutcomes(env.DB, scheduledAt);
          console.log(JSON.stringify({
            event: "haicop_award_results_incremental_cycle",
            sync: sync ?? { status: "error", error: syncError },
            outcome_learning: learning,
          }));
        } catch (error) {
          console.error("HAICOP outcome learning failed", error);
        }
      })().catch((error) => {
        console.error("Historical intelligence scheduled invocation failed", error);
      }));
      return;
    }

    // Split the daily source refresh into four bounded cohorts. The CSV-based
    // CanadaBuys imports each get their own invocation to avoid exhausting the
    // scheduled Worker CPU budget while preserving independent source state.
    const collectorCohorts: Record<string, readonly GlobalCollectorSource[]> = {
      "0 15 * * *": ["TED", "HAICOP", "WORLDBANK", "PNCP"],
      "10 15 * * *": ["TUNEPS", "BOAMP", "UK Find a Tender", "UK Contracts Finder"],
      "20 15 * * *": ["CanadaBuys"],
      "30 15 * * *": ["CanadaBuys Awards"],
    };
    const selectedSources = collectorCohorts[controller.cron];
    if (!selectedSources) return;

    // Keep daily maintenance in the first source cohort, but isolate the
    // historical backfill in its own scheduled invocation (45 minutes later).
    // waitUntil tasks share the invocation CPU budget even when started separately.
    if (controller.cron === "0 15 * * *") {
      ctx.waitUntil(
        pruneAuthRateLimits(env.DB).catch((error) => {
          console.error("Authentication rate-limit cleanup failed", error);
        }),
      );
    }

    ctx.waitUntil(
      runGlobalProcurementCollectors(env.DB, new Date(controller.scheduledTime), selectedSources).then((result) => {
        console.log(JSON.stringify(result));
      }).catch((error) => {
        console.error("Global procurement collector cohort failed", error);
      }),
    );
  },
};
