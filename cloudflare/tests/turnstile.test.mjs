import test from "node:test";
import assert from "node:assert/strict";
import { requiresTurnstileVerification, verifyTurnstileToken } from "../src/turnstile.ts";

function request(token = "test-token", hostname = "bidlens-ai-cloudflare-dev.bidlens-ai.workers.dev") {
  const headers = { "CF-Connecting-IP": "203.0.113.10" };
  if (token !== null) headers["X-Turnstile-Token"] = token;
  return new Request(`https://${hostname}/api/auth/sign-in/email`, { method: "POST", headers });
}

test("Turnstile fails closed when the secret is not configured", async () => {
  const result = await verifyTurnstileToken(request(), undefined, async () => {
    throw new Error("fetch must not be called");
  });
  assert.deepEqual(result, { success: false, reason: "secret_unavailable" });
});

test("Turnstile rejects a missing token without contacting Siteverify", async () => {
  const result = await verifyTurnstileToken(request(null), "test-secret-value-1234567890", async () => {
    throw new Error("fetch must not be called");
  });
  assert.deepEqual(result, { success: false, reason: "token_missing_or_invalid" });
});

test("Turnstile sends token and client IP to Siteverify and accepts matching hostname", async () => {
  let captured;
  const result = await verifyTurnstileToken(
    request(),
    "test-secret-value-1234567890",
    async (url, init) => {
      captured = { url: String(url), body: String(init.body), contentType: init.headers["Content-Type"] };
      return Response.json({ success: true, hostname: "bidlens-ai-cloudflare-dev.bidlens-ai.workers.dev" });
    },
  );
  assert.deepEqual(result, { success: true });
  assert.equal(captured.url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
  assert.equal(captured.contentType, "application/x-www-form-urlencoded");
  assert.match(captured.body, /response=test-token/);
  assert.match(captured.body, /remoteip=203.0.113.10/);
});

test("Turnstile rejects provider failures and hostname mismatches", async () => {
  const rejected = await verifyTurnstileToken(request(), "test-secret-value-1234567890", async () =>
    Response.json({ success: false, "error-codes": ["invalid-input-response"] }),
  );
  assert.deepEqual(rejected, { success: false, reason: "token_rejected" });

  const mismatch = await verifyTurnstileToken(request(), "test-secret-value-1234567890", async () =>
    Response.json({ success: true, hostname: "example.com" }),
  );
  assert.deepEqual(mismatch, { success: false, reason: "hostname_mismatch" });
});

test("Turnstile fails closed when Siteverify is unavailable", async () => {
  const result = await verifyTurnstileToken(request(), "test-secret-value-1234567890", async () => {
    throw new Error("network unavailable");
  });
  assert.deepEqual(result, { success: false, reason: "provider_unavailable" });
});

test("Turnstile protects credential and recovery mutations but not session lifecycle", () => {
  const protectedPaths = [
    "/api/auth/sign-in/email",
    "/api/auth/sign-up/email",
    "/api/auth/forget-password",
    "/api/auth/reset-password",
    "/api/auth/send-verification-email",
    "/api/auth/change-password",
  ];
  for (const path of protectedPaths) {
    assert.equal(requiresTurnstileVerification(new Request(`https://bidlens.example${path}`, { method: "POST" })), true);
  }
  for (const path of [
    "/api/auth/sign-out",
    "/api/auth/revoke-session",
    "/api/auth/revoke-sessions",
    "/api/auth/get-session",
    "/api/auth/sign-in/email",
  ]) {
    const method = path.endsWith("sign-in/email") ? "GET" : "POST";
    assert.equal(requiresTurnstileVerification(new Request(`https://bidlens.example${path}`, { method })), false);
  }
});
