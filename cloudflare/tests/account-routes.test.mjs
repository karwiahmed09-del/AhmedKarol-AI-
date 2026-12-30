import test from "node:test";
import assert from "node:assert/strict";
import { handleUserProfile, handlePublicPlans, handleOrganizationSubscription } from "../src/account-routes.ts";

function db({ member = true, profile = null, plans = [] } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) { return { bind(...values) { return {
      async first() { calls.push({ sql, values }); if (sql.includes("organization_members")) return member ? { allowed: 1 } : null; return profile; },
      async all() { calls.push({ sql, values }); return { results: plans }; },
      async run() { calls.push({ sql, values }); return { meta: { changes: 1 } }; },
    }; } }; },
    async batch(statements) { calls.push({ batch: statements.length }); return statements.map(() => ({ success: true })); },
  };
}
const session = (id = "user-a") => async () => ({ user: { id, email: "user@example.test" } });

test("profile reads only the authenticated user's own record", async () => {
  const database = db({ profile: { id: "user-a", name: "User", email: "user@example.test" } });
  const response = await handleUserProfile(new Request("https://app.test/api/profile"), database, session());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.id, "user-a");
  assert.deepEqual(database.calls[0].values, ["user-a"]);
});

test("profile update validates the name and updates Better Auth plus profile mirror", async () => {
  const database = db();
  const response = await handleUserProfile(new Request("https://app.test/api/profile", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Ahmed Karoui" }),
  }), database, session());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.name, "Ahmed Karoui");
  assert.equal(database.calls[0].batch, 2);
});

test("public plans are read-only and parsed from bounded catalog JSON", async () => {
  const database = db({ plans: [{ code: "free", display_name: "Free", monthly_price_usd: "0", features: "[\"search\"]" }] });
  const response = await handlePublicPlans(new Request("https://app.test/api/plans"), database);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data[0].features, ["search"]);
});

test("subscription details require organization membership", async () => {
  const database = db({ member: false });
  const response = await handleOrganizationSubscription(new Request("https://app.test/api/organizations/org-a/subscription"), database, "org-a", session());
  assert.equal(response.status, 404);
  assert.equal(database.calls.length, 1);
});
