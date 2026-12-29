import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  normalizeTedDeadline,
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

function supabasePayload(items, count = items.length, offset = 0) {
  return { status: "ok", count, limit: 100, offset, opportunities: items };
}

function notice(id, overrides = {}) {
  return {
    source: "TED",
    source_id: id,
    title: "TED test notice " + id,
    buyer: "Public buyer",
    category: "33000000",
    region: "ROU",
    published_at: "2026-12-20+01:00",
    deadline: "2027-01-08+02:00",
    estimated_value: "1000 EUR",
    url: "https://ted.europa.eu/en/notice/" + id,
    summary: "Current TED source record",
    status: "open",
    ...overrides,
  };
}

const baseUrl = "https://kqnlpbqmlxwcjvaqujic.supabase.co";
const publishableKey = "sb_publishable_test_key";

test("date-only TED deadlines with offsets are normalized to inclusive calendar dates", () => {
  assert.equal(normalizeTedDeadline("2027-01-08+02:00"), "2027-01-08");
  assert.equal(normalizeTedDeadline("2027-01-14Z"), "2027-01-14");
  assert.ok(tedDeadlineTimestamp("2027-01-08+02:00") > Date.parse("2026-12-27T12:00:00Z"));
});

test("TED mirror refreshes stale deadlines from the current Supabase source record", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    sqlite.prepare(
      "INSERT INTO opportunities (source,source_id,title,url,region,deadline,status) " +
      "VALUES ('TED','828640-2026','Old title','https://ted.europa.eu/en/notice/828640-2026'," +
      "'ROU','2026-12-26','closed')"
    ).run();

    let requestedUrl;
    let requestedHeaders;
    const fetcher = async (url, init) => {
      requestedUrl = new URL(url);
      requestedHeaders = init.headers;
      return Response.json(supabasePayload([
        notice("828640-2026", { deadline: "2027-01-08+02:00", title: "Current TED title" }),
      ]));
    };

    const result = await syncTedOpportunities(
      db,
      baseUrl,
      publishableKey,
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
    assert.equal(requestedUrl.searchParams.get("action"), "search");
    assert.equal(requestedUrl.searchParams.get("source"), "TED");
    assert.equal(requestedUrl.searchParams.get("limit"), "100");
    assert.equal(requestedUrl.searchParams.get("offset"), "0");
    assert.equal(requestedHeaders.apikey, publishableKey);
    assert.equal(row.deadline, "2027-01-08");
    assert.equal(row.status, "open");
    assert.equal(row.title, "Current TED title");
  } finally {
    sqlite.close();
  }
});

test("TED pagination resumes from the saved offset and then advances to region partitions", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    sqlite.prepare(
      "INSERT INTO opportunities (source,source_id,title,url,region,deadline,status) " +
      "VALUES ('TED','existing','Existing','https://ted.europa.eu/en/notice/existing','ROU','2027-01-08','open')"
    ).run();

    const requests = [];
    const fetcher = async (url) => {
      const parsed = new URL(url);
      requests.push({
        offset: parsed.searchParams.get("offset"),
        region: parsed.searchParams.get("region"),
      });
      return Response.json(supabasePayload([notice("page-" + requests.length)], 251,
        Number(parsed.searchParams.get("offset") || 0)));
    };

    const now = new Date("2026-12-27T12:00:00Z");
    await syncTedOpportunities(db, baseUrl, publishableKey, now, fetcher, 1);
    await syncTedOpportunities(db, baseUrl, publishableKey, now, fetcher, 1);
    await syncTedOpportunities(db, baseUrl, publishableKey, now, fetcher, 1);

    assert.deepEqual(requests, [
      { offset: "0", region: null },
      { offset: "100", region: null },
      { offset: "200", region: null },
    ]);
    const cursor = sqlite.prepare(
      "SELECT window_index,page_number FROM ted_sync_state WHERE id=1",
    ).get();
    assert.equal(cursor.window_index, 2);
    assert.equal(cursor.page_number, 1);
  } finally {
    sqlite.close();
  }
});

test("TED mirror caps global pagination at the public endpoint's 10,000-row offset limit", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    const result = await syncTedOpportunities(
      db,
      baseUrl,
      publishableKey,
      new Date("2026-12-27T12:00:00Z"),
      async () => Response.json(supabasePayload([], 29_893)),
      1,
    );
    const cursor = sqlite.prepare(
      "SELECT window_total,page_number,expected_notices FROM ted_sync_state WHERE id=1",
    ).get();
    assert.equal(result.expected_notices, 10_000);
    assert.equal(cursor.window_total, 10_000);
    assert.equal(cursor.page_number, 2);
  } finally {
    sqlite.close();
  }
});

test("TED mirror completes its cycle only after the global and all known region partitions", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    sqlite.prepare(
      "INSERT INTO opportunities (source,source_id,title,url,region,deadline,status) " +
      "VALUES ('TED','existing','Existing','https://ted.europa.eu/en/notice/existing','ROU','2027-01-08','open')"
    ).run();

    let calls = 0;
    const result = await syncTedOpportunities(
      db,
      baseUrl,
      publishableKey,
      new Date("2026-12-27T12:00:00Z"),
      async () => { calls += 1; return Response.json(supabasePayload([], 0)); },
      2,
    );
    const state = sqlite.prepare(
      "SELECT windows_json,last_cycle_completed_at,last_status FROM ted_sync_state WHERE id=1",
    ).get();
    assert.equal(calls, 2);
    assert.equal(result.cycle_completed, true);
    assert.equal(state.windows_json, null);
    assert.equal(state.last_status, "success");
    assert.ok(state.last_cycle_completed_at);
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
      baseUrl,
      publishableKey,
      new Date("2026-12-27T12:00:00Z"),
      async () => { fetchCalls += 1; return Response.json(supabasePayload([])); },
      1,
    );
    assert.equal(result.status, "locked");
    assert.equal(fetchCalls, 0);
  } finally {
    sqlite.close();
  }
});
