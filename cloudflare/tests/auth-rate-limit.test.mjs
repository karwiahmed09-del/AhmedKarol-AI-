import test from "node:test";
import assert from "node:assert/strict";
import { checkAuthRateLimit, checkTenderAnalysisRateLimit, pruneAuthRateLimits } from "../src/auth-rate-limit.ts";

const SECRET = "a-test-only-better-auth-secret-with-32-plus-characters";

function fakeD1({ fail = false } = {}) {
  const rows = new Map();
  const statements = [];
  return {
    rows,
    statements,
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              if (fail) throw new Error("D1 unavailable");
              statements.push({ sql, values });
              const [key, now, cutoff, , , , , maxAttempts, blockUntil] = values;
              let row = rows.get(key);
              if (!row) {
                row = { attempts: 1, window_started_at: now, blocked_until: 0 };
              } else if (row.blocked_until > now) {
                // Do not extend an active lockout when requests keep arriving.
              } else if (row.window_started_at <= cutoff) {
                row = { attempts: 1, window_started_at: now, blocked_until: 0 };
              } else {
                row.attempts += 1;
              }
              if (row.blocked_until <= now && row.attempts > maxAttempts) {
                row.blocked_until = blockUntil;
              }
              rows.set(key, row);
              return { attempts: row.attempts, blocked_until: row.blocked_until };
            },
            async run() {
              if (fail) throw new Error("D1 unavailable");
              statements.push({ sql, values });
              return { success: true };
            },
          };
        },
      };
    },
  };
}

function authRequest(path, { ip = "203.0.113.7", email, method = "POST" } = {}) {
  const headers = { "CF-Connecting-IP": ip };
  const body = email ? JSON.stringify({ email }) : undefined;
  if (body) headers["Content-Type"] = "application/json";
  return new Request(`https://bidlens.example/api/auth/${path}`, { method, headers, body });
}

test("non-POST requests do not consume authentication rate-limit buckets", async () => {
  const db = fakeD1();
  const result = await checkAuthRateLimit(authRequest("sign-in/email", { method: "GET" }), db, SECRET);
  assert.deepEqual(result, { limited: false, retryAfterSeconds: 0 });
  assert.equal(db.rows.size, 0);
});

test("email sign-in is throttled after eight attempts for the same email", async () => {
  const db = fakeD1();
  const request = authRequest("sign-in/email", { email: "Person@example.test" });
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const result = await checkAuthRateLimit(request, db, SECRET, 1_000_000);
    assert.equal(result.limited, false);
  }
  const blocked = await checkAuthRateLimit(request, db, SECRET, 1_000_000);
  assert.equal(blocked.limited, true);
  assert.equal(blocked.retryAfterSeconds, 900);
});

test("IP ceiling blocks repeated sign-in requests even when no email is supplied", async () => {
  const db = fakeD1();
  const request = authRequest("sign-in/email", { email: undefined });
  for (let attempt = 0; attempt < 20; attempt += 1) {
    assert.equal((await checkAuthRateLimit(request, db, SECRET, 2_000_000)).limited, false);
  }
  const blocked = await checkAuthRateLimit(request, db, SECRET, 2_000_000);
  assert.equal(blocked.limited, true);
  assert.equal(blocked.retryAfterSeconds, 900);
});

test("rate-limit storage contains only HMAC digests, not raw IP or email", async () => {
  const db = fakeD1();
  await checkAuthRateLimit(
    authRequest("sign-up/email", { ip: "198.51.100.24", email: "private.person@example.test" }),
    db,
    SECRET,
    3_000_000,
  );
  const keys = [...db.rows.keys()];
  assert.equal(keys.length, 2);
  assert.ok(keys.every((key) => /^[a-f0-9]{64}$/.test(key)));
  assert.ok(!keys.some((key) => key.includes("198.51.100.24")));
  assert.ok(!keys.some((key) => key.includes("private.person@example.test")));
});

test("expired windows reset the attempt count", async () => {
  const db = fakeD1();
  const request = authRequest("sign-in/email", { ip: "192.0.2.10" });
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await checkAuthRateLimit(request, db, SECRET, 4_000_000);
  }
  const afterWindow = await checkAuthRateLimit(request, db, SECRET, 4_901_000);
  assert.equal(afterWindow.limited, false);
});

test("rate limiting fails closed when D1 is unavailable", async () => {
  await assert.rejects(
    checkAuthRateLimit(authRequest("sign-in/email"), fakeD1({ fail: true }), SECRET),
    /D1 unavailable/,
  );
});

test("expired rate-limit rows can be pruned by the daily scheduled task", async () => {
  const db = fakeD1();
  await pruneAuthRateLimits(db, 5_000_000);
  assert.match(db.statements[0].sql, /DELETE FROM auth_rate_limits/);
});

test("session lifecycle endpoints do not write authentication rate-limit rows", async () => {
  const db = fakeD1();
  const result = await checkAuthRateLimit(authRequest("sign-out"), db, SECRET, 6_000_000);
  assert.deepEqual(result, { limited: false, retryAfterSeconds: 0 });
  assert.equal(db.rows.size, 0);
  assert.equal(db.statements.length, 0);
});


test("tender analysis applies separate per-IP and per-user ceilings using opaque D1 keys", async () => {
  const db = fakeD1();
  const request = new Request("https://bidlens.example/api/tools/tender-analysis", {
    method: "POST", headers: { "CF-Connecting-IP": "203.0.113.77" },
  });
  for (let attempt = 0; attempt < 12; attempt += 1) {
    assert.equal((await checkTenderAnalysisRateLimit(request, db, SECRET, "user-1", 7_000_000)).limited, false);
  }
  const ipBlocked = await checkTenderAnalysisRateLimit(request, db, SECRET, "user-1", 7_000_000);
  assert.equal(ipBlocked.limited, true);
  assert.equal(ipBlocked.retryAfterSeconds, 900);
  assert.ok([...db.rows.keys()].every((key) => /^[a-f0-9]{64}$/.test(key)));
  assert.ok(![...db.rows.keys()].some((key) => key.includes("203.0.113.77") || key.includes("user-1")));
});

test("tender analysis throttling fails closed if D1 cannot persist its counters", async () => {
  const request = new Request("https://bidlens.example/api/tools/tender-analysis", { method: "POST" });
  await assert.rejects(
    checkTenderAnalysisRateLimit(request, fakeD1({ fail: true }), SECRET, "user-2"),
    /D1 unavailable/,
  );
});
