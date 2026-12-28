import { betterAuth } from "better-auth";
import { hashPassword, verifyPassword } from "./password-hashing.ts";
import { resolveOrganizationAccess } from "./tenant-authorization.ts";
import { closeExpiredOpportunities } from "./expiry.ts";
import { checkAuthPasswordRequest } from "./password-security.ts";
import { handlePrivateDocumentRequest } from "./document-routes.ts";
import { readDocumentBytes } from "./document-storage.ts";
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

const TEST_AUTH_TOKEN_SHA256 = "101a463232d4182fb755efd49fdcda746e00816a8ff620a673cd7865931cf7d5";

async function isValidTestAuthToken(token: string): Promise<boolean> {
  if (token.length !== 64) return false;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const actual = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return actual === TEST_AUTH_TOKEN_SHA256;
}

async function runTenantAcceptanceTest(env: Env): Promise<Record<string, unknown>> {
  const userA = crypto.randomUUID();
  const userB = crypto.randomUUID();
  const orgA = crypto.randomUUID();
  const orgB = crypto.randomUUID();
  const accountA = crypto.randomUUID();
  const accountB = crypto.randomUUID();
  const membershipA = crypto.randomUUID();
  const membershipB = crypto.randomUUID();
  const emailA = `bidlens-qa-a-${userA}@example.invalid`;
  const emailB = `bidlens-qa-b-${userB}@example.invalid`;
  const passwordA = `qa-${crypto.randomUUID()}-CompanyA!`;
  const passwordB = `qa-${crypto.randomUUID()}-CompanyB!`;
  const now = Date.now();
  const appUrl = env.APP_URL || "https://bidlens-ai-cloudflare-dev.bidlens-ai.workers.dev";
  const docs: string[] = [];
  const checks: Record<string, boolean> = {};
  const diagnostics: Record<string, unknown> = {};
  let error: string | null = null;
  let cleanup = false;
  const sessionLookup = (headers: Headers) => getRequestSession(headers, env);

  const signIn = async (email: string, password: string): Promise<string> => {
    const authResponse = await createAuth(env).handler(new Request(new URL("/api/auth/sign-in/email", appUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: new URL(appUrl).origin },
      body: JSON.stringify({ email, password, rememberMe: true }),
    }));
    if (!authResponse.ok) throw new Error(`signin_${authResponse.status}`);
    const responseHeaders = authResponse.headers as Headers & { getSetCookie?: () => string[] };
    const cookieLines = responseHeaders.getSetCookie?.() ?? [authResponse.headers.get("set-cookie") || ""];
    const cookie = cookieLines
      .flatMap((line) => line.split(/,(?=\\s*[^;,]+=)/))
      .map((line) => line.split(";")[0].trim())
      .filter(Boolean)
      .join("; ");
    if (!cookie || !/session_token=/i.test(cookie)) throw new Error("signin_cookie_missing");
    return cookie;
  };

  const privateRequest = (
    orgId: string,
    cookie: string,
    method: string,
    docId?: string,
    body?: string,
    fileName?: string,
  ) => new Request(new URL(`/api/organizations/${orgId}/documents${docId ? `/${docId}` : ""}`, appUrl), {
    method,
    headers: {
      Cookie: cookie,
      ...(body !== undefined ? { "Content-Type": "text/plain; charset=utf-8" } : {}),
      ...(fileName ? { "X-File-Name": fileName } : {}),
    },
    ...(body !== undefined ? { body } : {}),
  });

  const cleanupTestData = async () => {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM document_objects WHERE id IN (?, ?)").bind(docs[0] || "", docs[1] || ""),
      env.DB.prepare("DELETE FROM session WHERE userId IN (?, ?)").bind(userA, userB),
      env.DB.prepare("DELETE FROM account WHERE userId IN (?, ?)").bind(userA, userB),
      env.DB.prepare("DELETE FROM organization_members WHERE user_id IN (?, ?)").bind(userA, userB),
      env.DB.prepare("DELETE FROM organizations WHERE id IN (?, ?)").bind(orgA, orgB),
      env.DB.prepare('DELETE FROM "user" WHERE id IN (?, ?)').bind(userA, userB),
    ]);
  };

  try {
    const [passwordHashA, passwordHashB] = await Promise.all([hashPassword(passwordA), hashPassword(passwordB)]);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)')
        .bind(userA, "BidLens QA Company A", emailA, now, now),
      env.DB.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)')
        .bind(userB, "BidLens QA Company B", emailB, now, now),
      env.DB.prepare("INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?, ?, 'credential', ?, ?, ?, ?)")
        .bind(accountA, userA, userA, passwordHashA, now, now),
      env.DB.prepare("INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?, ?, 'credential', ?, ?, ?, ?)")
        .bind(accountB, userB, userB, passwordHashB, now, now),
      env.DB.prepare("INSERT INTO organizations (id, name, created_by) VALUES (?, ?, ?)")
        .bind(orgA, "BidLens QA Company A", userA),
      env.DB.prepare("INSERT INTO organizations (id, name, created_by) VALUES (?, ?, ?)")
        .bind(orgB, "BidLens QA Company B", userB),
      env.DB.prepare("INSERT INTO organization_members (id, organization_id, user_id, role) VALUES (?, ?, ?, 'owner')")
        .bind(membershipA, orgA, userA),
      env.DB.prepare("INSERT INTO organization_members (id, organization_id, user_id, role) VALUES (?, ?, ?, 'owner')")
        .bind(membershipB, orgB, userB),
    ]);

    const [cookieA, cookieB] = await Promise.all([signIn(emailA, passwordA), signIn(emailB, passwordB)]);
    const [sessionA, sessionB] = await Promise.all([
      getRequestSession(new Headers({ Cookie: cookieA }), env),
      getRequestSession(new Headers({ Cookie: cookieB }), env),
    ]);
    checks.two_distinct_better_auth_sessions = Boolean(sessionA?.user?.id === userA && sessionB?.user?.id === userB && userA !== userB);
    if (!checks.two_distinct_better_auth_sessions) throw new Error("two_account_signin_failed");

    const textA = "Tender notice\nSubmission deadline: 2027-02-12\nThe bidder must provide a bid security guarantee.";
    const textB = "Tender notice\nSubmission deadline: 2027-03-01\nThe bidder shall provide a performance security guarantee.";
    const [uploadA, uploadB] = await Promise.all([
      handlePrivateDocumentRequest(privateRequest(orgA, cookieA, "POST", undefined, textA, "tender-a.txt"), env.DB, orgA, null, sessionLookup),
      handlePrivateDocumentRequest(privateRequest(orgB, cookieB, "POST", undefined, textB, "tender-b.txt"), env.DB, orgB, null, sessionLookup),
    ]);
    if (uploadA.status !== 201 || uploadB.status !== 201) throw new Error(`document_upload_${uploadA.status}_${uploadB.status}`);
    const [uploadAData, uploadBData] = await Promise.all([uploadA.json() as Promise<any>, uploadB.json() as Promise<any>]);
    const docA = String(uploadAData?.data?.id || "");
    const docB = String(uploadBData?.data?.id || "");
    if (!docA || !docB) throw new Error("document_id_missing");
    docs.push(docA, docB);
    diagnostics.uploads = { company_a_status: uploadA.status, company_b_status: uploadB.status, ids_created: 2 };

    const [listA, listB, listCrossAB, listCrossBA] = await Promise.all([
      handlePrivateDocumentRequest(privateRequest(orgA, cookieA, "GET"), env.DB, orgA, null, sessionLookup),
      handlePrivateDocumentRequest(privateRequest(orgB, cookieB, "GET"), env.DB, orgB, null, sessionLookup),
      handlePrivateDocumentRequest(privateRequest(orgB, cookieA, "GET"), env.DB, orgB, null, sessionLookup),
      handlePrivateDocumentRequest(privateRequest(orgA, cookieB, "GET"), env.DB, orgA, null, sessionLookup),
    ]);
    const [listAData, listBData] = await Promise.all([listA.json() as Promise<any>, listB.json() as Promise<any>]);
    checks.company_a_sees_only_its_document = listA.status === 200 && Array.isArray(listAData.data) && listAData.data.some((item: any) => item.id === docA);
    checks.company_b_sees_only_its_document = listB.status === 200 && Array.isArray(listBData.data) && listBData.data.some((item: any) => item.id === docB);
    checks.cross_company_list_is_denied_both_directions = listCrossAB.status === 404 && listCrossBA.status === 404;

    const chunkRow = await env.DB.prepare("SELECT chunk_bytes FROM document_object_chunks WHERE object_id = ? AND chunk_index = 0").bind(docA).first<any>();
    const chunkValue = chunkRow?.chunk_bytes;
    diagnostics.chunk_debug = {
      type: typeof chunkValue,
      constructor: chunkValue?.constructor?.name ?? null,
      is_array_buffer: chunkValue instanceof ArrayBuffer,
      is_uint8array: chunkValue instanceof Uint8Array,
      is_view: ArrayBuffer.isView(chunkValue),
      byte_length: chunkValue?.byteLength ?? null,
      length: chunkValue?.length ?? null,
      object_tag: Object.prototype.toString.call(chunkValue),
    };
    try {
      const storedA = await readDocumentBytes(env.DB, orgA, docA);
      diagnostics.read_back = {
        found: Boolean(storedA),
        bytes: storedA?.bytes.byteLength ?? 0,
        text: storedA ? new TextDecoder().decode(storedA.bytes) : null,
      };
    } catch (cause) {
      diagnostics.read_back_error = cause instanceof Error ? cause.message : "read_back_failed";
    }

    const [downloadA, downloadB, crossDownload, crossDelete] = await Promise.all([
      handlePrivateDocumentRequest(privateRequest(orgA, cookieA, "GET", docA), env.DB, orgA, docA, sessionLookup),
      handlePrivateDocumentRequest(privateRequest(orgB, cookieB, "GET", docB), env.DB, orgB, docB, sessionLookup),
      handlePrivateDocumentRequest(privateRequest(orgA, cookieB, "GET", docA), env.DB, orgA, docA, sessionLookup),
      handlePrivateDocumentRequest(privateRequest(orgA, cookieB, "DELETE", docA), env.DB, orgA, docA, sessionLookup),
    ]);
    const [downloadAText, downloadBText] = await Promise.all([downloadA.text(), downloadB.text()]);
    checks.own_document_downloads_match = downloadA.status === 200 && downloadB.status === 200 && downloadAText === textA && downloadBText === textB;
    diagnostics.downloads = { company_a_status: downloadA.status, company_b_status: downloadB.status, company_a_text: downloadAText, company_b_text: downloadBText, expected_a_length: textA.length, expected_b_length: textB.length };
    checks.cross_company_download_and_delete_are_denied = crossDownload.status === 404 && crossDelete.status === 404;
    diagnostics.cross_access = { download_status: crossDownload.status, delete_status: crossDelete.status };

    const analysisRequestA = new Request(new URL("/api/bid-analysis/analyze", appUrl), {
      method: "POST", headers: { Cookie: cookieA, "Content-Type": "application/json" },
      body: JSON.stringify({ organization_id: orgA, document_id: docA }),
    });
    const analysisRequestB = new Request(new URL("/api/bid-analysis/analyze", appUrl), {
      method: "POST", headers: { Cookie: cookieB, "Content-Type": "application/json" },
      body: JSON.stringify({ organization_id: orgB, document_id: docB }),
    });
    const analysisCross = new Request(new URL("/api/bid-analysis/analyze", appUrl), {
      method: "POST", headers: { Cookie: cookieB, "Content-Type": "application/json" },
      body: JSON.stringify({ organization_id: orgA, document_id: docA }),
    });
    const [analysisAResponse, analysisBResponse, analysisCrossResponse] = await Promise.all([
      handleBidAnalysisRequest(analysisRequestA, env.DB, sessionLookup, undefined),
      handleBidAnalysisRequest(analysisRequestB, env.DB, sessionLookup, undefined),
      handleBidAnalysisRequest(analysisCross, env.DB, sessionLookup, undefined),
    ]);
    const [analysisA, analysisB] = await Promise.all([analysisAResponse.json() as Promise<any>, analysisBResponse.json() as Promise<any>]);
    diagnostics.analysis = { company_a_status: analysisAResponse.status, company_b_status: analysisBResponse.status, company_a_body: analysisA, company_b_body: analysisB, cross_status: analysisCrossResponse.status };
    checks.company_a_analysis_detects_deadline_and_bid_security =
      analysisAResponse.status === 200 && analysisA.data?.deadline === "2027-02-12" && analysisA.data?.requirements?.some((item: any) => item.category === "bid_security" && item.mandatory);
    checks.company_b_analysis_detects_deadline_and_performance_security =
      analysisBResponse.status === 200 && analysisB.data?.deadline === "2027-03-01" && analysisB.data?.requirements?.some((item: any) => item.category === "performance_security" && item.mandatory);
    checks.cross_company_analysis_is_denied = analysisCrossResponse.status === 404;

    const [memberA, memberB, metadataA, metadataB] = await Promise.all([
      env.DB.prepare("SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?").bind(orgA, userA).first<any>(),
      env.DB.prepare("SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?").bind(orgB, userB).first<any>(),
      env.DB.prepare("SELECT uploaded_by FROM document_objects WHERE id = ?").bind(docA).first<any>(),
      env.DB.prepare("SELECT uploaded_by FROM document_objects WHERE id = ?").bind(docB).first<any>(),
    ]);
    diagnostics.delete_preconditions = {
      company_a_role: memberA?.role ?? null,
      company_b_role: memberB?.role ?? null,
      company_a_uploader_matches: metadataA?.uploaded_by === userA,
      company_b_uploader_matches: metadataB?.uploaded_by === userB,
    };
    const deleteA = await handlePrivateDocumentRequest(privateRequest(orgA, cookieA, "DELETE", docA), env.DB, orgA, docA, sessionLookup);
    const deleteB = await handlePrivateDocumentRequest(privateRequest(orgB, cookieB, "DELETE", docB), env.DB, orgB, docB, sessionLookup);
    const remaining = await env.DB.prepare("SELECT COUNT(*) AS total FROM document_objects WHERE id IN (?, ?)").bind(docA, docB).first<any>();
    checks.owners_can_delete_their_own_documents = deleteA.status === 204 && deleteB.status === 204;
    diagnostics.deletes = { company_a_status: deleteA.status, company_b_status: deleteB.status, remaining_after_delete: Number(remaining?.total ?? -1) };
  } catch (cause) {
    error = cause instanceof Error ? cause.message : "tenant_acceptance_failed";
  }

  try {
    await cleanupTestData();
    cleanup = true;
  } catch {
    cleanup = false;
  }
  const success = !error && cleanup && Object.values(checks).every(Boolean);
  return {
    success,
    accounts_tested: 2,
    organizations_tested: 2,
    checks,
    diagnostics,
    cleanup: cleanup ? "complete" : "failed",
    ...(error ? { error } : {}),
  };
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

    if (url.pathname === "/internal/run-tenant-acceptance") {
      if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
      const token = url.searchParams.get("token") ?? "";
      if (!(await isValidTestAuthToken(token))) return json({ error: "Not found" }, 404);
      const result = await runTenantAcceptanceTest(env);
      return json(result, result.success ? 200 : 500);
    }

    if (url.pathname === "/internal/verify-migrated-documents") {
      if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
      const token = url.searchParams.get("token") ?? "";
      if (!(await isValidTestAuthToken(token))) return json({ error: "Not found" }, 404);
      const expected = [
        { id: "8d1fcf64-b5ae-479a-a2e4-62b201a52e25", organizationId: "175ea1e1-beb8-4bcf-b7fa-f1bcc0d609a0", fileName: "af147faf-fb05-4832-bddf-86adadc0be99_Avis_d_appel_d_offres.docx", byteSize: 16755, sha256: "cab5a73c96acd304cb7f17b9c55b199ce6f6c204faf9bea11558ef1ae336e0e8" },
        { id: "1e0abef1-7796-4d68-8184-f9e9d53e9d0c", organizationId: "175ea1e1-beb8-4bcf-b7fa-f1bcc0d609a0", fileName: "b32bbb86-437e-4733-b167-1e3d7be31899_CCbc180808svCahierChargesAgrementEntreprise_1_.pdf", byteSize: 118392, sha256: "fad6f68994e86d47e4642534bf762078839ebbcd1445038ef701477f7a100703" },
        { id: "53e9b44a-3b26-4f1a-b85b-0240e398f8cb", organizationId: "175ea1e1-beb8-4bcf-b7fa-f1bcc0d609a0", fileName: "fdfc402c-7047-4cf1-8121-945f19a012fb_Avis_d_appel_d_offres.docx", byteSize: 16755, sha256: "cab5a73c96acd304cb7f17b9c55b199ce6f6c204faf9bea11558ef1ae336e0e8" },
      ];
      const documents = await Promise.all(expected.map(async (item) => {
        try {
          const stored = await readDocumentBytes(env.DB, item.organizationId, item.id);
          return {
            file_name: stored?.metadata.file_name ?? null,
            bytes: stored?.bytes.byteLength ?? 0,
            integrity_verified: Boolean(stored) && stored.bytes.byteLength === item.byteSize && stored.metadata.sha256 === item.sha256 && stored.metadata.file_name === item.fileName,
          };
        } catch (cause) {
          return { file_name: item.fileName, bytes: 0, integrity_verified: false, error: cause instanceof Error ? cause.message : "read_failed" };
        }
      }));
      return json({ success: documents.every((item) => item.integrity_verified), documents });
    }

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
