import test from "node:test";
import assert from "node:assert/strict";
import { handleSavedSearches, handleNotificationPreferences } from "../src/saved-searches.ts";

function db({ membership = { role: "owner" }, changes = 1 } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return { bind(...values) {
        return {
          async first() { calls.push({ sql, values }); return sql.includes("organization_members") ? membership : { email_enabled: 1, frequency: "daily" }; },
          async all() { calls.push({ sql, values }); return { results: [{ id: "saved-1", name: "Medical", query: "ventilator" }] }; },
          async run() { calls.push({ sql, values }); return { meta: { changes } }; },
        };
      }};
    },
  };
}
const session = (id = "user-a") => async () => ({ user: { id } });

test("saved searches are listed only for a member organization", async () => {
  const database = db();
  const response = await handleSavedSearches(new Request("https://app.test/api/saved-searches?organization_id=org-a"), database, session());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data[0].id, "saved-1");
  assert.deepEqual(database.calls[0].values, ["org-a", "user-a"]);
  assert.match(database.calls[1].sql, /organization_id = \?/);
});

test("non-members cannot list or create organization searches", async () => {
  const database = db({ membership: null });
  const response = await handleSavedSearches(new Request("https://app.test/api/saved-searches?organization_id=org-a"), database, session());
  assert.equal(response.status, 404);
  assert.equal(database.calls.length, 1);
});

test("saved search creation validates and persists bounded filters", async () => {
  const database = db();
  const response = await handleSavedSearches(new Request("https://app.test/api/saved-searches?organization_id=org-a", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Medical tenders", query: "ventilator", region: "Tunisia", filters: { source: ["HAICOP"] } }),
  }), database, session());
  assert.equal(response.status, 201);
  assert.equal((await response.json()).data.name, "Medical tenders");
  assert.match(database.calls[1].sql, /INSERT INTO saved_searches/);
  assert.equal(database.calls[1].values[2], "user-a");
});

test("saved search deletion is constrained to its organization and creator unless admin", async () => {
  const database = db({ membership: { role: "member" }, changes: 0 });
  const response = await handleSavedSearches(new Request("https://app.test/api/saved-searches?organization_id=org-a&id=saved-1", {
    method: "DELETE",
  }), database, session("user-a"));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).success, false);
  assert.match(database.calls[1].sql, /created_by = \?/);
  assert.deepEqual(database.calls[1].values, ["saved-1", "org-a", "user-a", 0]);
});

test("organization admins can delete another member's saved search", async () => {
  const database = db({ membership: { role: "admin" }, changes: 1 });
  const response = await handleSavedSearches(new Request("https://app.test/api/saved-searches?organization_id=org-a&id=saved-1", {
    method: "DELETE",
  }), database, session("admin-user"));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).success, true);
  assert.deepEqual(database.calls[1].values, ["saved-1", "org-a", "admin-user", 1]);
});

test("saved search update is constrained to its creator unless organization admin", async () => {
  const database = db({ membership: { role: "member" }, changes: 0 });
  const response = await handleSavedSearches(new Request("https://app.test/api/saved-searches?organization_id=org-a&id=saved-1", {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Updated search", query: "ventilator", region: "Tunisia", filters: {} }),
  }), database, session("user-a"));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).success, false);
  assert.match(database.calls[1].sql, /created_by = \?/);
  assert.deepEqual(database.calls[1].values.slice(-4), ["saved-1", "org-a", "user-a", 0]);
});

test("notification preferences default safely for a signed-in user", async () => {
  const database = db();
  const response = await handleNotificationPreferences(new Request("https://app.test/api/notification-preferences"), database, session());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.frequency, "daily");
  assert.deepEqual(database.calls[0].values, ["user-a"]);
});

test("notification preferences accept supported frequency values", async () => {
  const database = db();
  const response = await handleNotificationPreferences(new Request("https://app.test/api/notification-preferences", {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email_enabled: false, frequency: "weekly" }),
  }), database, session());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.email_enabled, 0);
  assert.equal(database.calls[0].values[0], "user-a");
});

test("notification preferences reject arbitrary frequency strings", async () => {
  const database = db();
  const response = await handleNotificationPreferences(new Request("https://app.test/api/notification-preferences", {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email_enabled: true, frequency: "every-second" }),
  }), database, session());
  assert.equal(response.status, 400);
  assert.equal(database.calls.length, 0);
});

test("unauthenticated requests are rejected", async () => {
  const database = db();
  const response = await handleNotificationPreferences(new Request("https://app.test/api/notification-preferences"), database, async () => null);
  assert.equal(response.status, 401);
});
