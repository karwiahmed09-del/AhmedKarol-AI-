import test from "node:test";
import assert from "node:assert/strict";
import { noStoreResponse } from "../src/cache-policy.ts";

test("authentication responses are marked no-store without dropping cookies or bodies", async () => {
  const responseHeaders = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "private",
      "Set-Cookie": "bidlens.session=opaque; Path=/; HttpOnly; Secure; SameSite=Lax",
  });
  responseHeaders.append("Set-Cookie", "bidlens.csrf=opaque2; Path=/; Secure; SameSite=Lax");
  const response = new Response(JSON.stringify({ user: null }), { status: 200, headers: responseHeaders });
  const safe = noStoreResponse(response);
  assert.equal(safe.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(safe.headers.getSetCookie(), [
    "bidlens.session=opaque; Path=/; HttpOnly; Secure; SameSite=Lax",
    "bidlens.csrf=opaque2; Path=/; Secure; SameSite=Lax",
  ]);
  assert.deepEqual(await safe.json(), { user: null });
});
