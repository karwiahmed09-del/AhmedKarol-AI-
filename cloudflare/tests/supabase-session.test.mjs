import test from "node:test";
import assert from "node:assert/strict";
import { resolveSupabaseBearerSession } from "../src/supabase-session.ts";

const env = {
  SUPABASE_URL: "https://project.example.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_key",
};

test("validates bearer access tokens with Supabase Auth and returns only the verified user id", async () => {
  const headers = new Headers({ Authorization: "Bearer eyJhbGciOi.test-payload.test-signature" });
  let requestedUrl;
  let requestedHeaders;
  const session = await resolveSupabaseBearerSession(headers, env, async (url, init) => {
    requestedUrl = String(url);
    requestedHeaders = new Headers(init.headers);
    return Response.json({ id: "auth-user-123", email: "ignored@example.test", role: "authenticated" });
  });
  assert.deepEqual(session, { user: { id: "auth-user-123" } });
  assert.equal(requestedUrl, "https://project.example.supabase.co/auth/v1/user");
  assert.equal(requestedHeaders.get("apikey"), env.SUPABASE_PUBLISHABLE_KEY);
  assert.equal(requestedHeaders.get("authorization"), "Bearer eyJhbGciOi.test-payload.test-signature");
});

test("does not trust malformed, expired or rejected tokens", async () => {
  let calls = 0;
  const fetcher = async () => { calls += 1; return new Response("{}", { status: 401 }); };
  assert.equal(await resolveSupabaseBearerSession(new Headers(), env, fetcher), null);
  assert.equal(await resolveSupabaseBearerSession(new Headers({ Authorization: "Bearer " }), env, fetcher), null);
  assert.equal(await resolveSupabaseBearerSession(new Headers({ Authorization: "Bearer token" }), env, fetcher), null);
  assert.equal(calls, 0);
  assert.equal(await resolveSupabaseBearerSession(new Headers({ Authorization: "Bearer eyJhbGciOi.test-payload.test-signature" }), env, fetcher), null);
  assert.equal(calls, 1);
});

test("refuses non-HTTPS project URLs and missing public configuration", async () => {
  const headers = new Headers({ Authorization: "Bearer token-123" });
  let called = false;
  const fetcher = async () => { called = true; return Response.json({ id: "user" }); };
  assert.equal(await resolveSupabaseBearerSession(headers, { ...env, SUPABASE_URL: "http://project.example" }, fetcher), null);
  assert.equal(await resolveSupabaseBearerSession(headers, { SUPABASE_URL: env.SUPABASE_URL }, fetcher), null);
  assert.equal(called, false);
});

test("rejects malformed auth responses", async () => {
  const headers = new Headers({ Authorization: "Bearer token-123" });
  assert.equal(await resolveSupabaseBearerSession(headers, env, async () => Response.json({ id: 42 })), null);
  assert.equal(await resolveSupabaseBearerSession(headers, env, async () => new Response("not-json", { status: 200 })), null);
});
