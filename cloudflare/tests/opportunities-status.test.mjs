import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

function databaseStub() {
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
                summary: "Test", status: params[0] === "closed" ? "closed" : params[0] === "completed" ? "completed" : params[0] === "review_required" ? "review_required" : "open",
              }] };
            },
          };
        },
      };
    },
  };
}

async function query(status) {
  const DB = databaseStub();
  const suffix = status ? "?status=" + encodeURIComponent(status) : "";
  const response = await worker.fetch(
    new Request("https://worker.test/api/opportunities" + suffix),
    { DB },
    { waitUntil() {} },
  );
  return { response, DB };
}

test("closed filter returns expired notices from the archive", async () => {
  const { response, DB } = await query("closed");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.filters.status, "closed");
  assert.equal(body.data[0].status, "closed");
  assert.equal(DB.statements.length, 1);
  assert.equal(DB.statements[0].sql.includes("COUNT"), false);
  assert.match(DB.statements[0].sql, /status = \?/);
  assert.equal(DB.statements[0].params[0], "closed");
});

test("completed filter separates awarded notices from expired notices", async () => {
  const { response, DB } = await query("completed");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.filters.status, "completed");
  assert.equal(body.data[0].status, "completed");
  assert.ok(DB.statements[0].sql.includes("status = ?"));
  assert.equal(DB.statements[0].params[0], "completed");
});

test("all filter includes open, expired, completed and review-required notices", async () => {
  const { response, DB } = await query("all");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.filters.status, "all");
  assert.equal(body.pagination.has_more, false);
  assert.match(DB.statements[0].sql, /status IN \('open', 'closed', 'completed', 'review_required'\)/);
  assert.equal(DB.statements[0].params.length, 2);
});

test("default and invalid status filters fail closed to open notices", async () => {
  for (const status of [undefined, "unexpected"]) {
    const { response, DB } = await query(status);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.filters.status, "open");
    assert.equal(DB.statements[0].sql.includes("instr("), false);
    assert.match(DB.statements[0].sql, /status = \?/);
    assert.equal(DB.statements[0].params[0], "open");
  }
});
