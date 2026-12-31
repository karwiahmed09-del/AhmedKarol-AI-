import test from "node:test";
import assert from "node:assert/strict";
import { authPage } from "../src/auth-page.ts";

test("login page renders the configured Turnstile site key and strict challenge CSP", async () => {
  const response = authPage("0x4AAAAAAHCZ_9tAMkEk-xsi");
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.match(body, /challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/);
  assert.match(body, /0x4AAAAAAHCZ_9tAMkEk-xsi/);
  assert.match(body, /X-Turnstile-Token/);
  assert.match(body, /new URL\(requested,window.location.origin\)/);
  assert.match(body, /callbackURL:redirectTo/);
  assert.match(response.headers.get("Content-Security-Policy"), /frame-src https:\/\/challenges\.cloudflare\.com/);
});

test("login page fails closed when the public site key is missing", async () => {
  const response = authPage("");
  assert.equal(response.status, 503);
});
