import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { handlePrivateDocumentRequest } from "../src/document-routes.ts";

const migration = `
PRAGMA foreign_keys = ON;
CREATE TABLE organizations (id TEXT PRIMARY KEY);
CREATE TABLE "user" (id TEXT PRIMARY KEY);
INSERT INTO organizations VALUES ('org-alpha'), ('org-beta');
INSERT INTO "user" VALUES ('user-alice'), ('user-bob'), ('user-charlie'), ('user-admin');
CREATE TABLE organization_members (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,
  UNIQUE (organization_id, user_id),
  FOREIGN KEY (organization_id) REFERENCES organizations(id),
  FOREIGN KEY (user_id) REFERENCES "user"(id)
);
INSERT INTO organization_members VALUES
 ('m1','org-alpha','user-alice','owner'),
 ('m2','org-alpha','user-charlie','member'),
 ('m3','org-alpha','user-admin','admin'),
 ('m4','org-beta','user-bob','admin');
`;

const documentMigration = `
CREATE TABLE document_storage_quota (
 id INTEGER PRIMARY KEY CHECK (id = 1),
 used_bytes INTEGER NOT NULL DEFAULT 0 CHECK (used_bytes >= 0 AND used_bytes <= 367001600)
);
INSERT INTO document_storage_quota VALUES (1,0);
CREATE TABLE document_objects (
 id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, uploaded_by TEXT NOT NULL,
 storage_path TEXT NOT NULL UNIQUE, file_name TEXT NOT NULL,
 mime_type TEXT NOT NULL, byte_size INTEGER NOT NULL, sha256 TEXT NOT NULL,
 chunk_count INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
 FOREIGN KEY (uploaded_by) REFERENCES "user"(id) ON DELETE CASCADE
);
CREATE INDEX document_objects_org_created_idx ON document_objects (organization_id, created_at DESC);
CREATE TABLE document_object_chunks (
 object_id TEXT NOT NULL, chunk_index INTEGER NOT NULL, chunk_bytes BLOB NOT NULL,
 PRIMARY KEY (object_id, chunk_index),
 FOREIGN KEY (object_id) REFERENCES document_objects(id) ON DELETE CASCADE
);
CREATE TRIGGER document_objects_quota_before_insert BEFORE INSERT ON document_objects
BEGIN
 SELECT CASE WHEN (SELECT used_bytes FROM document_storage_quota WHERE id=1) + NEW.byte_size > 367001600
 THEN RAISE(ABORT, 'DOCUMENT_STORAGE_QUOTA_EXCEEDED') END;
END;
CREATE TRIGGER document_objects_quota_after_insert AFTER INSERT ON document_objects
BEGIN UPDATE document_storage_quota SET used_bytes=used_bytes+NEW.byte_size WHERE id=1; END;
CREATE TRIGGER document_objects_quota_after_delete AFTER DELETE ON document_objects
BEGIN UPDATE document_storage_quota SET used_bytes=MAX(0,used_bytes-OLD.byte_size) WHERE id=1; END;
`;

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  sqlite.exec(documentMigration);
  const db = {
    prepare(sql) {
      const statement = (values = []) => ({
        sql,
        values,
        bind(...next) { return statement(next); },
        async run() {
          const result = sqlite.prepare(sql).run(...values);
          return { meta: { changes: result.changes } };
        },
        async first() { return sqlite.prepare(sql).get(...values) ?? null; },
        async all() { return { results: sqlite.prepare(sql).all(...values) }; },
      });
      return statement();
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((statement) =>
          sqlite.prepare(statement.sql).run(...statement.values),
        );
        sqlite.exec("COMMIT");
        return results.map((result) => ({ meta: { changes: result.changes } }));
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return { db, sqlite };
}

function sessionFor(request) {
  const token = request.headers.get("cookie")?.replace("session=", "");
  const users = {
    alice: "user-alice",
    bob: "user-bob",
    charlie: "user-charlie",
    admin: "user-admin",
  };
  return users[token] ? { user: { id: users[token] } } : null;
}

function call(db, token, method, org, documentId = null, body = null, headers = {}, allowedOrigin = "https://worker.test") {
  const path = `https://worker.test/api/organizations/${org}/documents${documentId ? `/${documentId}` : ""}`;
  const request = new Request(path, {
    method,
    headers: { ...(token ? { cookie: `session=${token}` } : {}), ...headers },
    body: method === "GET" || method === "DELETE" ? undefined : body,
  });
  return handlePrivateDocumentRequest(request, db, org, documentId, async (received) => {
    const cloned = new Request("https://worker.test", { headers: received });
    return sessionFor(cloned);
  }, allowedOrigin);
}

test("requires a session and hides organizations from non-members", async () => {
  const { db, sqlite } = setup();
  try {
    assert.equal((await call(db, null, "GET", "org-alpha")).status, 401);
    assert.equal((await call(db, "bob", "GET", "org-alpha")).status, 404);
  } finally { sqlite.close(); }
});

test("uploads, lists and downloads a document only for its organization", async () => {
  const { db, sqlite } = setup();
  try {
    const bytes = new Uint8Array([0, 1, 2, 3, 250, 255]);
    const upload = await call(db, "alice", "POST", "org-alpha", null, bytes, {
      "content-type": "application/pdf",
      "x-file-name": encodeURIComponent("cahier des charges.pdf"),
    });
    assert.equal(upload.status, 201);
    const payload = await upload.json();
    const id = payload.data.id;
    assert.equal(payload.data.byte_size, bytes.byteLength);
    assert.equal(payload.data.uploaded_by, "user-alice");

    const list = await call(db, "alice", "GET", "org-alpha");
    assert.equal(list.status, 200);
    const listed = await list.json();
    assert.equal(listed.data.length, 1);
    assert.equal(listed.data[0].id, id);

    const download = await call(db, "alice", "GET", "org-alpha", id);
    assert.equal(download.status, 200);
    assert.equal(download.headers.get("content-type"), "application/octet-stream");
    assert.equal(download.headers.get("cache-control"), "private, no-store");
    assert.equal(download.headers.get("x-content-type-options"), "nosniff");
    assert.match(download.headers.get("content-disposition"), /cahier%20des%20charges\.pdf/);
    assert.deepEqual(new Uint8Array(await download.arrayBuffer()), bytes);

    assert.equal((await call(db, "bob", "GET", "org-alpha", id)).status, 404);
    assert.equal((await call(db, "alice", "GET", "org-beta", id)).status, 404);
    assert.equal((await call(db, "bob", "GET", "org-beta")).status, 200);
  } finally { sqlite.close(); }
});

test("only the uploader or organization admin can delete a document", async () => {
  const { db, sqlite } = setup();
  try {
    const upload = await call(db, "alice", "POST", "org-alpha", null, new Uint8Array([1,2,3]), {
      "content-type": "text/plain",
      "x-file-name": "note.txt",
    });
    const id = (await upload.json()).data.id;
    assert.equal((await call(db, "charlie", "DELETE", "org-alpha", id)).status, 404);
    const deletion = await call(db, "admin", "DELETE", "org-alpha", id);
    assert.equal(deletion.status, 204);
    assert.equal(deletion.headers.get("cache-control"), "private, no-store");
    assert.equal(deletion.headers.get("x-content-type-options"), "nosniff");
    assert.equal(deletion.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.equal((await call(db, "alice", "GET", "org-alpha", id)).status, 404);
    assert.equal(sqlite.prepare("SELECT used_bytes FROM document_storage_quota WHERE id=1").get().used_bytes, 0);
  } finally { sqlite.close(); }
});

test("rejects unsupported uploads and declared bodies over the 25 MiB limit", async () => {
  const { db, sqlite } = setup();
  try {
    const unsupported = await call(db, "alice", "POST", "org-alpha", null, new Uint8Array([1]), {
      "content-type": "application/octet-stream",
      "x-file-name": "malware.exe",
    });
    assert.equal(unsupported.status, 415);
    const tooLarge = await call(db, "alice", "POST", "org-alpha", null, new Uint8Array([1]), {
      "content-type": "application/pdf",
      "x-file-name": "large.pdf",
      "content-length": String(25 * 1024 * 1024 + 1),
    });
    assert.equal(tooLarge.status, 413);
  } finally { sqlite.close(); }
});

test("rejects streamed uploads over 25 MiB even when Content-Length is absent", async () => {
  const { db, sqlite } = setup();
  try {
    let chunksSent = 0;
    const body = new ReadableStream({
      pull(controller) {
        if (chunksSent >= 51) {
          controller.close();
          return;
        }
        chunksSent += 1;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
    });
    const request = new Request("https://worker.test/api/organizations/org-alpha/documents", {
      method: "POST",
      headers: {
        cookie: "session=alice",
        "content-type": "application/pdf",
        "x-file-name": "oversized.pdf",
      },
      body,
      duplex: "half",
    });
    assert.equal(request.headers.has("content-length"), false);

    const response = await handlePrivateDocumentRequest(
      request,
      db,
      "org-alpha",
      null,
      async () => ({ user: { id: "user-alice" } }),
    );
    assert.equal(response.status, 413);
    assert.equal(
      sqlite.prepare("SELECT COUNT(*) AS total FROM document_objects").get().total,
      0,
    );
    assert.equal(
      sqlite.prepare("SELECT used_bytes FROM document_storage_quota WHERE id=1").get().used_bytes,
      0,
    );
  } finally { sqlite.close(); }
});


test("private document responses allow only the configured application origin", async () => {
  const { db, sqlite } = setup();
  try {
    const allowed = await call(db, "alice", "GET", "org-alpha", null, null, {
      Origin: "https://worker.test",
    }, "https://worker.test");
    assert.equal(allowed.headers.get("access-control-allow-origin"), "https://worker.test");

    const untrusted = await call(db, "alice", "GET", "org-alpha", null, null, {
      Origin: "https://attacker.example",
    }, "https://worker.test");
    assert.equal(untrusted.headers.get("access-control-allow-origin"), null);
  } finally { sqlite.close(); }
});


test("limits concurrent large uploads within one Worker isolate without lowering the 25 MiB limit", async () => {
  const { db, sqlite } = setup();
  try {
    let releaseFirstRead = () => {};
    let signalFirstRead;
    const firstReadBlocked = new Promise((resolve) => { signalFirstRead = resolve; });
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
      },
      pull(controller) {
        return new Promise((resolve) => {
          releaseFirstRead = () => {
            controller.close();
            resolve();
          };
          signalFirstRead();
        });
      },
    });
    const firstRequest = new Request(
      "https://worker.test/api/organizations/org-alpha/documents",
      {
        method: "POST",
        headers: {
          cookie: "session=alice",
          "content-type": "application/pdf",
          "x-file-name": "first.pdf",
        },
        body,
        duplex: "half",
      },
    );
    const firstUpload = handlePrivateDocumentRequest(
      firstRequest,
      db,
      "org-alpha",
      null,
      async () => ({ user: { id: "user-alice" } }),
      "https://worker.test",
    );

    await firstReadBlocked;
    const secondUpload = await call(
      db,
      "alice",
      "POST",
      "org-alpha",
      null,
      new Uint8Array([4, 5, 6]),
      { "content-type": "application/pdf", "x-file-name": "second.pdf" },
    );
    assert.equal(secondUpload.status, 429);

    releaseFirstRead();
    const firstResponse = await firstUpload;
    assert.equal(firstResponse.status, 201);
    assert.equal(
      sqlite.prepare("SELECT COUNT(*) AS total FROM document_objects").get().total,
      1,
    );
  } finally {
    sqlite.close();
  }
});

test("releases the isolate upload slot after a validation failure", async () => {
  const { db, sqlite } = setup();
  try {
    const rejected = await call(
      db,
      "alice",
      "POST",
      "org-alpha",
      null,
      new Uint8Array([1]),
      { "content-type": "application/octet-stream", "x-file-name": "unsafe.exe" },
    );
    assert.equal(rejected.status, 415);

    const accepted = await call(
      db,
      "alice",
      "POST",
      "org-alpha",
      null,
      new Uint8Array([2]),
      { "content-type": "text/plain", "x-file-name": "safe.txt" },
    );
    assert.equal(accepted.status, 201);
  } finally {
    sqlite.close();
  }
});

test("rejects opaque and lookalike origins while preserving same-origin session transport", async () => {
  const { db, sqlite } = setup();
  try {
    for (const origin of ["null", "https://worker.test.attacker.example"]) {
      const response = await call(
        db,
        "alice",
        "GET",
        "org-alpha",
        null,
        null,
        { Origin: origin },
        "https://worker.test",
      );
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("access-control-allow-origin"), null);
    }

    // APP_URL is the Worker's own origin in the dev and production configs.
    // The Better Auth session is read from the same-origin request Cookie header;
    // no cross-origin credential grant is required or emitted.
    const sameOrigin = await call(
      db,
      "alice",
      "GET",
      "org-alpha",
      null,
      null,
      { Origin: "https://worker.test" },
      "https://worker.test",
    );
    assert.equal(sameOrigin.status, 200);
    assert.equal(sameOrigin.headers.get("access-control-allow-origin"), "https://worker.test");
    assert.equal(sameOrigin.headers.get("access-control-allow-credentials"), null);
  } finally {
    sqlite.close();
  }
});
