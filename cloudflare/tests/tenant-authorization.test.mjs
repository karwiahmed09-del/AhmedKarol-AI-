import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { resolveOrganizationAccess } from "../src/tenant-authorization.ts";

function realSqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE organizations (id TEXT PRIMARY KEY);
    CREATE TABLE organization_members (
      organization_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL,
      PRIMARY KEY (organization_id, user_id),
      FOREIGN KEY (organization_id) REFERENCES organizations(id)
    );
    INSERT INTO organizations (id) VALUES ('org-alpha'), ('org-beta');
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
