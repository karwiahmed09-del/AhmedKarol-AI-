import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  normalizeTedDeadline,
  normalizeTedNotice,
  syncTedOpportunities,
  tedDeadlineTimestamp,
} from "../src/ted-ingestion.ts";

const migration = readFileSync(
  new URL("../migrations/0004_ted_sync_state.sql", import.meta.url),
  "utf8",
);

function realSqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(
    "CREATE TABLE opportunities (" +
    "id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, source_id TEXT NOT NULL, " +
    "title TEXT NOT NULL, buyer TEXT, category TEXT, region TEXT, published_at TEXT, " +
    "deadline TEXT, estimated_value TEXT, url TEXT NOT NULL, summary TEXT, " +
    "status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, " +
    "UNIQUE (source, source_id))"
  );
  sqlite.exec(migration);

  const db = {
    prepare(sql) {
      const statement = (values = []) => ({
        sql,
        values,
        bind(...nextValues) { return statement(nextValues); },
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

function tedPayload(id, deadline, totalNoticeCount = 1) {
  return {
    totalNoticeCount,
    notices: [{
      "publication-number": id,
      "publication-date": "2026-12-20",
      "notice-title": "TED test notice " + id,
      "buyer-name": "Public buyer",
      "buyer-country": "FR",
      "classification-cpv": "33000000",
      "deadline-receipt-tender-date-lot": deadline,
      "notice-type": "Contract notice",
    }],
  };
}

test("date-only TED deadlines with offsets are normalized to inclusive calendar dates", () => {
  assert.equal(normalizeTedDeadline("2027-01-08+02:00"), "2027-01-08");
  assert.equal(normalizeTedDeadline("2027-01-14Z"), "2027-01-14");
  assert.ok(tedDeadlineTimestamp("2027-01-08+02:00") > Date.parse("2026-12-27T12:00:00Z"));
});

test("normalizes the earliest future lot deadline and marks the notice open", () => {
  const now = new Date("2026-12-27T12:00:00Z");
  const notice = normalizeTedNotice({
    "publication-number": "828640-2026",
    "deadline-receipt-tender-date-lot": ["2027-01-15+01:00", "2027-01-08+02:00"],
  }, now);
  assert.ok(notice);
  assert.equal(notice.deadline, "2027-01-08");
  assert.equal(notice.status, "open");
});

test("TED sync refreshes stale deadlines before the expiry job can close them", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    sqlite.prepare(
      "INSERT INTO opportunities (source,source_id,title,url,deadline,status) " +
      "VALUES ('TED','828640-2026','Old title','https://ted.europa.eu/en/notice/828640-2026'," +
      "'2026-12-26T14:00:00+02:00','closed')"
    ).run();

    let requestBody;
    const fetcher = async (_url, init) => {
      requestBody = JSON.parse(init.body);
      return Response.json(tedPayload(
        "828640-2026",
        ["2027-01-15+01:00", "2027-01-08+02:00"],
      ));
    };

    const result = await syncTedOpportunities(
      db,
      new Date("2026-12-27T12:00:00Z"),
      fetcher,
      1,
    );
    const row = sqlite.prepare(
      "SELECT deadline,status,title FROM opportunities WHERE source='TED' AND source_id='828640-2026'",
    ).get();

    assert.equal(result.status, "success");
    assert.equal(result.pages_processed, 1);
    assert.equal(result.cycle_completed, false);
    assert.match(requestBody.query, /form-type=competition/);
    assert.equal(requestBody.limit, 250);
    assert.equal(row.deadline, "2027-01-08");
    assert.equal(row.status, "open");
    assert.equal(row.title, "TED test notice 828640-2026");
  } finally {
    sqlite.close();
  }
});

test("TED pagination resumes from the saved page instead of repeating page one", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    const pages = [];
    const fetcher = async (_url, init) => {
      const request = JSON.parse(init.body);
      pages.push(request.page);
      return Response.json({
        totalNoticeCount: 251,
        notices: [{
          "publication-number": "page-" + request.page,
          "publication-date": "2026-12-20",
          "notice-title": "Page " + request.page,
          "deadline": "2027-01-08",
        }],
      });
    };

    const now = new Date("2026-12-27T12:00:00Z");
    await syncTedOpportunities(db, now, fetcher, 1);
    await syncTedOpportunities(db, now, fetcher, 1);

    assert.deepEqual(pages, [1, 2]);
    const cursor = sqlite.prepare(
      "SELECT window_index,page_number FROM ted_sync_state WHERE id=1",
    ).get();
    assert.equal(cursor.window_index, 2);
    assert.equal(cursor.page_number, 1);
  } finally {
    sqlite.close();
  }
});

test("TED sync lease prevents overlapping scheduled executions", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    sqlite.prepare("UPDATE ted_sync_state SET lock_until='2099-01-01T00:00:00.000Z' WHERE id=1").run();
    let fetchCalls = 0;
    const result = await syncTedOpportunities(
      db,
      new Date("2026-12-27T12:00:00Z"),
      async () => { fetchCalls += 1; return Response.json(tedPayload("unused", "2027-01-08")); },
      1,
    );
    assert.equal(result.status, "locked");
    assert.equal(fetchCalls, 0);
  } finally {
    sqlite.close();
  }
});
