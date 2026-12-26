import test from "node:test";
import assert from "node:assert/strict";
import { findOrganizationMembership } from "../src/tenant-authorization.ts";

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

  assert.deepEqual(
    await findOrganizationMembership(db, "org-alpha", "user-alice"),
    { role: "owner" },
  );
  assert.equal(await findOrganizationMembership(db, "org-beta", "user-alice"), null);
  assert.deepEqual(
    await findOrganizationMembership(db, "org-beta", "user-bob"),
    { role: "admin" },
  );
  assert.equal(await findOrganizationMembership(db, "org-alpha", "user-bob"), null);

  assert.deepEqual(db.calls, [
    ["org-alpha", "user-alice"],
    ["org-beta", "user-alice"],
    ["org-beta", "user-bob"],
    ["org-alpha", "user-bob"],
  ]);
});
