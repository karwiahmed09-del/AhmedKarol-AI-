import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

test("health endpoint exposes tracked status for every official procurement source", async () => {
  const DB = {
    prepare(sql) {
      return {
        async first() {
          if (sql === "SELECT 1") return { ok: 1 };
          if (sql.includes("haicop_results_sync_state")) {
            return { next_offset: 4500, total_available: 57795, last_run_at: "2026-01-01T00:00:00Z", last_status: "error", last_error: "HTTP 522; authorization=Bearer private-provider-token", lock_until: null };
          }
          return null;
        },
        async all() {
          return {
            results: [
              {
                source: "PNCP",
                last_started_at: null,
                last_finished_at: null,
                last_status: "never",
                last_error: null,
                last_imported: 0,
                updated_at: "2027-01-01T00:00:00.000Z",
              },
              {
                source: "TED",
                last_started_at: "2027-01-01T04:00:00.000Z",
                last_finished_at: "2027-01-01T04:00:10.000Z",
                last_status: "error",
                last_error: "HTTP 429; request=https://provider.example/?api_key=private-provider-token",
                last_imported: 0,
                updated_at: "2027-01-01T04:00:10.000Z",
              },
              {
                source: "TUNEPS",
                last_started_at: null,
                last_finished_at: null,
                last_status: "never",
                last_error: null,
                last_imported: 0,
                updated_at: "2027-01-01T00:00:00.000Z",
              },
            ],
          };
        },
      };
    },
  };
  const response = await worker.fetch(
    new Request("https://worker.test/health"),
    { DB },
    { waitUntil() {} },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status, "ok");
  assert.equal(body.database, "connected");
  assert.equal(body.haicop_results_sync.last_status, "error");
  assert.equal(body.haicop_results_sync.has_error, true);
  assert.equal(Object.hasOwn(body.haicop_results_sync, "last_error"), false);
  assert.deepEqual(body.global_sources.map((source) => source.source), ["PNCP", "TED", "TUNEPS"]);
  assert.equal(body.global_sources[0].last_status, "never");
  assert.equal(body.global_sources[1].has_error, true);
  assert.equal(Object.hasOwn(body.global_sources[1], "last_error"), false);
  assert.equal(JSON.stringify(body).includes("private-provider-token"), false);
});
