const MAX_EMAIL_BODY_BYTES = 16_384;

type RoutePolicy = {
  name: string;
  windowMs: number;
  ipMax: number;
  emailMax?: number;
};

type RateLimitRow = {
  attempts: number;
  blocked_until: number;
};

export type AuthRateLimitResult = {
  limited: boolean;
  retryAfterSeconds: number;
};

const ROUTE_POLICIES: Array<{ suffix: string; policy: RoutePolicy }> = [
  { suffix: "/sign-in/email", policy: { name: "sign-in", windowMs: 15 * 60 * 1000, ipMax: 20, emailMax: 8 } },
  { suffix: "/sign-up/email", policy: { name: "sign-up", windowMs: 60 * 60 * 1000, ipMax: 5, emailMax: 3 } },
  { suffix: "/forget-password", policy: { name: "forget-password", windowMs: 60 * 60 * 1000, ipMax: 5, emailMax: 3 } },
  { suffix: "/send-verification-email", policy: { name: "send-verification-email", windowMs: 60 * 60 * 1000, ipMax: 5, emailMax: 3 } },
  { suffix: "/reset-password", policy: { name: "reset-password", windowMs: 15 * 60 * 1000, ipMax: 10 } },
  { suffix: "/change-password", policy: { name: "change-password", windowMs: 15 * 60 * 1000, ipMax: 10 } },
];

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

async function opaqueRateLimitKey(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return hex(new Uint8Array(signature));
}

function routePolicy(pathname: string): RoutePolicy | null {
  return ROUTE_POLICIES.find(({ suffix }) => pathname.endsWith(suffix))?.policy ?? null;
}

async function requestEmail(request: Request): Promise<string | null> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) return null;

  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength);
    if (!Number.isSafeInteger(parsedLength) || parsedLength < 0 || parsedLength > MAX_EMAIL_BODY_BYTES) {
      return null;
    }
  }

  const reader = request.clone().body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_EMAIL_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const body = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    return email.length > 0 && email.length <= 320 && !/\s/.test(email) ? email : null;
  } catch {
    return null;
  }
}

async function consumeBucket(
  db: D1Database,
  secret: string,
  bucket: string,
  value: string,
  now: number,
  windowMs: number,
  maxAttempts: number,
): Promise<number> {
  const key = await opaqueRateLimitKey(secret, `bidlens-auth-v1:${bucket}:${value}`);
  const cutoff = now - windowMs;
  const blockedUntil = now + windowMs;
  const row = await db.prepare(
    `INSERT INTO auth_rate_limits (key, attempts, window_started_at, blocked_until)
     VALUES (?, 1, ?, 0)
     ON CONFLICT(key) DO UPDATE SET
       attempts = CASE
         WHEN auth_rate_limits.blocked_until > ?6 THEN auth_rate_limits.attempts
         WHEN auth_rate_limits.window_started_at <= ?3 THEN 1
         ELSE auth_rate_limits.attempts + 1
       END,
       window_started_at = CASE
         WHEN auth_rate_limits.blocked_until > ?6 THEN auth_rate_limits.window_started_at
         WHEN auth_rate_limits.window_started_at <= ?4 THEN ?5
         ELSE auth_rate_limits.window_started_at
       END,
       blocked_until = CASE
         WHEN auth_rate_limits.blocked_until > ?6 THEN auth_rate_limits.blocked_until
         WHEN (CASE WHEN auth_rate_limits.window_started_at <= ?7 THEN 1 ELSE auth_rate_limits.attempts + 1 END) > ?8 THEN ?9
         ELSE 0
       END
     RETURNING attempts, blocked_until`,
  ).bind(key, now, cutoff, cutoff, now, now, cutoff, maxAttempts, blockedUntil)
    .first<RateLimitRow>();

  if (!row || !Number.isFinite(Number(row.blocked_until))) {
    throw new Error("AUTH_RATE_LIMIT_STORAGE_UNAVAILABLE");
  }
  const activeBlock = Number(row.blocked_until);
  return activeBlock > now ? Math.max(1, Math.ceil((activeBlock - now) / 1000)) : 0;
}

/**
 * Apply endpoint-specific IP and (where applicable) email ceilings only to
 * credential/recovery routes. Session lifecycle calls do not write D1 rows.
 * Only HMAC digests are persisted; the caller must fail closed on storage errors.
 */
export async function checkAuthRateLimit(
  request: Request,
  db: D1Database,
  secret: string,
  now = Date.now(),
): Promise<AuthRateLimitResult> {
  const pathname = new URL(request.url).pathname;
  if (
    request.method !== "POST" ||
    (pathname !== "/api/auth" && !pathname.startsWith("/api/auth/"))
  ) {
    return { limited: false, retryAfterSeconds: 0 };
  }
  if (!secret || secret.length < 32) throw new Error("AUTH_RATE_LIMIT_SECRET_UNAVAILABLE");

  const policy = routePolicy(pathname);
  if (!policy) return { limited: false, retryAfterSeconds: 0 };

  const ip = request.headers.get("CF-Connecting-IP")?.trim() || "unknown";
  const retry = await consumeBucket(
    db,
    secret,
    `${policy.name}-ip`,
    ip,
    now,
    policy.windowMs,
    policy.ipMax,
  );
  if (retry > 0) return { limited: true, retryAfterSeconds: retry };

  if (policy?.emailMax) {
    const email = await requestEmail(request);
    if (email) {
      const retry = await consumeBucket(
        db,
        secret,
        `${policy.name}-email`,
        email,
        now,
        policy.windowMs,
        policy.emailMax,
      );
      if (retry > 0) return { limited: true, retryAfterSeconds: retry };
    }
  }

  return { limited: false, retryAfterSeconds: 0 };
}

export async function pruneAuthRateLimits(db: D1Database, now = Date.now()): Promise<void> {
  await db.prepare(
    "DELETE FROM auth_rate_limits WHERE window_started_at < ? AND blocked_until < ?",
  ).bind(now - 48 * 60 * 60 * 1000, now).run();
}


/**
 * Protect the compute-intensive, authenticated tender parser. The IP and user
 * identifiers are HMACed before storage; raw identifiers never enter D1.
 * A short per-IP ceiling limits anonymous/session-churn abuse while the
 * per-user ceiling prevents one account exhausting the shared AI allowance.
 */
export async function checkTenderAnalysisRateLimit(
  request: Request,
  db: D1Database,
  secret: string,
  userId: string,
  now = Date.now(),
): Promise<AuthRateLimitResult> {
  if (!secret || secret.length < 32 || !userId) {
    throw new Error("TENDER_ANALYSIS_RATE_LIMIT_CONFIGURATION_UNAVAILABLE");
  }
  const ip = request.headers.get("CF-Connecting-IP")?.trim() || "unknown";
  const windowMs = 15 * 60 * 1000;
  const ipRetry = await consumeBucket(
    db, secret, "tender-analysis-ip", ip, now, windowMs, 12,
  );
  if (ipRetry > 0) return { limited: true, retryAfterSeconds: ipRetry };
  const userRetry = await consumeBucket(
    db, secret, "tender-analysis-user", userId, now, windowMs, 20,
  );
  return userRetry > 0
    ? { limited: true, retryAfterSeconds: userRetry }
    : { limited: false, retryAfterSeconds: 0 };
}
