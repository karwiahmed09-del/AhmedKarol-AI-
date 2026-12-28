import test from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword } from "../src/password-hashing.ts";

test("Better Auth bcrypt hashing verifies newly created passwords", async () => {
  const password = "BidLens-test-password-2026!";
  const encoded = await hashPassword(password);
  assert.match(encoded, /^\$2[ab]\$10\$/);
  assert.equal(await verifyPassword({ password, hash: encoded }), true);
  assert.equal(await verifyPassword({ password: "wrong-password", hash: encoded }), false);
});

test("legacy bcrypt hash format is accepted and malformed hashes fail closed", async () => {
  const encoded = await hashPassword("legacy-fixture-password");
  assert.equal(await verifyPassword({ password: "legacy-fixture-password", hash: encoded }), true);
  assert.equal(await verifyPassword({ password: "legacy-fixture-password", hash: "not-a-bcrypt-hash" }), false);
});
