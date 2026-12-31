import test from "node:test";
import assert from "node:assert/strict";
import { accountSecurityPage } from "../src/account-security-page.ts";
import worker from "../src/index.ts";

test("account security page requires a site key and protects its scripts with a nonce", async () => {
  const response = accountSecurityPage("0x4AAAAAAHCZ_9tAMkEk-xsi");
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.match(body, /api\/auth\/get-session/);
  assert.match(body, /api\/auth\/change-password/);
  assert.match(body, /X-Turnstile-Token/);
  assert.match(body, /revokeOtherSessions:true/);
  assert.match(response.headers.get("Content-Security-Policy"), /frame-src https:\/\/challenges\.cloudflare\.com/);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("account security page fails closed when Turnstile is not configured", async () => {
  const response = accountSecurityPage("");
  assert.equal(response.status, 503);
});

test("Worker exposes the account security page with a configured site key", async () => {
  const response = await worker.fetch(
    new Request("https://worker.test/account/security"),
    { TURNSTILE_SITEKEY: "0x4AAAAAAHCZ_9tAMkEk-xsi" },
    { waitUntil() {} },
  );
  assert.equal(response.status, 200);
  assert.match(await response.text(), /api\/auth\/change-password/);
});

test("Worker refuses to serve account security changes without Turnstile configuration", async () => {
  const response = await worker.fetch(
    new Request("https://worker.test/account/security"),
    {},
    { waitUntil() {} },
  );
  assert.equal(response.status, 503);
});
