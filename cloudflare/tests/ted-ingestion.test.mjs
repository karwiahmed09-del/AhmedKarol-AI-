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

function tedPayload(notices, totalNoticeCount = notices.length, iterationNextToken = null) {
  return { notices, totalNoticeCount, iterationNextToken, timedOut: false };
}

function notice(id, overrides = {}) {
  return {
    "publication-number": id,
    "notice-title": { eng: "TED test notice " + id },
    "buyer-name": { eng: "Public buyer" },
    "classification-cpv": ["33000000", "33000000"],
    "buyer-country": ["ROU"],
    "place-of-performance-country-proc": ["ROU"],
    "publication-date": "2026-12-20+01:00",
    "deadline-receipt-tender-date-lot": ["2027-01-08+02:00"],
    "estimated-value-proc": "1000.00",
    "estimated-value-cur-proc": "EUR",
    "description-proc": { eng: "Current TED source record" },
    ...overrides,
  };
}

test("date-only TED deadlines with offsets are normalized to inclusive calendar dates", () => {
  assert.equal(normalizeTedDeadline("2027-01-08+02:00"), "2027-01-08");
  assert.equal(normalizeTedDeadline("2027-01-14Z"), "2027-01-14");
  assert.ok(tedDeadlineTimestamp("2027-01-08+02:00") > Date.parse("2026-12-27T12:00:00Z"));
});

test("TED far-future sentinel dates are not presented as open submission deadlines", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    const fetcher = async () => Response.json(tedPayload([
      notice("open-house", { "deadline-receipt-tender-date-lot": ["2099-12-31"] }),
      notice("far-future-2100", { "deadline-receipt-tender-date-lot": ["2100-01-01"] }),
    ]));
    await syncTedOpportunities(db, new Date("2026-12-27T12:00:00Z"), fetcher, 1);
    const rows = sqlite.prepare(
      "SELECT source_id,status,deadline FROM opportunities WHERE source='TED' ORDER BY source_id"
    ).all().map((row) => ({ ...row }));
    assert.deepEqual(rows, [
      { source_id: "far-future-2100", status: "review_required", deadline: "" },
      { source_id: "open-house", status: "review_required", deadline: "" },
    ]);
  } finally {
    sqlite.close();
  }
});

test("TED uses request-to-participate deadline only when no real tender deadline exists", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    const fetcher = async () => Response.json(tedPayload([
      notice("restricted-procedure", {
        "deadline-receipt-tender-date-lot": ["2099-12-31"],
        "deadline-receipt-request-date-lot": ["2027-01-10"],
      }),
      notice("tender-deadline-takes-precedence", {
        "deadline-receipt-tender-date-lot": ["2026-12-20", "2027-01-08"],
        "deadline-receipt-request-date-lot": ["2027-01-10"],
      }),
    ]));
    await syncTedOpportunities(db, new Date("2026-12-27T12:00:00Z"), fetcher, 1);
    const rows = sqlite.prepare(
      "SELECT source_id,status,deadline FROM opportunities WHERE source='TED' ORDER BY source_id"
    ).all().map((row) => ({ ...row }));
    assert.deepEqual(rows, [
      { source_id: "restricted-procedure", status: "open", deadline: "2027-01-10" },
      { source_id: "tender-deadline-takes-precedence", status: "open", deadline: "2027-01-08" },
    ]);
  } finally {
    sqlite.close();
  }
});

test("TED sync calls the public Search API and refreshes stale source records", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    sqlite.prepare(
      "INSERT INTO opportunities (source,source_id,title,url,region,deadline,status) " +
      "VALUES ('TED','828640-2026','Old title','https://ted.europa.eu/en/notice/828640-2026'," +
      "'ROU','2026-12-26','closed')"
    ).run();

    let requestedUrl = "";
    let requestedInit;
    const fetcher = async (url, init) => {
      requestedUrl = String(url);
      requestedInit = init;
      return Response.json(tedPayload([
        notice("828640-2026", {
          "notice-title": { eng: "Current TED title", fra: "Titre TED actuel" },
          "deadline-receipt-tender-date-lot": ["2026-12-20+01:00", "2027-01-08+02:00"],
        }),
      ], 1));
    };

    const result = await syncTedOpportunities(
      db,
      new Date("2026-12-27T12:00:00Z"),
      fetcher,
      1,
    );
    const row = sqlite.prepare(
      "SELECT deadline,status,title,buyer,category,estimated_value FROM opportunities " +
      "WHERE source='TED' AND source_id='828640-2026'"
    ).get();

    assert.equal(result.status, "success");
    assert.equal(result.pages_processed, 1);
    assert.equal(result.cycle_completed, true);
    assert.equal(requestedUrl, "https://api.ted.europa.eu/v3/notices/search");
    assert.equal(requestedInit.method, "POST");
    assert.equal(requestedInit.headers["Content-Type"], "application/json");
    assert.equal("apikey" in requestedInit.headers, false);
    const requestBody = JSON.parse(requestedInit.body);
    assert.equal(requestBody.query, "publication-date>=20161001");
    assert.equal(requestBody.scope, "ACTIVE");
    assert.equal(requestBody.paginationMode, "ITERATION");
    assert.equal(requestBody.limit, 100);
    assert.ok(requestBody.fields.includes("place-of-performance-country-proc"));
    assert.equal(requestBody.fields.includes("place-performance-country-proc"), false);
    assert.equal(requestBody.onlyLatestVersions, true);
    assert.equal("iterationNextToken" in requestBody, false);
    assert.equal(row.deadline, "2027-01-08");
    assert.equal(row.status, "open");
    assert.equal(row.title, "Current TED title");
    assert.equal(row.buyer, "Public buyer");
    assert.equal(row.category, "33000000");
    assert.equal(row.estimated_value, "1000.00 EUR");
  } finally {
    sqlite.close();
  }
});

test("TED iteration token persists across scheduled runs and completes only at the final page", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    const requests = [];
    const fetcher = async (_url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      if (requests.length === 1) return Response.json(tedPayload([notice("first")], 2, "opaque-next-token"));
      return Response.json(tedPayload([notice("second")], 2, null));
    };

    const first = await syncTedOpportunities(db, new Date("2026-12-27T12:00:00Z"), fetcher, 1);
    assert.equal(first.cycle_completed, false);
    assert.equal(first.pages_processed, 1);
    const cursor = sqlite.prepare("SELECT windows_json,page_number FROM ted_sync_state WHERE id=1").get();
    assert.equal(JSON.parse(cursor.windows_json).iterationNextToken, "opaque-next-token");
    assert.equal(cursor.page_number, 2);

    const second = await syncTedOpportunities(db, new Date("2026-12-27T12:01:00Z"), fetcher, 1);
    assert.equal(second.cycle_completed, true);
    assert.equal(requests.length, 2);
    assert.equal("iterationNextToken" in requests[0], false);
    assert.equal(requests[1].iterationNextToken, "opaque-next-token");
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM opportunities WHERE source='TED'").get().count, 2);
    assert.equal(sqlite.prepare("SELECT windows_json FROM ted_sync_state WHERE id=1").get().windows_json, null);
  } finally {
    sqlite.close();
  }
});

test("TED sync rejects repeated iteration tokens instead of looping over duplicate pages", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return Response.json(tedPayload([notice("repeat-" + calls)], 3, "same-token"));
    };
    await assert.rejects(
      () => syncTedOpportunities(db, new Date("2026-12-27T12:00:00Z"), fetcher, 3),
      /repeated iteration token/,
    );
    assert.equal(calls, 2);
    const cursor = sqlite.prepare("SELECT windows_json,pages_processed,last_status FROM ted_sync_state WHERE id=1").get();
    assert.equal(JSON.parse(cursor.windows_json).iterationNextToken, "same-token");
    assert.equal(cursor.pages_processed, 1);
    assert.equal(cursor.last_status, "error");
  } finally {
    sqlite.close();
  }
});

test("TED sync marks missing or invalid lot deadlines for manual review", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    const fetcher = async () => Response.json(tedPayload([
      notice("missing-deadline", { "deadline-receipt-tender-date-lot": [] }),
      notice("invalid-deadline", { "deadline-receipt-tender-date-lot": ["not-a-date"] }),
    ]));
    await syncTedOpportunities(db, new Date("2026-12-27T12:00:00Z"), fetcher, 1);
    const rows = sqlite.prepare(
      "SELECT source_id,status FROM opportunities WHERE source='TED' ORDER BY source_id"
    ).all();
    assert.deepEqual(rows.map((row) => ({ source_id: row.source_id, status: row.status })), [
      { source_id: "invalid-deadline", status: "review_required" },
      { source_id: "missing-deadline", status: "review_required" },
    ]);
  } finally {
    sqlite.close();
  }
});

test("TED retries gateway 522 and rate-limit 429 responses while honoring Retry-After", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("gateway unavailable", {
          status: 522,
          headers: { "Retry-After": "0.001" },
        });
      }
      if (calls === 2) {
        return new Response("rate limited", {
          status: 429,
          headers: { "Retry-After": "0.001" },
        });
      }
      return Response.json(tedPayload([notice("retry-success")], 1));
    };
    const result = await syncTedOpportunities(
      db,
      new Date("2026-12-27T12:00:00Z"),
      fetcher,
      1,
    );
    assert.equal(calls, 3);
    assert.equal(result.status, "success");
    assert.equal(result.cycle_completed, true);
    assert.equal(
      sqlite.prepare("SELECT COUNT(*) AS count FROM opportunities WHERE source='TED' AND source_id='retry-success'").get().count,
      1,
    );
  } finally {
    sqlite.close();
  }
});

test("TED falls back to the official secondary Search API hostname after primary rate limiting", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    const requestedUrls = [];
    const fetcher = async (url) => {
      requestedUrls.push(String(url));
      if (requestedUrls.length === 1) {
        return new Response("rate limited", { status: 429, headers: { "Retry-After": "0.001" } });
      }
      return Response.json(tedPayload([notice("secondary-host-success")], 1));
    };
    const result = await syncTedOpportunities(
      db,
      new Date("2026-12-27T12:00:00Z"),
      fetcher,
      1,
    );
    assert.equal(result.status, "success");
    assert.equal(result.cycle_completed, true);
    assert.deepEqual(requestedUrls, [
      "https://api.ted.europa.eu/v3/notices/search",
      "https://tedweb.api.ted.europa.eu/v3/notices/search",
    ]);
    assert.equal(
      sqlite.prepare("SELECT COUNT(*) AS count FROM opportunities WHERE source='TED' AND source_id='secondary-host-success'").get().count,
      1,
    );
  } finally {
    sqlite.close();
  }
});

test("TED API failures release the lease and preserve the saved cursor", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    const firstFetcher = async () => Response.json(tedPayload([notice("first")], 2, "saved-token"));
    await syncTedOpportunities(db, new Date("2026-12-27T12:00:00Z"), firstFetcher, 1);
    const failedFetcher = async () => new Response("bad request", { status: 400 });
    await assert.rejects(
      () => syncTedOpportunities(db, new Date("2026-12-27T12:01:00Z"), failedFetcher, 1),
      /TED Search API HTTP 400/,
    );
    const state = sqlite.prepare(
      "SELECT windows_json,lock_until,last_status FROM ted_sync_state WHERE id=1"
    ).get();
    assert.equal(JSON.parse(state.windows_json).iterationNextToken, "saved-token");
    assert.equal(state.lock_until, null);
    assert.equal(state.last_status, "error");
  } finally {
    sqlite.close();
  }
});

test("TED sync lease prevents overlapping scheduled executions", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    sqlite.prepare(
      "UPDATE ted_sync_state SET lock_until='2027-01-01T00:00:00.000Z' WHERE id=1"
    ).run();
    let called = false;
    const result = await syncTedOpportunities(
      db,
      new Date("2026-12-27T12:00:00Z"),
      async () => { called = true; return Response.json(tedPayload([])); },
      1,
    );
    assert.equal(result.status, "locked");
    assert.equal(called, false);
  } finally {
    sqlite.close();
  }
});

test("TED identifies unsupported projection fields from the complete API validation response", async () => {
  const { db, sqlite } = realSqliteD1();
  try {
    const requestedFields = [
      "publication-number",
      "notice-title",
      "buyer-name",
      "buyer-country",
      "place-of-performance-country-proc",
      "publication-date",
      "deadline-receipt-tender-date-lot",
      "deadline-receipt-request-date-lot",
      "estimated-value-proc",
      "estimated-value-cur-proc",
      "classification-cpv",
      "description-proc",
      "additional-information",
    ];
    const unsupportedField = "place-of-performance-country-proc";
    const supportedFields = [
      ...Array.from({ length: 250 }, (_, index) => "other-supported-field-" + index),
      ...requestedFields.filter((field) => field !== unsupportedField),
    ];
    const responseBody = JSON.stringify({
      message: "Parameter 'fields' contains unsupported value (supported values are: " +
        supportedFields.join(",") + ")",
    });
    assert.ok(responseBody.length > 3_000);
    await assert.rejects(
      () => syncTedOpportunities(
        db,
        new Date("2026-12-27T12:00:00Z"),
        async () => new Response(responseBody, { status: 400 }),
        1,
      ),
      /Unsupported requested TED fields: place-of-performance-country-proc/,
    );
    const state = sqlite.prepare("SELECT last_error FROM ted_sync_state WHERE id=1").get();
    assert.match(state.last_error, /Unsupported requested TED fields: place-of-performance-country-proc/);
    assert.doesNotMatch(state.last_error, /other-supported-field-0/);
  } finally {
    sqlite.close();
  }
});
