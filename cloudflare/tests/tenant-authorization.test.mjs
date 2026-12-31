import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { listUserOrganizations, resolveOrganizationAccess } from "../src/tenant-authorization.ts";

function realSqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE organizations (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE organization_members (
      organization_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL,
      PRIMARY KEY (organization_id, user_id),
      FOREIGN KEY (organization_id) REFERENCES organizations(id)
    );
    INSERT INTO organizations (id, name) VALUES ('org-alpha', 'Alpha Company'), ('org-beta', 'Beta Company');
    INSERT INTO organization_members (organization_id, user_id, role)
      VALUES ('org-alpha', 'user-alice', 'owner'),
             ('org-beta', 'user-bob', 'admin');
  `);

  return {
    sqlite,
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              return sqlite.prepare(sql).get(...values) ?? null;
            },
            async all() {
              return { results: sqlite.prepare(sql).all(...values) };
            },
          };
        },
      };
    },
  };
}

test("real SQLite tenant membership denies cross-organization access", async () => {
  const db = realSqliteD1();
  try {
    const aliceToOwn = await resolveOrganizationAccess(
      db, new Headers({ cookie: "session=alice" }), "org-alpha",
      async () => ({ user: { id: "user-alice" } }),
    );
    const aliceToBob = await resolveOrganizationAccess(
      db, new Headers({ cookie: "session=alice" }), "org-beta",
      async () => ({ user: { id: "user-alice" } }),
    );
    const bobToOwn = await resolveOrganizationAccess(
      db, new Headers({ cookie: "session=bob" }), "org-beta",
      async () => ({ user: { id: "user-bob" } }),
    );
    const bobToAlice = await resolveOrganizationAccess(
      db, new Headers({ cookie: "session=bob" }), "org-alpha",
      async () => ({ user: { id: "user-bob" } }),
    );

    assert.deepEqual(aliceToOwn, {
      status: 200,
      body: { authorized: true, organization_id: "org-alpha", role: "owner" },
    });
    assert.deepEqual(aliceToBob, { status: 404, body: { error: "Not found" } });
    assert.deepEqual(bobToOwn, {
      status: 200,
      body: { authorized: true, organization_id: "org-beta", role: "admin" },
    });
    assert.deepEqual(bobToAlice, { status: 404, body: { error: "Not found" } });
  } finally {
    db.sqlite.close();
  }
});

test("unauthenticated requests cannot probe organization membership", async () => {
  const db = realSqliteD1();
  try {
    const result = await resolveOrganizationAccess(
      db,
      new Headers(),
      "org-alpha",
      async () => null,
    );
    assert.equal(result.status, 401);
    assert.deepEqual(result.body, { error: "Authentication required" });
  } finally {
    db.sqlite.close();
  }
});

test("a caller-supplied user id cannot override the authenticated session identity", async () => {
  const db = realSqliteD1();
  try {
    const headers = new Headers({ cookie: "session=alice" });
    let sessionHeaders;
    const result = await resolveOrganizationAccess(
      db,
      headers,
      "org-beta",
      async (receivedHeaders) => {
        sessionHeaders = receivedHeaders;
        return { user: { id: "user-alice" } };
      },
    );
    assert.equal(sessionHeaders, headers);
    assert.deepEqual(result, { status: 404, body: { error: "Not found" } });
  } finally {
    db.sqlite.close();
  }
});


test("organization list exposes only memberships belonging to the authenticated user", async () => {
  const db = realSqliteD1();
  try {
    const alice = await listUserOrganizations(db, new Headers(), async () => ({ user: { id: "user-alice" } }));
    const bob = await listUserOrganizations(db, new Headers(), async () => ({ user: { id: "user-bob" } }));
    assert.deepEqual(alice, { status: 200, body: { organizations: [{ id: "org-alpha", name: "Alpha Company", role: "owner" }] } });
    assert.deepEqual(bob, { status: 200, body: { organizations: [{ id: "org-beta", name: "Beta Company", role: "admin" }] } });
  } finally {
    db.sqlite.close();
  }
});

test("organization list rejects anonymous requests without querying memberships", async () => {
  const db = realSqliteD1();
  try {
    const result = await listUserOrganizations(db, new Headers(), async () => null);
    assert.deepEqual(result, { status: 401, body: { error: "Authentication required" } });
  } finally {
    db.sqlite.close();
  }
});
