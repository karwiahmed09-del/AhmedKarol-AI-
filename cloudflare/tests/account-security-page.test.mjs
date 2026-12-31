import test from "node:test";
import assert from "node:assert/strict";
import { accountSecurityPage } from "../src/account-security-page.ts";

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
