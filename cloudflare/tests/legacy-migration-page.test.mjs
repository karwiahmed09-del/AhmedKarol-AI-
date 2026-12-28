import test from "node:test";
import assert from "node:assert/strict";
import { legacyMigrationPage } from "../src/legacy-migration-page.ts";

test("legacy account migration page is same-origin, no-store, and nonce protected", async () => {
  const response = legacyMigrationPage();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /text\/html/);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const csp = response.headers.get("content-security-policy") || "";
  const html = await response.text();
  const nonce = csp.match(/script-src 'nonce-([^']+)'/)?.[1];
  assert.ok(nonce);
  assert.ok(html.includes(`<script nonce="${nonce}">`));
  assert.ok(html.includes("/api/auth/migrate-legacy-password"));
  assert.ok(html.includes("challenges.cloudflare.com/turnstile/v0/api.js"));
  assert.ok(html.includes("0x4AAAAAAHCZ_9tAMkEk-xsi"));
  assert.ok(html.includes("gotrue_meta_security") === false);
  assert.ok(html.includes("captchaToken"));
  assert.ok(html.includes("function onCaptchaSuccess(token){captchaToken=token;button.disabled=false;"));
  assert.ok(!html.includes('function onCaptchaSuccess(token){captchaToken=token;captchaToken="";'));
  assert.ok(html.includes('autocomplete="current-password"'));
  const scriptSrc = csp.split(";").map((directive) => directive.trim()).find((directive) => directive.startsWith("script-src "));
  assert.ok(scriptSrc?.split(/\\s+/).includes("https://challenges.cloudflare.com"));
  assert.ok(!html.includes("unsafe-inline"));
  assert.equal(response.headers.get("x-frame-options"), "DENY");
});
