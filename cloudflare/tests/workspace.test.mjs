import test from "node:test";
import assert from "node:assert/strict";
import { handleOrganizations, handleCompanyCapabilityProfile } from "../src/workspace.ts";

function database({ membership = null, profile = null } = {}) {
  const calls = [];
  const db = {
    calls,
    prepare(sql) {
      return {
        bind(...values) {
          return {
            sql,
            values,
            async all() { calls.push({ sql, values }); return { results: [{ id: "org-a", name: "Acme", role: "owner" }] }; },
            async first() { calls.push({ sql, values }); return sql.includes("organization_members") ? membership : profile; },
            async run() { calls.push({ sql, values }); return { success: true }; },
          };
        },
      };
    },
    async batch(statements) {
      calls.push({ batch: statements.length, statements });
      return statements.map(() => ({ success: true }));
    },
  };
  return db;
}

const session = (id = "user-a") => async () => ({ user: { id } });

test("organization list is scoped to the authenticated user", async () => {
  const db = database();
  const response = await handleOrganizations(new Request("https://app.test/api/organizations"), db, session());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data[0].id, "org-a");
  assert.match(db.calls[0].sql, /om\.user_id = \?/);
  assert.deepEqual(db.calls[0].values, ["user-a"]);
});

test("organization creation atomically creates owner membership", async () => {
  const db = database();
  const response = await handleOrganizations(new Request("https://app.test/api/organizations", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Acme Medical" }),
  }), db, session());
  assert.equal(response.status, 201);
  const data = (await response.json()).data;
  assert.equal(data.role, "owner");
  assert.equal(db.calls[0].batch, 3);
  assert.match(db.calls[0].statements[2].sql, /INSERT INTO subscriptions/);
  assert.deepEqual(db.calls[0].statements[2].values, [data.id]);
});

test("unauthenticated organization creation is rejected", async () => {
  const db = database();
  const response = await handleOrganizations(new Request("https://app.test/api/organizations", {
    method: "POST", body: JSON.stringify({ name: "Acme" }),
  }), db, async () => null);
  assert.equal(response.status, 401);
  assert.equal(db.calls.length, 0);
});

test("company profile cannot be read across tenant boundaries", async () => {
  const db = database({ membership: null });
  const response = await handleCompanyCapabilityProfile(
    new Request("https://app.test/api/organizations/org-b/company-profile"), db, "org-b", session("user-a"),
  );
  assert.equal(response.status, 404);
  assert.equal(db.calls.length, 1);
});

test("only organization owners and admins can update company capabilities", async () => {
  const db = database({ membership: { role: "member" } });
  const response = await handleCompanyCapabilityProfile(new Request("https://app.test/api/organizations/org-a/company-profile", {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ company_name: "Acme Medical" }),
  }), db, "org-a", session());
  assert.equal(response.status, 403);
  assert.equal(db.calls.length, 1);
});

test("company profile validates required name and currency", async () => {
  const db = database({ membership: { role: "owner" } });
  const response = await handleCompanyCapabilityProfile(new Request("https://app.test/api/organizations/org-a/company-profile", {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ company_name: "Acme", turnover_currency: "US" }),
  }), db, "org-a", session());
  assert.equal(response.status, 400);
  assert.equal(db.calls.length, 1);
});

test("company profile upsert is tenant-scoped and accepts valid data", async () => {
  const db = database({ membership: { role: "owner" } });
  const response = await handleCompanyCapabilityProfile(new Request("https://app.test/api/organizations/org-a/company-profile", {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ company_name: "Acme Medical", sectors: "Healthcare", turnover_currency: "TND" }),
  }), db, "org-a", session());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.turnover_currency, "TND");
  assert.match(db.calls[1].sql, /ON CONFLICT\(organization_id\) DO UPDATE/);
  assert.equal(db.calls[1].values[1], "org-a");
});
