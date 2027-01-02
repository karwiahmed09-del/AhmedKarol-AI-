import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

function databaseStub(resultStatus = "open") {
  const statements = [];
  return {
    statements,
    prepare(sql) {
      return {
        bind(...params) {
          statements.push({ sql, params });
          return {
            async first() { return { total: 1 }; },
            async all() {
              return { results: [{
                id: 1, source: "TED", source_id: "test-1", title: "Test notice",
                buyer: "Public buyer", category: "Goods", region: "EU",
                published_at: "2026-12-28", deadline: "2026-12-20",
                estimated_value: "", url: "https://example.test/notice",
                summary: "Test", status: resultStatus,
              }] };
            },
          };
        },
      };
    },
  };
}

async function query(status, region) {
  const normalized = status ?? "open";
  const DB = databaseStub(normalized === "all" ? "closed" : normalized);
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (region) params.set("region", region);
  const suffix = params.size ? "?" + params.toString() : "";
  const response = await worker.fetch(
    new Request("https://worker.test/api/opportunities" + suffix),
    { DB },
    { waitUntil() {} },
  );
  return { response, DB };
}

test("open filter excludes stored-open notices with expired or unusable deadlines", async () => {
  const { response, DB } = await query();
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.filters.status, "open");
  assert.match(DB.statements[0].sql, /status = 'open'/);
  assert.match(DB.statements[0].sql, /date\(trim\(deadline\)\) < date\('now'\)/);
  assert.ok(DB.statements[0].sql.includes("datetime(trim(deadline),"));
  assert.ok(DB.statements[0].sql.includes("THEN '+5 hours'"));
  assert.ok(DB.statements[0].sql.includes("< datetime('now')"));
  assert.match(DB.statements[0].sql, /date\(trim\(deadline\)\) IS NOT NULL/);
  assert.ok(DB.statements[0].sql.includes("datetime(trim(deadline),"));
  assert.ok(DB.statements[0].sql.includes(") IS NOT NULL"));
  assert.equal(DB.statements[0].params.length, 2);
});

test("closed filter includes stored-closed and expired stored-open notices", async () => {
  const { response, DB } = await query("closed");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.filters.status, "closed");
  assert.equal(body.data[0].status, "closed");
  assert.match(DB.statements[0].sql, /status = 'closed' OR \(status = 'open' AND/);
  assert.match(DB.statements[0].sql, /AS status/);
});

test("completed filter keeps awarded notices separate", async () => {
  const { response, DB } = await query("completed");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.filters.status, "completed");
  assert.equal(body.data[0].status, "completed");
  assert.match(DB.statements[0].sql, /status = 'completed'/);
});

test("review-required filter includes open notices with missing or malformed deadlines", async () => {
  const { response, DB } = await query("review_required");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.filters.status, "review_required");
  assert.equal(body.data[0].status, "review_required");
  assert.match(DB.statements[0].sql, /status = 'review_required' OR \(status = 'open' AND/);
  assert.match(DB.statements[0].sql, /deadline IS NULL/);
  assert.match(DB.statements[0].sql, /date\(trim\(deadline\)\) IS NULL/);
  assert.match(DB.statements[0].sql, /datetime\(trim\(deadline\)\) IS NULL/);
});

test("all filter keeps all stored statuses while deriving stale open statuses for display", async () => {
  const { response, DB } = await query("all");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.filters.status, "all");
  assert.equal(body.data[0].status, "closed");
  assert.equal(body.pagination.has_more, false);
  assert.match(DB.statements[0].sql, /status IN \('open', 'closed', 'completed', 'review_required'\)/);
  assert.match(DB.statements[0].sql, /WHEN status = 'open' AND/);
  assert.equal(DB.statements[0].params.length, 2);
});

test("invalid status filters fail closed to open notices", async () => {
  const { response, DB } = await query("unexpected");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.filters.status, "open");
  assert.match(DB.statements[0].sql, /status = 'open'/);
  assert.equal(DB.statements[0].params.length, 2);
});


test("country aliases match source country codes and country-prefixed regions", async () => {
  const { response, DB } = await query("all", "France");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.filters.region, "France");
  assert.ok(DB.statements[0].sql.includes("lower(coalesce(region, '')) IN (?, ?, ?)"));
  assert.ok(DB.statements[0].sql.includes("lower(coalesce(region, '')) LIKE ?"));
  assert.ok(DB.statements[0].params.includes("fra"));
  assert.ok(DB.statements[0].params.includes("france ·%"));
  assert.ok(DB.statements[0].params.includes("france —%"));
});

test("status OR branches remain grouped with other search filters", async () => {
  const { DB } = await query("closed", "France");
  assert.ok(DB.statements[0].sql.includes("AND (status = 'closed' OR (status = 'open' AND"));
});


test("legacy CanadaBuys timestamps without offsets are interpreted as UTC-0500", async () => {
  const { DB } = await query("closed");
  const sql = DB.statements[0].sql;
  assert.ok(sql.includes("source = 'CanadaBuys'"));
  assert.ok(sql.includes("THEN '+5 hours'"));
  assert.ok(sql.includes("NOT GLOB '*[+-][0-9][0-9]:[0-9][0-9]'"));
  assert.ok(sql.includes("NOT GLOB '*[+-][0-9][0-9][0-9][0-9]'"));
});


test("country search includes feeds whose region field stores only local delivery areas", async () => {
  const tunisia = await query("all", "Tunisia");
  const brazil = await query("all", "Brazil");
  assert.ok(tunisia.DB.statements[0].sql.includes("source IN (?, ?)"));
  assert.ok(tunisia.DB.statements[0].params.includes("HAICOP"));
  assert.ok(tunisia.DB.statements[0].params.includes("TUNEPS"));
  assert.ok(brazil.DB.statements[0].sql.includes("source IN (?)"));
  assert.ok(brazil.DB.statements[0].params.includes("PNCP"));
});
