import { betterAuth } from "better-auth";
import { hashPassword, verifyPassword } from "./password-hashing.ts";
import { resolveOrganizationAccess } from "./tenant-authorization.ts";
import { closeExpiredOpportunities } from "./expiry.ts";
import { checkAuthPasswordRequest } from "./password-security.ts";
import { handlePrivateDocumentRequest } from "./document-routes.ts";
import { resolveSupabaseBearerSession } from "./supabase-session.ts";
import { handleAssistantChat } from "./assistant-chat.ts";
import { syncTedOpportunities } from "./ted-ingestion.ts";
import { syncHaicopOpportunities } from "./haicop-ingestion.ts";
import { handleBidAnalysisRequest } from "./bid-analysis.ts";
import { publicSearchPage } from "./public-search-page.ts";

export interface Env {
  DB: D1Database;
  AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> };
  BETTER_AUTH_SECRET?: string;
  APP_URL?: string;
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
}

const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "DENY",
      "Access-Control-Allow-Origin": "*",
    },
  });

function boundedInteger(value: string | null, fallback: number, max: number): number {
  if (value === null || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, max);
}

async function getRequestSession(headers: Headers, env: Env) {
  if (env.BETTER_AUTH_SECRET && env.APP_URL) {
    try {
      const session = await createAuth(env).api.getSession({ headers });
      if (session?.user?.id) return session;
    } catch {
      // Preserve the existing Supabase login during the staged migration.
    }
  }
  return resolveSupabaseBearerSession(headers, env);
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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/bid-analysis/analyze" && request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Max-Age": "600",
      } });
    }
    if (url.pathname === "/api/bid-analysis/analyze") {
      return handleBidAnalysisRequest(request, env.DB, (headers) => getRequestSession(headers, env), env.AI);
    }

    if (url.pathname === "/__bidlens-ai/chat" && request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Max-Age": "600",
      } });
    }
    if (url.pathname === "/__bidlens-ai/chat") {
      return handleAssistantChat(request, env.DB, env.AI, (headers) => getRequestSession(headers, env));
    }

    if (
      request.method === "OPTIONS" &&
      /^\/api\/organizations\/[^/]+\/documents(?:\/[^/]+)?$/.test(url.pathname)
    ) {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Content-Type, X-File-Name",
          "Access-Control-Max-Age": "600",
        },
      });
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
        if (request.method === "POST") {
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
        return await auth.handler(request);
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
        return json({
          status: "ok",
          service: "bidlens-ai-cloudflare-dev",
          database: "connected",
          runtime: "cloudflare-workers",
          ted_sync: sync ?? { last_status: "not_initialized" },
          haicop_sync: haicopSync ?? { last_status: "not_initialized" },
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
        const limit = Math.max(1, boundedInteger(url.searchParams.get("limit"), 20, 50));
        const offset = boundedInteger(url.searchParams.get("offset"), 0, 10000);

        const where = `(? = '' OR instr(lower(title), lower(?)) > 0
          OR instr(lower(coalesce(buyer, '')), lower(?)) > 0
          OR instr(lower(coalesce(summary, '')), lower(?)) > 0)
          AND (? = '' OR lower(coalesce(region, '')) = lower(?))
          AND (? = '' OR source = ?)
          AND status IN ('open', 'review_required')`;
        const params = [query, query, query, query, region, region, source, source];

        const count = await env.DB.prepare(
          `SELECT COUNT(*) AS total FROM opportunities WHERE ${where}`,
        ).bind(...params).first<{ total: number }>();

        const rows = await env.DB.prepare(
          `SELECT id, source, source_id, title, buyer, category, region,
                  published_at, deadline, estimated_value, url, summary, status
           FROM opportunities WHERE ${where}
           ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?`,
        ).bind(...params, limit, offset).all();

        const total = Number(count?.total ?? 0);
        return json({
          data: rows.results,
          pagination: {
            total,
            limit,
            offset,
            has_more: offset + rows.results.length < total,
          },
          filters: { q: query, region, source },
        });
      } catch {
        return json({ error: "Unable to query public opportunities" }, 503);
      }
    }

    // Private business routes remain closed until session validation and
    // organization-membership authorization tests pass for multiple tenants.
    return json({ error: "Not found" }, 404);
  },
  scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    ctx.waitUntil(
      syncTedOpportunities(
        env.DB,
        env.SUPABASE_URL || "",
        env.SUPABASE_PUBLISHABLE_KEY || "",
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
          const closed = await closeExpiredOpportunities(env.DB, new Date(), "HAICOP");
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
  },
};
