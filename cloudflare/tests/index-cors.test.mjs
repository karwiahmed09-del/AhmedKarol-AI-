import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

test("private document API allows preflight only from the configured application origin", async () => {
  const request = new Request(
    "https://worker.test/api/organizations/org-alpha/documents",
    {
      method: "OPTIONS",
      headers: {
        Origin: "https://app.example.test",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type,x-file-name",
      },
    },
  );
  const response = await worker.fetch(request, { APP_URL: "https://app.example.test" } , { waitUntil() {} });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://app.example.test");
  assert.match(response.headers.get("access-control-allow-methods"), /POST/);
  assert.match(response.headers.get("access-control-allow-headers"), /Authorization/i);
  assert.equal(response.headers.get("access-control-allow-credentials"), null);
});


test("private document API rejects untrusted preflight origins", async () => {
  const request = new Request(
    "https://worker.test/api/organizations/org-alpha/documents",
    {
      method: "OPTIONS",
      headers: {
        Origin: "https://attacker.example",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type,x-file-name",
      },
    },
  );
  const response = await worker.fetch(request, { APP_URL: "https://app.example.test" }, { waitUntil() {} });
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
});


test("retired autonomous-agent inference endpoint is not exposed", async () => {
  const response = await worker.fetch(
    new Request("https://worker.test/__internal/agent-inference", { method: "POST" }),
    {},
    { waitUntil() {} },
  );
  assert.equal(response.status, 404);
});
