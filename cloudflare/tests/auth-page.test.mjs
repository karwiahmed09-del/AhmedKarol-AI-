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


test("GitHub sign-in is shown only when OAuth is explicitly configured", async () => {
  const disabled = await authPage("0x4AAAAAAHCZ_9tAMkEk-xsi").text();
  assert.doesNotMatch(disabled, /id="github-login"/);
  const enabled = await authPage("0x4AAAAAAHCZ_9tAMkEk-xsi", true).text();
  assert.match(enabled, /id="github-login"/);
  assert.ok(enabled.includes("/api/auth/sign-in/social"));
  assert.match(enabled, /provider:"github"/);
});


import { AUTH_ACCOUNT_LINKING_OPTIONS, getGitHubSocialProvider, isGitHubOAuthConfigured } from "../src/auth-options.ts";

test("GitHub OAuth is disabled when either credential is missing or blank", () => {
  assert.equal(getGitHubSocialProvider({}), undefined);
  assert.equal(getGitHubSocialProvider({ GITHUB_CLIENT_ID: "client-id" }), undefined);
  assert.equal(getGitHubSocialProvider({ GITHUB_CLIENT_SECRET: "client-secret" }), undefined);
  assert.equal(getGitHubSocialProvider({ GITHUB_CLIENT_ID: "   ", GITHUB_CLIENT_SECRET: "client-secret" }), undefined);
  assert.equal(isGitHubOAuthConfigured({ GITHUB_CLIENT_ID: "client-id", GITHUB_CLIENT_SECRET: "   " }), false);
});

test("GitHub OAuth is configured only with both non-empty credentials", () => {
  assert.deepEqual(
    getGitHubSocialProvider({ GITHUB_CLIENT_ID: "  client-id ", GITHUB_CLIENT_SECRET: " secret " }),
    { github: { clientId: "client-id", clientSecret: "secret" } },
  );
  assert.equal(isGitHubOAuthConfigured({ GITHUB_CLIENT_ID: "client-id", GITHUB_CLIENT_SECRET: "secret" }), true);
});

test("OAuth sign-in cannot implicitly link to an existing account", () => {
  assert.deepEqual(AUTH_ACCOUNT_LINKING_OPTIONS, { disableImplicitLinking: true });
});

test("login page detects a missing Turnstile render API and exposes a bounded retry", async () => {
  const body = await authPage("0x4AAAAAAHCZ_9tAMkEk-xsi").text();
  assert.ok(body.includes('typeof window.turnstile.render==="function"'));
  assert.ok(body.includes("Date.now()-startedAt>=12000"));
  assert.ok(body.includes("إعادة تحميل التحقق الأمني"));
  assert.ok(body.includes("لم يتم تحميل خدمة التحقق الأمني خلال المهلة المحددة"));
  assert.ok(body.includes('script.addEventListener("error"'));
});

test("login button is enabled only by the Turnstile token callback", async () => {
  const body = await authPage("0x4AAAAAAHCZ_9tAMkEk-xsi").text();
  assert.ok(body.includes('callback:()=>{status.textContent="تم التحقق الأمني. يمكنك تسجيل الدخول.";submit.disabled=false'));
  assert.ok(body.includes('if(!token){status.textContent="أكمل التحقق الأمني أولاً.";submit.disabled=true'));
});
