import test from "node:test";
import assert from "node:assert/strict";
import { handleAlertEvents } from "../src/alerts.ts";

function db({ member = true, changes = 1 } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return { bind(...values) {
        return {
          async first() { calls.push({ sql, values }); return member ? { allowed: 1 } : null; },
          async all() { calls.push({ sql, values }); return { results: [{ id: "alert-a", title: "New tender" }] }; },
          async run() { calls.push({ sql, values }); return { meta: { changes } }; },
        };
      }};
    },
  };
}
const session = (id = "user-a") => async () => ({ user: { id } });

test("alert inbox lists only current user's alerts in a member organization", async () => {
  const database = db();
  const response = await handleAlertEvents(new Request("https://app.test/api/alert-events?organization_id=org-a&unread=true&limit=10"), database, session());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data[0].id, "alert-a");
  assert.deepEqual(database.calls[0].values, ["org-a", "user-a"]);
  assert.match(database.calls[1].sql, /user_id = \?/);
  assert.match(database.calls[1].sql, /read_at IS NULL/);
});

test("non-members cannot read organization alerts", async () => {
  const database = db({ member: false });
  const response = await handleAlertEvents(new Request("https://app.test/api/alert-events?organization_id=org-b"), database, session());
  assert.equal(response.status, 404);
  assert.equal(database.calls.length, 1);
});

test("single alert read update is scoped by alert, organization and user", async () => {
  const database = db();
  const response = await handleAlertEvents(new Request("https://app.test/api/alert-events?organization_id=org-a", {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: "alert-a" }),
  }), database, session());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).success, true);
  assert.deepEqual(database.calls[1].values.slice(1), ["alert-a", "org-a", "user-a"]);
});

test("mark all read affects only the current user's organization alerts", async () => {
  const database = db();
  const response = await handleAlertEvents(new Request("https://app.test/api/alert-events?organization_id=org-a", {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mark_all_read: true }),
  }), database, session());
  assert.equal(response.status, 200);
  assert.match(database.calls[1].sql, /organization_id = \? AND user_id = \?/);
  assert.deepEqual(database.calls[1].values.slice(1), ["org-a", "user-a"]);
});

test("unauthenticated users cannot access alerts", async () => {
  const database = db();
  const response = await handleAlertEvents(new Request("https://app.test/api/alert-events?organization_id=org-a"), database, async () => null);
  assert.equal(response.status, 401);
  assert.equal(database.calls.length, 0);
});
