import test from "node:test";
import assert from "node:assert/strict";
import {
  credentialConfigurationStatus,
  withServiceCredential,
} from "../src/credential-guardian.ts";

test("SAM.gov credential is passed only to its scoped internal operation", async () => {
  let received;
  const result = await withServiceCredential(
    { SAM_GOV_API_KEY: "sam-secret-value" },
    "sam-gov",
    async (credential) => {
      received = credential;
      return { statusCode: 200 };
    },
  );
  assert.equal(received, "sam-secret-value");
  assert.deepEqual(result, { status: "success", service: "sam-gov", value: { statusCode: 200 } });
  assert.equal(JSON.stringify(result).includes("sam-secret-value"), false);
});

test("UNGM requires both OAuth client bindings", async () => {
  let received;
  const missing = await withServiceCredential(
    { UNGM_CLIENT_ID: "client-id" },
    "ungm",
    async (credential) => { received = credential; return true; },
  );
  assert.deepEqual(missing, { status: "unconfigured", service: "ungm" });
  assert.equal(received, undefined);

  const ready = await withServiceCredential(
    { UNGM_CLIENT_ID: "client-id", UNGM_CLIENT_SECRET: "client-secret" },
    "ungm",
    async (credential) => { received = credential; return "token-requested"; },
  );
  assert.deepEqual(received, { clientId: "client-id", clientSecret: "client-secret" });
  assert.equal(ready.status, "success");
  assert.equal(JSON.stringify(ready).includes("client-secret"), false);
});

test("configuration health exposes status only, never secret values", () => {
  const status = credentialConfigurationStatus({
    SAM_GOV_API_KEY: "sam-secret-value",
    UNGM_CLIENT_ID: "client-id",
    UNGM_CLIENT_SECRET: "client-secret",
  });
  assert.deepEqual(status, { samGov: "configured", ungm: "configured" });
  assert.equal(JSON.stringify(status).includes("secret"), false);
});

test("missing credentials fail closed without invoking the operation", async () => {
  let invoked = false;
  const result = await withServiceCredential({}, "sam-gov", async () => {
    invoked = true;
    return "should not run";
  });
  assert.deepEqual(result, { status: "unconfigured", service: "sam-gov" });
  assert.equal(invoked, false);
});
