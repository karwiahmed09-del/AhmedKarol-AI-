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
import { legacyMigrationPage } from "./legacy-migration-page.ts";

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

async function handleLegacyCredentialTransfer(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) return json({ error: "Transfer validation unavailable" }, 503);
  const suppliedSecret = request.headers.get("x-bidlens-transfer-secret") || "";
  if (suppliedSecret.length < 64 || suppliedSecret.length > 256) return json({ error: "Unauthorized" }, 401);

  const declaredLength = Number(request.headers.get("Content-Length") || "0");
  if (declaredLength > 4096) return json({ error: "Request too large" }, 413);
  let payload: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 4096) return json({ error: "Request too large" }, 413);
    payload = JSON.parse(raw);
  } catch { return json({ error: "Invalid request" }, 400); }
  if (!payload || typeof payload !== "object") return json({ error: "Invalid request" }, 400);
  const body = payload as Record<string, unknown>;
  const userId = typeof body.userId === "string" ? body.userId : "";
  const passwordHash = typeof body.passwordHash === "string" ? body.passwordHash : "";
  // One-time, single-account migration. Never accept a caller-selected user ID.
  if (userId !== "a50f2489-318a-463e-bc5a-155d34a331eb" ||
      !/^\\$2[aby]\\$10\\$[./A-Za-z0-9]{53}$/.test(passwordHash)) {
    return json({ error: "Invalid migration payload" }, 400);
  }

  let supabaseUrl: URL;
  try { supabaseUrl = new URL(env.SUPABASE_URL); } catch { return json({ error: "Transfer validation unavailable" }, 503); }
  if (supabaseUrl.protocol !== "https:" || !supabaseUrl.hostname.endsWith(".supabase.co")) {
    return json({ error: "Transfer validation unavailable" }, 503);
  }
  let validation: Response;
  try {
    validation = await fetch(new URL("/functions/v1/bidlens-api?action=verify-credential-transfer", supabaseUrl), {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_PUBLISHABLE_KEY,
        "Content-Type": "application/json",
        "x-bidlens-transfer-secret": suppliedSecret,
      },
      body: "{}",
      signal: AbortSignal.timeout(8000),
    });
  } catch { return json({ error: "Transfer authorization unavailable" }, 503); }
  if (!validation.ok) return json({ error: "Unauthorized" }, 401);

  const user = await env.DB.prepare('SELECT id FROM "user" WHERE id = ? AND emailVerified = 1')
    .bind(userId).first<{ id: string }>();
  if (!user) return json({ error: "Target account not found or not verified" }, 404);
  const credential = await env.DB.prepare("SELECT id FROM account WHERE userId = ? AND providerId = 'credential' LIMIT 1")
    .bind(userId).first();
  if (credential) return json({ error: "Credential already migrated" }, 409);

  const now = Date.now();
  await env.DB.prepare("INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?, ?, 'credential', ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), userId, userId, passwordHash, now, now).run();
  return json({ status: "migrated", userId });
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

async function handleLegacyPasswordMigration(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!env.APP_URL || !env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) return json({ error: "Legacy migration is not configured" }, 503);
  const origin = request.headers.get("Origin");
  if (!origin || origin !== new URL(env.APP_URL).origin) return json({ error: "Origin not allowed" }, 403);

  const declaredLength = Number(request.headers.get("Content-Length") || "0");
  if (declaredLength > 4096) return json({ error: "Request too large" }, 413);
  let payload: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 4096) return json({ error: "Request too large" }, 413);
    payload = JSON.parse(raw);
  } catch { return json({ error: "Invalid request" }, 400); }
  if (!payload || typeof payload !== "object") return json({ error: "Invalid request" }, 400);
  const body = payload as Record<string, unknown>;
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const captchaToken = typeof body.captchaToken === "string" ? body.captchaToken : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320 || password.length < 8 || password.length > 256 || captchaToken.length < 20 || captchaToken.length > 4096) {
    return json({ error: "Invalid email or password" }, 400);
  }

  const now = Date.now();
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email + "\0" + ip));
  const rateKey = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const prior = await env.DB.prepare("SELECT attempts, window_started_at, blocked_until FROM legacy_password_migration_attempts WHERE key = ?")
    .bind(rateKey).first<{ attempts: number; window_started_at: number; blocked_until: number }>();
  if (Number(prior?.blocked_until || 0) > now ||
      (Number(prior?.attempts || 0) >= 5 && now - Number(prior?.window_started_at || 0) < 15 * 60 * 1000)) {
    return json({ error: "Too many attempts. Try again later." }, 429);
  }
  const activeWindow = Boolean(prior && now - Number(prior.window_started_at) < 15 * 60 * 1000);
  const attempts = activeWindow ? Number(prior!.attempts) + 1 : 1;
  await env.DB.prepare("INSERT INTO legacy_password_migration_attempts (key, attempts, window_started_at, blocked_until) VALUES (?, ?, ?, 0) ON CONFLICT(key) DO UPDATE SET attempts = excluded.attempts, window_started_at = excluded.window_started_at, blocked_until = 0")
    .bind(rateKey, attempts, activeWindow ? Number(prior!.window_started_at) : now).run();

  const existingUser = await env.DB.prepare('SELECT id, email, emailVerified FROM "user" WHERE lower(email) = ? LIMIT 1')
    .bind(email).first<{ id: string; email: string; emailVerified: number }>();
  if (!existingUser || Number(existingUser.emailVerified) !== 1) {
    return json({ error: "Account could not be verified. Check your credentials or use account recovery." }, 401);
  }
  const existingCredential = await env.DB.prepare("SELECT id FROM account WHERE userId = ? AND providerId = 'credential' LIMIT 1")
    .bind(existingUser.id).first();
  if (existingCredential) return json({ error: "This account is already migrated. Sign in normally." }, 409);

  let supabaseUrl: URL;
  try { supabaseUrl = new URL(env.SUPABASE_URL); } catch { return json({ error: "Legacy migration is not configured" }, 503); }
  if (supabaseUrl.protocol !== "https:" || !supabaseUrl.hostname.endsWith(".supabase.co")) {
    return json({ error: "Legacy migration is not configured" }, 503);
  }

  let legacyResponse: Response;
  try {
    legacyResponse = await fetch(new URL("/auth/v1/token?grant_type=password", supabaseUrl), {
      method: "POST",
      headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ email, password, gotrue_meta_security: { captcha_token: captchaToken } }),
      signal: AbortSignal.timeout(8000),
    });
  } catch { return json({ error: "Legacy account verification is temporarily unavailable." }, 503); }
  if (!legacyResponse.ok) return json({ error: "Account could not be verified. Check your credentials or use account recovery." }, 401);

  let legacy: unknown;
  try { legacy = await legacyResponse.json(); } catch { return json({ error: "Legacy account verification failed." }, 502); }
  const legacyUser = legacy && typeof legacy === "object" && "user" in legacy ? (legacy as { user?: unknown }).user : null;
  const legacyId = legacyUser && typeof legacyUser === "object" && "id" in legacyUser ? String((legacyUser as { id: unknown }).id) : "";
  const legacyEmail = legacyUser && typeof legacyUser === "object" && "email" in legacyUser ? String((legacyUser as { email: unknown }).email).trim().toLowerCase() : "";
  const accessToken = legacy && typeof legacy === "object" && "access_token" in legacy ? String((legacy as { access_token: unknown }).access_token) : "";
  if (!legacyId || legacyId !== existingUser.id || legacyEmail !== email || !accessToken) {
    return json({ error: "Account could not be verified. Check your credentials or use account recovery." }, 401);
  }

  try {
    await fetch(new URL("/auth/v1/logout?scope=local", supabaseUrl), {
      method: "POST",
      headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(5000),
    });
  } catch { /* Never return or persist the legacy access token. */ }

  const passwordHash = await hashPassword(password);
  await env.DB.prepare("INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?, ?, 'credential', ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), existingUser.id, existingUser.id, passwordHash, now, now).run();

  const auth = createAuth(env);
  const signInHeaders = new Headers({ "Content-Type": "application/json", Origin: origin, "CF-Connecting-IP": ip });
  const userAgent = request.headers.get("User-Agent");
  if (userAgent) signInHeaders.set("User-Agent", userAgent);
  return auth.handler(new Request(new URL("/api/auth/sign-in/email", request.url), {
    method: "POST", headers: signInHeaders, body: JSON.stringify({ email, password, rememberMe: true }),
  }));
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

    if (url.pathname === "/internal/migrate-legacy-credential") {
      try { return await handleLegacyCredentialTransfer(request, env); }
      catch { return json({ error: "Credential transfer failed safely" }, 503); }
    }

    if (url.pathname === "/api/auth/migrate-legacy-password") {
      try { return await handleLegacyPasswordMigration(request, env); }
      catch { return json({ error: "Legacy password migration failed safely. Retry or use account recovery." }, 503); }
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

    if (request.method === "GET" && url.pathname === "/account-migration") {
      return legacyMigrationPage();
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
