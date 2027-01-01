import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  normalizeHaicopTender,
  syncHaicopOpportunities,
} from "../src/haicop-ingestion.ts";

const migration = readFileSync(
  new URL("../migrations/0005_haicop_sync_state.sql", import.meta.url),
  "utf8",
);
const cursorMigration = readFileSync(
  new URL("../migrations/0007_haicop_sync_cursor.sql", import.meta.url),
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
  sqlite.exec(cursorMigration);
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

function tender(id, overrides = {}) {
  return {
    id,
    title_ar: "اقتناء معدات طبية",
    tenderPeriod_endDate: "2027-01-28 10:00:00",
    publication_date: "2026-12-28 11:18:32",
    organization: { name_ar: "المستشفى الجامعي" },
    plan: { reservedSME: false },
    ...overrides,
  };
}

test("HAICOP normalizes Tunisian local dates and preserves official source metadata", () => {
  const item = normalizeHaicopTender(
    tender("Tender-105378", { plan: { reservedSME: true } }),
    new Date("2026-12-28T10:00:00Z"),
  );
  assert.ok(item);
  assert.equal(item.source, "HAICOP");
  assert.equal(item.region, "TUN");
  assert.equal(item.deadline, "2027-01-28T10:00:00+01:00");
  assert.equal(item.published_at, "2026-12-28T11:18:32+01:00");
  assert.equal(item.status, "open");
  assert.equal(item.buyer, "المستشفى الجامعي");
  assert.match(item.category, /SME-reserved/);
  assert.match(item.url, /Tender-105378$/);
});

test("HAICOP rejects malformed IDs and flags missing deadlines for review", () => {
  assert.equal(normalizeHaicopTender(tender("../private")), null);
  const item = normalizeHaicopTender(tender("Tender-105379", { tenderPeriod_endDate: null }));
  assert.ok(item);
  assert.equal(item.status, "review_required");
  assert.equal(item.deadline, "");
});

test("HAICOP sync imports newest pages with bounded DataTables pagination and upserts", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    const requests = [];
    const fetcher = async (url, init) => {
      const parsed = new URL(url);
      requests.push({
        start: parsed.searchParams.get("start"),
        length: parsed.searchParams.get("length"),
        orderColumn: parsed.searchParams.get("order[0][column]"),
        orderDirection: parsed.searchParams.get("order[0][dir]"),
        method: init.method,
        requestedWith: init.headers["X-Requested-With"],
      });
      const start = Number(parsed.searchParams.get("start"));
      const items = start === 0
        ? Array.from({ length: 100 }, (_, index) => tender("Tender-" + (105378 - index)))
        : [tender("Tender-105278")];
      return Response.json({
        authorized: true,
        draw: requests.length,
        recordsTotal: 97_155,
        recordsFiltered: 101,
        data: items,
      });
    };

    const result = await syncHaicopOpportunities(
      db,
      new Date("2026-12-28T10:00:00Z"),
      fetcher,
      2,
    );

    assert.deepEqual(requests.map((item) => item.start), ["0", "100"]);
    assert.equal(requests[0].length, "100");
    assert.equal(requests[0].orderColumn, "4");
    assert.equal(requests[0].orderDirection, "desc");
    assert.equal(requests[0].method, "GET");
    assert.equal(requests[0].requestedWith, "XMLHttpRequest");
    assert.equal(result.status, "success");
    assert.equal(result.pages_processed, 2);
    assert.equal(result.notices_processed, 101);
    assert.equal(result.total_available, 101);
    assert.equal(result.latest_window_complete, true);

    const count = sqlite.prepare("SELECT COUNT(*) AS total FROM opportunities WHERE source='HAICOP'").get();
    const first = sqlite.prepare(
      "SELECT source_id,region,deadline,status,buyer FROM opportunities WHERE source='HAICOP' AND source_id='Tender-105378'",
    ).get();
    assert.equal(count.total, 101);
    assert.equal(first.region, "TUN");
    assert.equal(first.deadline, "2027-01-28T10:00:00+01:00");
    assert.equal(first.status, "open");
    assert.equal(first.buyer, "المستشفى الجامعي");

    const state = sqlite.prepare(
      "SELECT last_status,pages_processed,notices_processed,total_available,lock_until,next_offset," +
      "cycle_pages_processed,cycle_notices_processed,last_cycle_completed_at FROM haicop_sync_state WHERE id=1",
    ).get();
    assert.equal(state.last_status, "success");
    assert.equal(state.pages_processed, 2);
    assert.equal(state.notices_processed, 101);
    assert.equal(state.total_available, 101);
    assert.equal(state.lock_until, null);
    assert.equal(state.next_offset, 0);
    assert.equal(state.cycle_pages_processed, 0);
    assert.equal(state.cycle_notices_processed, 0);
    assert.ok(state.last_cycle_completed_at);
  } finally {
    sqlite.close();
  }
});

test("HAICOP sync resumes from its saved offset and only completes after the full catalogue", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    const firstRunStarts = [];
    const makeFetcher = (starts) => async (url) => {
      const parsed = new URL(url);
      const start = Number(parsed.searchParams.get("start"));
      starts.push(start);
      const count = start === 200 ? 50 : 100;
      const items = Array.from({ length: count }, (_, index) =>
        tender("Tender-" + (200000 - start - index)),
      );
      return Response.json({
        authorized: true,
        recordsTotal: 250,
        recordsFiltered: 250,
        data: items,
      });
    };

    const first = await syncHaicopOpportunities(
      db,
      new Date("2026-12-28T10:00:00Z"),
      makeFetcher(firstRunStarts),
      2,
    );
    assert.deepEqual(firstRunStarts, [0, 100]);
    assert.equal(first.pages_processed, 2);
    assert.equal(first.notices_processed, 200);
    assert.equal(first.next_offset, 200);
    assert.equal(first.latest_window_complete, false);

    const progress = sqlite.prepare(
      "SELECT next_offset,cycle_pages_processed,cycle_notices_processed,last_cycle_completed_at " +
      "FROM haicop_sync_state WHERE id=1",
    ).get();
    assert.equal(progress.next_offset, 200);
    assert.equal(progress.cycle_pages_processed, 2);
    assert.equal(progress.cycle_notices_processed, 200);
    assert.equal(progress.last_cycle_completed_at, null);

    const secondRunStarts = [];
    const second = await syncHaicopOpportunities(
      db,
      new Date("2026-12-29T10:00:00Z"),
      makeFetcher(secondRunStarts),
      2,
    );
    assert.deepEqual(secondRunStarts, [200]);
    assert.equal(second.pages_processed, 1);
    assert.equal(second.notices_processed, 50);
    assert.equal(second.next_offset, 0);
    assert.equal(second.latest_window_complete, true);

    const completed = sqlite.prepare(
      "SELECT next_offset,cycle_pages_processed,cycle_notices_processed,last_cycle_completed_at " +
      "FROM haicop_sync_state WHERE id=1",
    ).get();
    assert.equal(completed.next_offset, 0);
    assert.equal(completed.cycle_pages_processed, 0);
    assert.equal(completed.cycle_notices_processed, 0);
    assert.ok(completed.last_cycle_completed_at);

    const count = sqlite.prepare("SELECT COUNT(*) AS total FROM opportunities WHERE source='HAICOP'").get();
    assert.equal(count.total, 250);
  } finally {
    sqlite.close();
  }
});

test("HAICOP sync does not overwrite an existing notice when the public source request fails", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    sqlite.prepare(
      "INSERT INTO opportunities (source,source_id,title,url,region,deadline,status) " +
      "VALUES ('HAICOP','Tender-105378','Existing title','https://example.invalid','TUN','2027-01-28','open')",
    ).run();
    await assert.rejects(
      syncHaicopOpportunities(db, new Date("2026-12-28T10:00:00Z"), async () => new Response("upstream unavailable", { status: 503 }), 1),
      /HAICOP public listing request failed/,
    );
    const row = sqlite.prepare(
      "SELECT title,status FROM opportunities WHERE source='HAICOP' AND source_id='Tender-105378'",
    ).get();
    assert.equal(row.title, "Existing title");
    assert.equal(row.status, "open");
  } finally {
    sqlite.close();
  }
});


test("HAICOP listing retries a transient Cloudflare 522 and then imports the page", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    let calls = 0;
    const fetcher = async () => {
      calls++;
      if (calls === 1) return new Response("origin unavailable", { status: 522 });
      return Response.json({
        authorized: true,
        recordsTotal: 1,
        recordsFiltered: 1,
        data: [tender("Tender-522-retry")],
      });
    };
    const result = await syncHaicopOpportunities(
      db,
      new Date("2027-01-01T10:00:00Z"),
      fetcher,
      1,
    );
    assert.equal(calls, 2);
    assert.equal(result.status, "success");
    assert.equal(result.notices_processed, 1);
    assert.equal(
      sqlite.prepare("SELECT COUNT(*) AS total FROM opportunities WHERE source='HAICOP'").get().total,
      1,
    );
  } finally {
    sqlite.close();
  }
});

test("HAICOP listing does not retry a permanent HTTP 404 response", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    let calls = 0;
    await assert.rejects(
      syncHaicopOpportunities(
        db,
        new Date("2027-01-01T10:00:00Z"),
        async () => {
          calls++;
          return new Response("not found", { status: 404 });
        },
        1,
      ),
      /HAICOP listing HTTP 404/,
    );
    assert.equal(calls, 1);
  } finally {
    sqlite.close();
  }
});

test("HAICOP checkpoints each successful page and resumes after a later page failure", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    const failedRunStarts = [];
    const firstRunFetcher = async (url) => {
      const start = Number(new URL(url).searchParams.get("start"));
      failedRunStarts.push(start);
      if (start === 200) return new Response("upstream unavailable", { status: 404 });
      const items = Array.from({ length: 100 }, (_, index) =>
        tender("Tender-" + (300000 - start - index)),
      );
      return Response.json({
        authorized: true,
        recordsTotal: 300,
        recordsFiltered: 300,
        data: items,
      });
    };

    await assert.rejects(
      syncHaicopOpportunities(
        db,
        new Date("2027-01-01T10:00:00Z"),
        firstRunFetcher,
        3,
      ),
      /HAICOP listing HTTP 404/,
    );
    assert.deepEqual(failedRunStarts, [0, 100, 200]);

    const checkpoint = sqlite.prepare(
      "SELECT next_offset,cycle_pages_processed,cycle_notices_processed,last_status,last_error " +
      "FROM haicop_sync_state WHERE id=1",
    ).get();
    assert.equal(checkpoint.next_offset, 200);
    assert.equal(checkpoint.cycle_pages_processed, 2);
    assert.equal(checkpoint.cycle_notices_processed, 200);
    assert.equal(checkpoint.last_status, "error");
    assert.match(checkpoint.last_error, /404/);
    assert.equal(
      sqlite.prepare("SELECT COUNT(*) AS total FROM opportunities WHERE source='HAICOP'").get().total,
      200,
    );

    const resumedStarts = [];
    const resumeFetcher = async (url) => {
      const start = Number(new URL(url).searchParams.get("start"));
      resumedStarts.push(start);
      const count = start === 200 ? 100 : 50;
      const items = Array.from({ length: count }, (_, index) =>
        tender("Tender-" + (300000 - start - index)),
      );
      return Response.json({
        authorized: true,
        recordsTotal: 250,
        recordsFiltered: 250,
        data: items,
      });
    };
    const resumed = await syncHaicopOpportunities(
      db,
      new Date("2027-01-02T10:00:00Z"),
      resumeFetcher,
      2,
    );
    assert.deepEqual(resumedStarts, [200, 300]);
    assert.equal(resumed.status, "success");
    assert.equal(resumed.pages_processed, 2);
    assert.equal(resumed.notices_processed, 150);
    assert.equal(resumed.next_offset, 0);
    assert.equal(resumed.latest_window_complete, true);
    assert.equal(
      sqlite.prepare("SELECT COUNT(*) AS total FROM opportunities WHERE source='HAICOP'").get().total,
      250,
    );
  } finally {
    sqlite.close();
  }
});

test("HAICOP checkpoints each successful page and resumes after a later page failure", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    const failedRunStarts = [];
    const firstRunFetcher = async (url) => {
      const start = Number(new URL(url).searchParams.get("start"));
      failedRunStarts.push(start);
      if (start === 200) return new Response("upstream unavailable", { status: 404 });
      const items = Array.from({ length: 100 }, (_, index) =>
        tender("Tender-" + (300000 - start - index)),
      );
      return Response.json({
        authorized: true,
        recordsTotal: 300,
        recordsFiltered: 300,
        data: items,
      });
    };

    await assert.rejects(
      syncHaicopOpportunities(
        db,
        new Date("2027-01-01T10:00:00Z"),
        firstRunFetcher,
        3,
      ),
      /HAICOP listing HTTP 404/,
    );
    assert.deepEqual(failedRunStarts, [0, 100, 200]);

    const checkpoint = sqlite.prepare(
      "SELECT next_offset,cycle_pages_processed,cycle_notices_processed,last_status,last_error " +
      "FROM haicop_sync_state WHERE id=1",
    ).get();
    assert.equal(checkpoint.next_offset, 200);
    assert.equal(checkpoint.cycle_pages_processed, 2);
    assert.equal(checkpoint.cycle_notices_processed, 200);
    assert.equal(checkpoint.last_status, "error");
    assert.match(checkpoint.last_error, /404/);
    assert.equal(
      sqlite.prepare("SELECT COUNT(*) AS total FROM opportunities WHERE source='HAICOP'").get().total,
      200,
    );

    const resumedStarts = [];
    const resumeFetcher = async (url) => {
      const start = Number(new URL(url).searchParams.get("start"));
      resumedStarts.push(start);
      const count = start === 200 ? 100 : 50;
      const items = Array.from({ length: count }, (_, index) =>
        tender("Tender-" + (300000 - start - index)),
      );
      return Response.json({
        authorized: true,
        recordsTotal: 250,
        recordsFiltered: 250,
        data: items,
      });
    };
    const resumed = await syncHaicopOpportunities(
      db,
      new Date("2027-01-02T10:00:00Z"),
      resumeFetcher,
      2,
    );
    assert.deepEqual(resumedStarts, [200, 300]);
    assert.equal(resumed.status, "success");
    assert.equal(resumed.pages_processed, 2);
    assert.equal(resumed.notices_processed, 150);
    assert.equal(resumed.next_offset, 0);
    assert.equal(resumed.latest_window_complete, true);
    assert.equal(
      sqlite.prepare("SELECT COUNT(*) AS total FROM opportunities WHERE source='HAICOP'").get().total,
      250,
    );
  } finally {
    sqlite.close();
  }
});
