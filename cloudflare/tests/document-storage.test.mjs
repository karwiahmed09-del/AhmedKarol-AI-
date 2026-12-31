import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  DOCUMENT_CHUNK_BYTES,
  DOCUMENT_STORAGE_QUOTA_BYTES,
  deleteDocument,
  getDocumentStorageUsage,
  readDocumentBytes,
  storeDocument,
} from "../src/document-storage.ts";

const migration = readFileSync(
  new URL("../migrations/0003_private_document_storage.sql", import.meta.url),
  "utf8",
);

function realSqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec(`
    CREATE TABLE organizations (id TEXT PRIMARY KEY);
    CREATE TABLE "user" (id TEXT PRIMARY KEY);
    INSERT INTO organizations (id) VALUES ('org-alpha'), ('org-beta');
    INSERT INTO "user" (id) VALUES ('user-alice'), ('user-bob');
  `);
  sqlite.exec(migration);

  const db = {
    prepare(sql) {
      const statement = (values = []) => ({
        sql,
        values,
        bind(...nextValues) {
          return statement(nextValues);
        },
        async run() {
          const result = sqlite.prepare(sql).run(...values);
          return { meta: { changes: result.changes } };
        },
        async first() {
          return sqlite.prepare(sql).get(...values) ?? null;
        },
        async all() {
          return { results: sqlite.prepare(sql).all(...values) };
        },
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

test("stores and reads a multi-chunk document with checksum verification", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    const bytes = new Uint8Array(DOCUMENT_CHUNK_BYTES * 2 + 137);
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = i % 251;

    const stored = await storeDocument(db, {
      id: "doc-alpha",
      organizationId: "org-alpha",
      uploaderId: "user-alice",
      fileName: "specification.pdf",
      mimeType: "application/pdf",
      bytes,
    });

    assert.equal(stored.chunk_count, 3);
    assert.equal(stored.byte_size, bytes.byteLength);
    assert.equal(await getDocumentStorageUsage(db), bytes.byteLength);

    const read = await readDocumentBytes(db, "org-alpha", "doc-alpha");
    assert.ok(read);
    assert.deepEqual(read.bytes, bytes);
    assert.equal(read.metadata.sha256, stored.sha256);
    assert.equal(read.metadata.storage_path, "org-alpha/user-alice/doc-alpha/specification.pdf");

    assert.equal(await readDocumentBytes(db, "org-beta", "doc-alpha"), null);
  } finally {
    sqlite.close();
  }
});

test("only the uploader or an organization admin can delete a private document", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    await storeDocument(db, {
      id: "doc-owned",
      organizationId: "org-alpha",
      uploaderId: "user-alice",
      fileName: "offer.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes,
    });

    assert.equal(await deleteDocument(db, "org-alpha", "doc-owned", "user-bob", false), false);
    assert.equal(await getDocumentStorageUsage(db), bytes.byteLength);
    assert.equal(await deleteDocument(db, "org-alpha", "doc-owned", "user-bob", true), true);
    assert.equal(await getDocumentStorageUsage(db), 0);
    assert.equal(await readDocumentBytes(db, "org-alpha", "doc-owned"), null);
  } finally {
    sqlite.close();
  }
});

test("the global D1 storage quota is enforced transactionally", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    sqlite.prepare("UPDATE document_storage_quota SET used_bytes = ? WHERE id = 1")
      .run(DOCUMENT_STORAGE_QUOTA_BYTES);

    await assert.rejects(
      storeDocument(db, {
        id: "doc-over-quota",
        organizationId: "org-alpha",
        uploaderId: "user-alice",
        fileName: "small.txt",
        mimeType: "text/plain",
        bytes: new Uint8Array([1]),
      }),
      /DOCUMENT_STORAGE_QUOTA_EXCEEDED/,
    );

    assert.equal(
      sqlite.prepare("SELECT COUNT(*) AS total FROM document_objects").get().total,
      0,
    );
    assert.equal(
      sqlite.prepare("SELECT COUNT(*) AS total FROM document_object_chunks").get().total,
      0,
    );
  } finally {
    sqlite.close();
  }
});

test("rejects unsupported extensions and empty documents", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    await assert.rejects(
      storeDocument(db, {
        id: "doc-bad-type",
        organizationId: "org-alpha",
        uploaderId: "user-alice",
        fileName: "payload.exe",
        mimeType: "application/octet-stream",
        bytes: new Uint8Array([1]),
      }),
      /UNSUPPORTED_DOCUMENT_TYPE/,
    );
    await assert.rejects(
      storeDocument(db, {
        id: "doc-legacy-word",
        organizationId: "org-alpha",
        uploaderId: "user-alice",
        fileName: "legacy.doc",
        mimeType: "application/msword",
        bytes: new Uint8Array([1]),
      }),
      /UNSUPPORTED_DOCUMENT_TYPE/,
    );
    await assert.rejects(
      storeDocument(db, {
        id: "doc-empty",
        organizationId: "org-alpha",
        uploaderId: "user-alice",
        fileName: "empty.txt",
        mimeType: "text/plain",
        bytes: new Uint8Array(),
      }),
      /EMPTY_DOCUMENT/,
    );
  } finally {
    sqlite.close();
  }
});


test("rejects a document whose stored chunk bytes were modified after upload", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    await storeDocument(db, {
      id: "doc-tampered",
      organizationId: "org-alpha",
      uploaderId: "user-alice",
      fileName: "integrity.pdf",
      mimeType: "application/pdf",
      bytes: new Uint8Array([10, 20, 30, 40, 50]),
    });
    sqlite.prepare(
      "UPDATE document_object_chunks SET chunk_bytes = ? WHERE object_id = ? AND chunk_index = 0",
    ).run(new Uint8Array([10, 20, 30, 41, 50]), "doc-tampered");

    await assert.rejects(
      readDocumentBytes(db, "org-alpha", "doc-tampered"),
      /DOCUMENT_CHECKSUM_MISMATCH/,
    );
  } finally {
    sqlite.close();
  }
});

test("rejects missing chunks rather than returning truncated document bytes", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    await storeDocument(db, {
      id: "doc-missing-chunk",
      organizationId: "org-alpha",
      uploaderId: "user-alice",
      fileName: "multi-part.pdf",
      mimeType: "application/pdf",
      bytes: new Uint8Array(DOCUMENT_CHUNK_BYTES + 12).fill(7),
    });
    sqlite.prepare(
      "DELETE FROM document_object_chunks WHERE object_id = ? AND chunk_index = 1",
    ).run("doc-missing-chunk");

    await assert.rejects(
      readDocumentBytes(db, "org-alpha", "doc-missing-chunk"),
      /DOCUMENT_CHUNK_MISSING/,
    );
  } finally {
    sqlite.close();
  }
});

test("reads Cloudflare D1 BLOB values returned as numeric arrays by first()", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    const bytes = new Uint8Array([0, 1, 2, 17, 128, 254, 255]);
    await storeDocument(db, {
      id: "doc-array-blob",
      organizationId: "org-alpha",
      uploaderId: "user-alice",
      fileName: "array-blob.txt",
      mimeType: "text/plain",
      bytes,
    });

    const arrayBlobDb = {
      prepare(sql) {
        const statement = db.prepare(sql);
        return {
          bind(...values) {
            const bound = statement.bind(...values);
            return {
              async first() {
                const row = await bound.first();
                if (row && row.chunk_bytes instanceof Uint8Array) {
                  return { ...row, chunk_bytes: Array.from(row.chunk_bytes) };
                }
                return row;
              },
            };
          },
        };
      },
    };

    const read = await readDocumentBytes(arrayBlobDb, "org-alpha", "doc-array-blob");
    assert.ok(read);
    assert.deepEqual(read.bytes, bytes);
  } finally {
    sqlite.close();
  }
});

test("confirms a committed D1 delete when meta.changes reports zero", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    await storeDocument(db, {
      id: "doc-delete-meta",
      organizationId: "org-alpha",
      uploaderId: "user-alice",
      fileName: "delete-meta.txt",
      mimeType: "text/plain",
      bytes: new TextEncoder().encode("delete me"),
    });

    const d1WithoutChangeCount = {
      prepare(sql) {
        const statement = db.prepare(sql);
        return {
          bind(...values) {
            const bound = statement.bind(...values);
            return {
              async run() {
                await bound.run();
                return { meta: { changes: 0 } };
              },
              first: () => bound.first(),
            };
          },
        };
      },
    };

    assert.equal(await deleteDocument(d1WithoutChangeCount, "org-alpha", "doc-delete-meta", "user-alice"), true);
    assert.equal(
      await db.prepare("SELECT id FROM document_objects WHERE id = ?").bind("doc-delete-meta").first(),
      null,
    );
  } finally {
    sqlite.close();
  }
});
