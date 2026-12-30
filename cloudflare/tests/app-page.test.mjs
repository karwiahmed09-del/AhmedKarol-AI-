import test from "node:test";
import assert from "node:assert/strict";
import { appPage } from "../src/app-page.ts";

test("Cloudflare workspace page is same-origin, no-store, nonce protected, and contains native flows", async () => {
  const response = appPage();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /text\/html/);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const html = await response.text();
  const csp = response.headers.get("content-security-policy") || "";
  const nonce = csp.match(/script-src 'nonce-([^']+)'/)?.[1];
  assert.ok(nonce);
  assert.ok(html.includes('<script nonce="' + nonce + '">'));
  assert.ok(html.includes("/api/auth/sign-in/email"));
  assert.ok(html.includes("/api/organizations"));
  assert.ok(html.includes("/api/saved-searches"));
  assert.ok(html.includes("/api/alert-events"));
  assert.ok(html.includes("/api/notification-preferences"));
  assert.ok(html.includes("/api/profile"));
  assert.ok(html.includes("/api/plans"));
  assert.ok(html.includes("/subscription"));
  assert.ok(html.includes("/api/invitations/accept"));
  assert.ok(html.includes("/invitations"));
  assert.ok(html.includes("/api/organizations/"));
  assert.ok(html.includes("/__bidlens-ai/chat"));
  assert.ok(html.includes("/api/bid-analysis/analyze"));
  assert.ok(html.includes("/api/tender-assessments"));
  assert.ok(html.includes("application/octet-stream"));
  assert.ok(html.includes("ar"));
  assert.ok(html.includes("fr"));
  assert.ok(html.includes("en"));
  assert.ok(!html.includes("supabase"));
  const externalResourceUrls = [...html.matchAll(/\\b(?:src|href)\\s*=\\s*["']([^"']+)["']/gi)]
    .map((match) => match[1])
    .filter((value) => {
      try {
        return new URL(value, "https://bidlens.test").origin !== "https://bidlens.test";
      } catch {
        return true;
      }
    });
  assert.deepEqual(externalResourceUrls, []);
  assert.equal(response.headers.get("x-frame-options"), "DENY");
});
