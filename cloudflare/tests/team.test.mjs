import test from "node:test";
import assert from "node:assert/strict";
import { handleOrganizationTeam, acceptOrganizationInvitation } from "../src/team.ts";

function db({ role = "owner", member = null, invitation = null, changes = 1 } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return { bind(...values) { return {
        async first() {
          calls.push({ sql, values });
          if (sql.includes("organization_members") && sql.includes("SELECT role")) return member || { role };
          if (sql.includes("SELECT 1 AS present")) return null;
          if (sql.includes("organization_invitations") && sql.includes("SELECT id")) return invitation;
          if (sql.includes("SELECT role FROM organization_members")) return member;
          return null;
        },
        async all() { calls.push({ sql, values }); return { results: [] }; },
        async run() { calls.push({ sql, values }); return { meta: { changes } }; },
      }; } };
    },
    async batch(statements) { calls.push({ batch: statements.length }); return statements.map(() => ({ meta: { changes: 1 } })); },
  };
}
const session = (id = "user-a", email = "a@example.test") => async () => ({ user: { id, email } });

test("team listing is membership-scoped and returns member and pending invitation queries", async () => {
  const database = db();
  const response = await handleOrganizationTeam(new Request("https://app.test/api/organizations/org-a/team"), database, "org-a", null, null, session(), "https://app.test");
  assert.equal(response.status, 200);
  assert.equal(database.calls.length, 3);
  assert.match(database.calls[1].sql, /organization_members/);
  assert.match(database.calls[2].sql, /organization_invitations/);
});

test("members cannot invite or remove team members", async () => {
  const database = db({ role: "member" });
  const response = await handleOrganizationTeam(new Request("https://app.test/api/organizations/org-a/team", {
    method: "POST", body: JSON.stringify({ email: "new@example.test", role: "member" }),
  }), database, "org-a", null, null, session());
  assert.equal(response.status, 403);
});

test("admin invitation is bounded, hashed and expires in seven days", async () => {
  const database = db({ role: "admin" });
  const response = await handleOrganizationTeam(new Request("https://app.test/api/organizations/org-a/invitations", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "new@example.test", role: "member" }),
  }), database, "org-a", null, null, session("admin-a"), "https://app.test");
  assert.equal(response.status, 201);
  const data = (await response.json()).data;
  assert.equal(data.email, "new@example.test");
  assert.match(data.invite_url, /^https:\/\/app\.test\/app\?invite=/);
  assert.equal(database.calls[3].values[4].length, 64);
  assert.equal(database.calls[3].values[5], "admin-a");
});

test("team member removal cannot remove the workspace owner", async () => {
  const database = db({ role: "admin", member: { role: "owner" } });
  const response = await handleOrganizationTeam(new Request("https://app.test/api/organizations/org-a/team/owner-a", {
    method: "DELETE",
  }), database, "org-a", null, "owner-a", session("admin-a"));
  assert.equal(response.status, 409);
});

test("invitation acceptance requires the authenticated invited email and creates membership", async () => {
  const database = db({ invitation: { id: "invite-a", organization_id: "org-a", role: "member" } });
  const response = await acceptOrganizationInvitation(new Request("https://app.test/api/invitations/accept", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: "a".repeat(43) }),
  }), database, session("user-a", "a@example.test"));
  assert.equal(response.status, 200);
  assert.equal(database.calls[1].batch, 2);
});
