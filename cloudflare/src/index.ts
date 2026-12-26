import { betterAuth } from "better-auth";
import { resolveOrganizationAccess } from "./tenant-authorization";
import { sendGmail } from "./gmail";

export interface Env {
  DB: D1Database;
  BETTER_AUTH_SECRET?: string;
  APP_URL?: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  GOOGLE_OAUTH_REFRESH_TOKEN?: string;
  GMAIL_FROM?: string;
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

function boundedInteger(value: string | null, fallback: number, max: number): number {
  if (value === null || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, max);
}

function createAuth(env: Env, ctx: ExecutionContext) {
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
      sendResetPassword: async ({ user, url }) => {
        ctx.waitUntil(
          sendGmail(env, {
            to: user.email,
            subject: "Réinitialisation de votre mot de passe BidLens-AI",
            text: `Pour choisir un nouveau mot de passe, ouvrez ce lien : ${url}\n\nSi vous n'avez pas demandé cette opération, ignorez ce message.`,
          }).catch(() => {
            console.error("BidLens-AI password-reset email delivery failed.");
          }),
        );
      },
    },
    emailVerification: {
      sendVerificationEmail: async ({ user, url }) => {
        ctx.waitUntil(
          sendGmail(env, {
            to: user.email,
            subject: "Vérifiez votre adresse e-mail — BidLens-AI",
            text: `Pour vérifier votre adresse e-mail, ouvrez ce lien : ${url}\n\nSi vous n'avez pas créé de compte BidLens-AI, ignorez ce message.`,
          }).catch(() => {
            console.error("BidLens-AI verification email delivery failed.");
          }),
        );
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
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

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
        const auth = createAuth(env, ctx);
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
          (headers) => auth.api.getSession({ headers }),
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
        const auth = createAuth(env, ctx);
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

    if (request.method === "GET" && url.pathname === "/health") {
      try {
        await env.DB.prepare("SELECT 1").first();
        return json({
          status: "ok",
          service: "bidlens-ai-cloudflare-dev",
          database: "connected",
          runtime: "cloudflare-workers",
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
};
