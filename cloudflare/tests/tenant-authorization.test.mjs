import test from "node:test";
import assert from "node:assert/strict";
import {
  findOrganizationMembership,
  resolveOrganizationAccess,
} from "../src/tenant-authorization.ts";

const memberships = [
  { organization_id: "org-alpha", user_id: "user-alice", role: "owner" },
  { organization_id: "org-beta", user_id: "user-bob", role: "admin" },
];

function fakeD1() {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      assert.match(sql, /om\.organization_id = \? AND om\.user_id = \?/);
      return {
        bind(...values) {
          calls.push(values);
          return {
            async first() {
              const [organizationId, userId] = values;
              const row = memberships.find(
                (item) => item.organization_id === organizationId && item.user_id === userId,
              );
              return row ? { role: row.role } : null;
            },
          };
        },
      };
    },
  };
}

test("each account can read only its own organization's membership", async () => {
  const db = fakeD1();
  assert.deepEqual(await findOrganizationMembership(db, "org-alpha", "user-alice"), { role: "owner" });
  assert.equal(await findOrganizationMembership(db, "org-beta", "user-alice"), null);
  assert.deepEqual(await findOrganizationMembership(db, "org-beta", "user-bob"), { role: "admin" });
  assert.equal(await findOrganizationMembership(db, "org-alpha", "user-bob"), null);
  assert.deepEqual(db.calls, [
    ["org-alpha", "user-alice"],
    ["org-beta", "user-alice"],
    ["org-beta", "user-bob"],
    ["org-alpha", "user-bob"],
  ]);
});

test("organization access uses the authenticated session identity, not a caller-supplied user id", async () => {
  const db = fakeD1();
  const headers = new Headers({ cookie: "session=alice" });
  let seenHeaders;
  const result = await resolveOrganizationAccess(
    db,
    headers,
    "org-beta",
    async (receivedHeaders) => {
      seenHeaders = receivedHeaders;
      return { user: { id: "user-alice" } };
    },
  );

  assert.equal(seenHeaders, headers);
  assert.equal(result.status, 404);
  assert.deepEqual(result.body, { error: "Not found" });
  assert.deepEqual(db.calls, [["org-beta", "user-alice"]]);
});

test("unauthenticated requests cannot probe organization membership", async () => {
  const db = fakeD1();
  const result = await resolveOrganizationAccess(
    db,
    new Headers(),
    "org-alpha",
    async () => null,
  );
  assert.equal(result.status, 401);
  assert.deepEqual(result.body, { error: "Authentication required" });
  assert.equal(db.calls.length, 0);
});
