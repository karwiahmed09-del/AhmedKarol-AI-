import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

test("health endpoint exposes tracked status for every official procurement source", async () => {
  const DB = {
    prepare(sql) {
      return {
        async first() {
          if (sql === "SELECT 1") return { ok: 1 };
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
                last_error: "HTTP 429",
                last_imported: 0,
                updated_at: "2027-01-01T04:00:10.000Z",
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
  assert.deepEqual(body.global_sources.map((source) => source.source), ["PNCP", "TED"]);
  assert.equal(body.global_sources[0].last_status, "never");
  assert.equal(body.global_sources[1].last_error, "HTTP 429");
});
