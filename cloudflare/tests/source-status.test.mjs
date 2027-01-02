import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

test("public source status lists all official connectors and distinguishes never-synced sources", async () => {
  const DB = {
    prepare(sql) {
      if (sql.includes("haicop_sync_state")) {
        return {
          async first() {
            return {
              last_started_at: "2027-01-02T15:00:00.000Z",
              last_finished_at: "2027-01-01T04:01:55.504Z",
              last_status: "error",
              last_error: "private-provider-token",
              notices_processed: 1000,
              last_sync_at: "2026-12-31T20:38:04.754Z",
            };
          },
        };
      }
      assert.match(sql, /global_source_sync_state/);
      return {
        async all() {
          return { results: [
            { source: "PNCP", last_started_at: "2027-01-02T15:00:00.000Z", last_finished_at: "2027-01-02T15:00:08.000Z", last_status: "success", last_error: null, last_imported: 104 },
            { source: "TED", last_started_at: "2027-01-02T15:00:00.000Z", last_finished_at: "2027-01-02T15:00:08.000Z", last_status: "error", last_error: "internal diagnostic", last_imported: 0 },
            { source: "HAICOP", last_started_at: null, last_finished_at: null, last_status: "never", last_error: null, last_imported: 0 },
          ] };
        },
      };
    },
  };
  const response = await worker.fetch(new Request("https://worker.test/api/sources/status"), { DB }, { waitUntil() {} });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.sources.length, 10);
  const pncp = body.sources.find((source) => source.id === "PNCP");
  const ted = body.sources.find((source) => source.id === "TED");
  const tuneps = body.sources.find((source) => source.id === "TUNEPS");
  const haicop = body.sources.find((source) => source.id === "HAICOP");
  assert.equal(pncp.sync_status, "success");
  assert.equal(pncp.last_imported, 104);
  assert.equal(ted.sync_status, "error");
  assert.equal(ted.has_error, true);
  assert.equal("last_error" in ted, false);
  assert.equal(haicop.sync_status, "error");
  assert.equal(haicop.has_error, true);
  assert.equal(haicop.last_imported, 1000);
  assert.equal("last_error" in haicop, false);
  assert.equal(tuneps.sync_status, "never");
  assert.equal(tuneps.last_finished_at, null);
  assert.match(body.coverage_note, /لا يثبت/);
});

test("public source status fails safely when the sync registry is unavailable", async () => {
  const DB = { prepare() { return { async all() { throw new Error("database unavailable"); } }; } };
  const response = await worker.fetch(new Request("https://worker.test/api/sources/status"), { DB }, { waitUntil() {} });
  assert.equal(response.status, 503);
});
