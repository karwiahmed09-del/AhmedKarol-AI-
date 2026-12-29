import test from "node:test";
import assert from "node:assert/strict";
import { handleAgentInference } from "../src/index.ts";
import { verifyGitHubActionsOidcToken } from "../src/github-oidc.ts";

const issuer = "https://token.actions.githubusercontent.com";
const audience = "bidlens-ai-agent-runtime";
const repository = "karwiahmed09-del/AhmedKarol-AI-";
const workflowRef = repository + "/.github/workflows/agent-specialist-runtime.yml@refs/heads/main";
const now = Math.floor(Date.now() / 1000);

function base64url(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

const pair = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true,
  ["sign", "verify"],
);
const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
jwk.kid = "bidlens-test-key";
jwk.alg = "RS256";
jwk.use = "sig";

async function token(overrides = {}) {
  const header = base64url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT", kid: jwk.kid })));
  const claims = {
    iss: issuer,
    aud: audience,
    sub: "repo:karwiahmed09-del@233340632/AhmedKarol-AI-@1507195777:ref:refs/heads/main",
    repository,
    repository_owner: "karwiahmed09-del",
    ref: "refs/heads/main",
    workflow_ref: workflowRef,
    event_name: "issues",
    iat: now,
    nbf: now - 5,
    exp: now + 300,
    ...overrides,
  };
  const payload = base64url(new TextEncoder().encode(JSON.stringify(claims)));
  const input = header + "." + payload;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(input));
  return input + "." + base64url(signature);
}

const jwksFetcher = async () => new Response(JSON.stringify({ keys: [jwk] }), {
  status: 200,
  headers: { "Content-Type": "application/json" },
});

test("accepts only a correctly signed token from the BidLens main-branch agent workflow", async () => {
  assert.equal(await verifyGitHubActionsOidcToken(await token(), jwksFetcher, now * 1000), true);
});

test("rejects wrong audience, repository, workflow, event, and expired tokens", async () => {
  for (const claims of [
    { aud: "another-service" },
    { repository: "attacker/other-repo" },
    { workflow_ref: "attacker/other-repo/.github/workflows/evil.yml@refs/heads/main" },
    { event_name: "pull_request" },
    { exp: now - 1 },
  ]) {
    assert.equal(await verifyGitHubActionsOidcToken(await token(claims), jwksFetcher, now * 1000), false);
  }
});

test("rejects a token with a modified signature", async () => {
  const parts = (await token()).split(".");
  parts[2] = base64url(new Uint8Array(256));
  assert.equal(await verifyGitHubActionsOidcToken(parts.join("."), jwksFetcher, now * 1000), false);
});

test("agent inference rejects anonymous requests before calling Workers AI", async () => {
  let called = false;
  const response = await handleAgentInference(
    new Request("https://dev.example/__internal/agent-inference", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "system", content: "s" }, { role: "user", content: "u" }] }),
    }),
    { AI: { async run() { called = true; return { response: "unexpected" }; } } },
    jwksFetcher,
  );
  assert.equal(response.status, 401);
  assert.equal(called, false);
});

test("trusted agent inference returns the bounded Workers AI response", async () => {
  let model = "";
  const response = await handleAgentInference(
    new Request("https://dev.example/__internal/agent-inference", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + await token(),
      },
      body: JSON.stringify({ messages: [
        { role: "system", content: "Return a JSON proposal." },
        { role: "user", content: "Fix one bounded issue." },
      ] }),
    }),
    { AI: { async run(receivedModel) { model = receivedModel; return { response: "{\"risk\":\"low\"}" }; } } },
    jwksFetcher,
  );
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.success, true);
  assert.equal(payload.result.response, "{\"risk\":\"low\"}");
  assert.equal(model, "@cf/meta/llama-3.3-70b-instruct-fp8-fast");
});
