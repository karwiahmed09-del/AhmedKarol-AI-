import { betterAuth } from "better-auth";
import { hashPassword, verifyPassword } from "./password-hashing.ts";
import { resolveOrganizationAccess } from "./tenant-authorization.ts";
import { closeExpiredOpportunities } from "./expiry.ts";
import { checkAuthPasswordRequest, isPasswordCompromised } from "./password-security.ts";
import { handlePrivateDocumentRequest } from "./document-routes.ts";
import { handleAssistantChat } from "./assistant-chat.ts";
import { syncTedOpportunities, syncTedRecentOpportunities } from "./ted-ingestion.ts";
import { syncHaicopOpportunities } from "./haicop-ingestion.ts";
import { syncWorldBankOpportunities } from "./worldbank-ingestion.ts";
import { handleBidAnalysisRequest } from "./bid-analysis.ts";
import { publicSearchPage } from "./public-search-page.ts";
import { legacyMigrationPage } from "./legacy-migration-page.ts";
import { verifyGitHubActionsOidcToken } from "./github-oidc.ts";
import { handleOrganizations, handleCompanyCapabilityProfile } from "./workspace.ts";
import { handleSavedSearches, handleNotificationPreferences } from "./saved-searches.ts";
import { handleAlertEvents } from "./alerts.ts";
import { appPage } from "./app-page.ts";
import { handleOrganizationTeam, acceptOrganizationInvitation } from "./team.ts";
import { handleUserProfile, handlePublicPlans, handleOrganizationSubscription } from "./account-routes.ts";
import { handleTenderAssessment } from "./tender-assessments.ts";

export interface Env {
  DB: D1Database;
  AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> };
  BETTER_AUTH_SECRET?: string;
  APP_URL?: string;
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SAM_GOV_API_KEY?: string;
  UNGM_CLIENT_ID?: string;
  UNGM_CLIENT_SECRET?: string;
}

const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "DENY",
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

async function getNativeRequestSession(headers: Headers, env: Env) {
  if (!env.BETTER_AUTH_SECRET || !env.APP_URL) return null;
  try {
    return await createAuth(env).api.getSession({ headers });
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

async function legacyMigrationRateKey(scope: "email" | "ip", value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(scope + "\0" + value),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function consumeLegacyMigrationAttempt(
  db: D1Database,
  key: string,
  limit: number,
  now: number,
): Promise<boolean> {
  const windowMs = 15 * 60 * 1000;
  const prior = await db.prepare(
    "SELECT attempts, window_started_at, blocked_until FROM legacy_password_migration_attempts WHERE key = ?",
  ).bind(key).first<{ attempts: number; window_started_at: number; blocked_until: number }>();

  const windowStartedAt = Number(prior?.window_started_at || now);
  const activeWindow = Boolean(prior && now - windowStartedAt < windowMs);
  if (
    Number(prior?.blocked_until || 0) > now ||
    (activeWindow && Number(prior?.attempts || 0) >= limit)
  ) {
    return false;
  }

  const attempts = activeWindow ? Number(prior?.attempts || 0) + 1 : 1;
  const blockedUntil = attempts >= limit ? now + windowMs : 0;
  await db.prepare(
    "INSERT INTO legacy_password_migration_attempts (key, attempts, window_started_at, blocked_until) " +
    "VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET attempts = excluded.attempts, " +
    "window_started_at = excluded.window_started_at, blocked_until = excluded.blocked_until",
  ).bind(key, attempts, activeWindow ? windowStartedAt : now, blockedUntil).run();

  return true;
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
  if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email) || email.length > 320 || password.length < 8 || password.length > 256) {
    return json({ error: "Invalid email or password" }, 400);
  }

  const now = Date.now();
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const emailKey = await legacyMigrationRateKey("email", email);
  const ipKey = await legacyMigrationRateKey("ip", ip);
  const emailAllowed = await consumeLegacyMigrationAttempt(env.DB, emailKey, 5, now);
  const ipAllowed = await consumeLegacyMigrationAttempt(env.DB, ipKey, 20, now);
  if (!emailAllowed || !ipAllowed) {
    return json({ error: "Too many attempts. Try again later." }, 429);
  }

  // Supabase's built-in leaked-password protection is plan-gated. Apply the
  // same HIBP k-anonymity check before copying a legacy credential into D1.
  try {
    if (await isPasswordCompromised(password)) {
      return json({ error: "This password has appeared in known data breaches. Reset it to a different password before migrating." }, 400);
    }
  } catch {
    return json({ error: "Password security verification is temporarily unavailable. Retry later." }, 503);
  }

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
      body: JSON.stringify({ email, password }),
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

    if (request.method === "GET" && url.pathname === "/health/live") {
      return json({ status: "ok", service: "bidlens-ai-cloudflare-dev", runtime: "cloudflare-workers" });
    }

    if (url.pathname === "/api/alert-events") {
      try {
        return await handleAlertEvents(request, env.DB, (headers) => getNativeRequestSession(headers, env));
      } catch {
        return json({ error: "Alert inbox unavailable" }, 503);
      }
    }

    if (url.pathname === "/api/saved-searches") {
      try {
        return await handleSavedSearches(request, env.DB, (headers) => getNativeRequestSession(headers, env));
      } catch {
        return json({ error: "Saved searches service unavailable" }, 503);
      }
    }

    if (url.pathname === "/api/notification-preferences") {
      try {
        return await handleNotificationPreferences(request, env.DB, (headers) => getNativeRequestSession(headers, env));
      } catch {
        return json({ error: "Notification preferences unavailable" }, 503);
      }
    }

    if (url.pathname === "/api/organizations") {
      try {
        return await handleOrganizations(request, env.DB, (headers) => getNativeRequestSession(headers, env));
      } catch {
        return json({ error: "Organization workspace unavailable" }, 503);
      }
    }

    if (url.pathname === "/api/tender-assessments") {
      try { return await handleTenderAssessment(request, env.DB, null, (headers) => getNativeRequestSession(headers, env)); }
      catch { return json({ error: "Tender assessment service unavailable" }, 503); }
    }

    if (url.pathname === "/api/profile") {
      try { return await handleUserProfile(request, env.DB, (headers) => getNativeRequestSession(headers, env)); }
      catch { return json({ error: "Profile service unavailable" }, 503); }
    }
    if (url.pathname === "/api/plans") {
      try { return await handlePublicPlans(request, env.DB); }
      catch { return json({ error: "Plans service unavailable" }, 503); }
    }
    const subscriptionMatch = url.pathname.match(/^\/api\/organizations\/([^/]+)\/subscription$/);
    if (subscriptionMatch) {
      let organizationId: string;
      try { organizationId = decodeURIComponent(subscriptionMatch[1]); }
      catch { return json({ error: "Not found" }, 404); }
      try { return await handleOrganizationSubscription(request, env.DB, organizationId, (headers) => getNativeRequestSession(headers, env)); }
      catch { return json({ error: "Subscription service unavailable" }, 503); }
    }

    if (url.pathname === "/api/invitations/accept") {
      try { return await acceptOrganizationInvitation(request, env.DB, (headers) => getNativeRequestSession(headers, env)); }
      catch { return json({ error: "Invitation service unavailable" }, 503); }
    }

    const teamMatch = url.pathname.match(/^\/api\/organizations\/([^/]+)\/(?:team(?:\/([^/]+))?|invitations(?:\/([^/]+))?)$/);
    if (teamMatch) {
      let organizationId: string;
      try { organizationId = decodeURIComponent(teamMatch[1]); }
      catch { return json({ error: "Not found" }, 404); }
      const memberUserId = teamMatch[2] ? decodeURIComponent(teamMatch[2]) : null;
      const invitationId = teamMatch[3] ? decodeURIComponent(teamMatch[3]) : null;
      try {
        return await handleOrganizationTeam(request, env.DB, organizationId, invitationId, memberUserId,
          (headers) => getNativeRequestSession(headers, env), env.APP_URL);
      } catch { return json({ error: "Team service unavailable" }, 503); }
    }

    const companyProfileMatch = url.pathname.match(/^\/api\/organizations\/([^/]+)\/company-profile$/);
    if (companyProfileMatch) {
      let organizationId: string;
      try {
        organizationId = decodeURIComponent(companyProfileMatch[1]);
      } catch {
        return json({ error: "Not found" }, 404);
      }
      try {
        return await handleCompanyCapabilityProfile(
          request, env.DB, organizationId, (headers) => getNativeRequestSession(headers, env),
        );
      } catch {
        return json({ error: "Company profile service unavailable" }, 503);
      }
    }

    if (url.pathname === "/api/bid-analysis/analyze" && request.method === "OPTIONS") {
      return privateCorsPreflight(request, env, "POST, OPTIONS", "Authorization, Content-Type");
    }
    if (url.pathname === "/api/bid-analysis/analyze") {
      return handleBidAnalysisRequest(request, env.DB, (headers) => getNativeRequestSession(headers, env), env.AI, env.APP_URL);
    }

    if (url.pathname === "/__bidlens-ai/chat" && request.method === "OPTIONS") {
      return privateCorsPreflight(request, env, "POST, OPTIONS", "Authorization, Content-Type");
    }
    if (url.pathname === "/__bidlens-ai/chat") {
      return handleAssistantChat(request, env.DB, env.AI, (headers) => getNativeRequestSession(headers, env), env.APP_URL);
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
          (headers) => getNativeRequestSession(headers, env),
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
          (headers) => getNativeRequestSession(headers, env),
        );
        return json(result.body, result.status);
      } catch {
        return json({ error: "Authorization service unavailable" }, 503);
      }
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

    if (request.method === "GET" && url.pathname === "/app") {
      return appPage();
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
        const [sync, recentTedSync] = await Promise.all([
          env.DB.prepare(
            "SELECT last_status, last_started_at, last_finished_at, last_cycle_completed_at, " +
            "pages_processed, notices_processed, expected_notices FROM ted_sync_state WHERE id = 1"
          ).first(),
          env.DB.prepare(
            "SELECT last_status, last_started_at, last_finished_at, last_cycle_completed_at, " +
            "pages_processed, notices_processed, expected_notices FROM ted_recent_sync_state WHERE id = 1"
          ).first(),
        ]);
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
          ted_recent_refresh: recentTedSync ?? { last_status: "not_initialized" },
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
      (async () => {
        const recent = await syncTedRecentOpportunities(env.DB, new Date(), fetch, 30);
        console.log(JSON.stringify({ event: "ted_recent_refresh", ...recent }));
        const sync = await syncTedOpportunities(env.DB, new Date(), fetch, 15);
        // Expiry runs only after the full historical TED cursor completes.
        const closed = sync.cycle_completed
          ? await closeExpiredOpportunities(env.DB, new Date(), "TED")
          : 0;
        console.log(JSON.stringify({
          event: "ted_opportunity_backfill",
          ...sync,
          expired_opportunities_closed: closed,
        }));
      })().catch((error) => {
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
