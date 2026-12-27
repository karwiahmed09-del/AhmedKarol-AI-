import test from "node:test";
import assert from "node:assert/strict";
import { checkAuthPasswordRequest, isPasswordCompromised } from "../src/password-security.ts";

async function sha1Hex(value) {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}

test("HIBP k-anonymity request sends only the five-character hash prefix", async () => {
  const password = "Example-Strong-Password-2026!";
  const hash = await sha1Hex(password);
  let requestedUrl = "";
  let requestedHeaders;

  const fetcher = async (url, init) => {
    requestedUrl = String(url);
    requestedHeaders = new Headers(init.headers);
    return new Response(`${hash.slice(5)}:17\n${"A".repeat(35)}:0\n`, { status: 200 });
  };

  assert.equal(await isPasswordCompromised(password, fetcher), true);
  assert.equal(requestedUrl, `https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`);
  assert.equal(requestedUrl.includes(password), false);
  assert.equal(requestedUrl.includes(hash), false);
  assert.equal(requestedHeaders.get("Add-Padding"), "true");
});

test("a password absent from the HIBP range is accepted", async () => {
  const password = "Another-Strong-Password-2026!";
  const hash = await sha1Hex(password);
  const fetcher = async () => new Response(`${"F".repeat(35)}:0\n`, { status: 200 });

  assert.equal(await isPasswordCompromised(password, fetcher), false);
});

test("fails closed when the password reputation provider is unavailable", async () => {
  await assert.rejects(
    isPasswordCompromised("Example-Strong-Password-2026!", async () => new Response("", { status: 503 })),
    /PASSWORD_REPUTATION_UNAVAILABLE/,
  );
});

test("password creation checks the new password but never changes the original request body", async () => {
  const password = "Example-Strong-Password-2026!";
  const hash = await sha1Hex(password);
  const request = new Request("https://bidlens.example/api/auth/sign-up/email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "user@example.test", password }),
  });
  const fetcher = async () => new Response(`${hash.slice(5)}:2\n`, { status: 200 });

  assert.equal(await checkAuthPasswordRequest(request, "/api/auth/sign-up/email", fetcher), true);
  const originalBody = await request.json();
  assert.equal(originalBody.password, password);
});

test("sign-in is not blocked by the leaked-password creation check", async () => {
  const request = new Request("https://bidlens.example/api/auth/sign-in/email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "user@example.test", password: "Example-Strong-Password-2026!" }),
  });
  let fetchCalled = false;
  const fetcher = async () => { fetchCalled = true; return new Response("", { status: 200 }); };

  assert.equal(await checkAuthPasswordRequest(request, "/api/auth/sign-in/email", fetcher), null);
  assert.equal(fetchCalled, false);
});
