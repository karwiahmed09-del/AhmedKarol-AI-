import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

async function sha1Hex(value) {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function fakeRateLimitDb() {
  const statements = [];
  return {
    statements,
    prepare(sql) {
      statements.push(sql);
      return {
        bind() { return this; },
        async first() { return null; },
        async run() { return { meta: { changes: 1 } }; },
      };
    },
  };
}

function migrationRequest(password) {
  return new Request("https://bidlens-ai-cloudflare-dev.bidlens-ai.workers.dev/api/auth/migrate-legacy-password", {
    method: "POST",
    headers: {
      Origin: "https://app.example.test",
      "Content-Type": "application/json",
      "CF-Connecting-IP": "192.0.2.10",
    },
    body: JSON.stringify({
      email: "owner@example.test",
      password,
      captchaToken: "test-turnstile-token-1234567890",
    }),
  });
}

const env = (DB) => ({
  DB,
  APP_URL: "https://app.example.test",
  SUPABASE_URL: "https://kqnlpbqmlxwcjvaqujic.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
  TURNSTILE_SECRET: "test-turnstile-secret",
});

test("legacy password migration rejects breached passwords before Supabase authentication", async () => {
  const password = "Example-Strong-Password-2026!";
  const hash = await sha1Hex(password);
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    const target = String(url);
    calls.push(target);
    if (target.includes("/turnstile/v0/siteverify")) {
      return Response.json({ success: true, action: "account_migration", hostname: "bidlens-ai-cloudflare-dev.bidlens-ai.workers.dev" });
    }
    return new Response(`${hash.slice(5)}:12\\n`, { status: 200 });
  };
  const DB = fakeRateLimitDb();
  try {
    const response = await worker.fetch(migrationRequest(password), env(DB));
    const payload = await response.json();
    assert.equal(response.status, 400);
    assert.match(payload.error, /data breaches/i);
    assert.equal(calls.length, 2);
    assert.match(calls[0], /turnstile\/v0\/siteverify$/);
    assert.match(calls[1], /^https:\/\/api\.pwnedpasswords\.com\/range\/[0-9A-F]{5}$/);
    assert.equal(calls[1].includes(password), false);
    assert.equal(DB.statements.some((sql) => sql.includes('FROM "user"')), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("legacy password migration fails closed when HIBP cannot be reached", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => String(url).includes("/turnstile/v0/siteverify")
    ? Response.json({ success: true, action: "account_migration", hostname: "bidlens-ai-cloudflare-dev.bidlens-ai.workers.dev" })
    : new Response("", { status: 503 });
  const DB = fakeRateLimitDb();
  try {
    const response = await worker.fetch(migrationRequest("Example-Strong-Password-2026!"), env(DB));
    const payload = await response.json();
    assert.equal(response.status, 503);
    assert.match(payload.error, /verification is temporarily unavailable/i);
    assert.equal(DB.statements.some((sql) => sql.includes('FROM "user"')), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
