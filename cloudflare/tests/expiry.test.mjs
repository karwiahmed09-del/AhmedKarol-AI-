import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { closeExpiredOpportunities } from "../src/expiry.ts";

function realSqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE opportunities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      source_id TEXT NOT NULL,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      deadline TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      UNIQUE (source, source_id)
    );
    INSERT INTO opportunities (source, source_id, title, url, deadline, status) VALUES
      ('TED', 'date-past', 'Past date', 'https://example.test/1', '2026-12-26', 'open'),
      ('TED', 'date-today', 'Today date', 'https://example.test/2', '2026-12-27', 'open'),
      ('TED', 'timestamp-past', 'Past UTC timestamp', 'https://example.test/3', '2026-12-27T11:59:59Z', 'open'),
      ('TED', 'offset-past', 'Past offset timestamp', 'https://example.test/4', '2026-12-27T13:00:00+02:00', 'open'),
      ('TED', 'timestamp-future', 'Future timestamp', 'https://example.test/5', '2026-12-27T13:00:00Z', 'open'),
      ('TED', 'invalid-date', 'Invalid date', 'https://example.test/6', 'not-a-date', 'open'),
      ('TED', 'review-past', 'Review required', 'https://example.test/7', '2026-12-20', 'review_required'),
      ('TED', 'already-closed', 'Already closed', 'https://example.test/8', '2026-12-20', 'closed');
  `);

  return {
    sqlite,
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async run() {
              const result = sqlite.prepare(sql).run(...values);
              return { meta: { changes: result.changes } };
            },
          };
        },
      };
    },
  };
}

test("closes only expired open deadlines and preserves date-only end-of-day semantics", async () => {
  const db = realSqliteD1();
  try {
    const closed = await closeExpiredOpportunities(db, new Date("2026-12-27T12:00:00Z"));
    assert.equal(closed, 3);

    const rows = db.sqlite.prepare(
      "SELECT source_id, status FROM opportunities ORDER BY source_id",
    ).all();
    const statuses = Object.fromEntries(rows.map((row) => [row.source_id, row.status]));

    assert.equal(statuses["date-past"], "closed");
    assert.equal(statuses["date-today"], "open");
    assert.equal(statuses["timestamp-past"], "closed");
    assert.equal(statuses["offset-past"], "closed");
    assert.equal(statuses["timestamp-future"], "open");
    assert.equal(statuses["invalid-date"], "open");
    assert.equal(statuses["review-past"], "review_required");
    assert.equal(statuses["already-closed"], "closed");
  } finally {
    db.sqlite.close();
  }
});

test("source-scoped expiry does not close unrefreshed procurement feeds", async () => {
  const db = realSqliteD1();
  try {
    db.sqlite.prepare(
      "INSERT INTO opportunities (source,source_id,title,url,deadline,status) " +
      "VALUES ('BOAMP','stale-boamp','Stale BOAMP notice','https://example.test/boamp','2026-12-20','open')",
    ).run();

    const closed = await closeExpiredOpportunities(
      db,
      new Date("2026-12-27T12:00:00Z"),
      "TED",
    );
    assert.equal(closed, 3);
    const boamp = db.sqlite.prepare(
      "SELECT status FROM opportunities WHERE source='BOAMP' AND source_id='stale-boamp'",
    ).get();
    assert.equal(boamp.status, "open");
  } finally {
    db.sqlite.close();
  }
});

test("expiry processing is idempotent", async () => {
  const db = realSqliteD1();
  try {
    const now = new Date("2026-12-27T12:00:00Z");
    assert.equal(await closeExpiredOpportunities(db, now), 3);
    assert.equal(await closeExpiredOpportunities(db, now), 0);
  } finally {
    db.sqlite.close();
  }
});


test("CanadaBuys legacy timestamps use UTC-0500 while explicit offsets remain unchanged", async () => {
  const db = realSqliteD1();
  try {
    db.sqlite.prepare(
      "INSERT INTO opportunities (source,source_id,title,url,deadline,status) VALUES " +
      "('CanadaBuys','ca-naive','Legacy timezone-less','https://example.test/ca1','2026-12-27T16:00:00','open')," +
      "('CanadaBuys','ca-offset','Explicit UTC-0500','https://example.test/ca2','2026-12-27T16:00:00-05:00','open')," +
      "('CanadaBuys','ca-z','Explicit UTC','https://example.test/ca3','2026-12-27T16:00:00Z','open')",
    ).run();

    await closeExpiredOpportunities(db, new Date("2026-12-27T20:30:00Z"));
    const rows = db.sqlite.prepare(
      "SELECT source_id, status FROM opportunities WHERE source='CanadaBuys'",
    ).all();
    const statuses = Object.fromEntries(rows.map((row) => [row.source_id, row.status]));
    assert.equal(statuses["ca-naive"], "open");
    assert.equal(statuses["ca-offset"], "open");
    assert.equal(statuses["ca-z"], "closed");
  } finally {
    db.sqlite.close();
  }
});
