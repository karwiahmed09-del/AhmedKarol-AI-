import test from "node:test";
import assert from "node:assert/strict";
import { runGlobalCollectorCycle, GLOBAL_PROCUREMENT_SOURCES } from "../src/global-collector.ts";

test("registers the three implemented official procurement source connectors", () => {
  assert.deepEqual(
    GLOBAL_PROCUREMENT_SOURCES.map((source) => source.id),
    ["TED", "WORLDBANK", "HAICOP"],
  );
  assert.ok(GLOBAL_PROCUREMENT_SOURCES.every((source) =>
    source.official_url.startsWith("https://") && source.country_coverage.length > 0));
});

test("isolates a failing source and continues successful country/portal collectors", async () => {
  const calls = [];
  const expiryCalls = [];
  const result = await runGlobalCollectorCycle({
    ted: async () => {
      calls.push("TED");
      return { status: "success", pages_processed: 2, notices_processed: 15, cycle_completed: true };
    },
    haicop: async () => {
      calls.push("HAICOP");
      throw new Error("HAICOP upstream 522");
    },
    worldbank: async () => {
      calls.push("WORLDBANK");
      return { status: "partial", pages_processed: 1, notices_processed: 7, date_completed: false };
    },
    closeExpired: async (source) => {
      expiryCalls.push(source);
      return 3;
    },
  }, new Date("2027-01-01T10:00:00.000Z"));

  assert.deepEqual(calls.sort(), ["HAICOP", "TED", "WORLDBANK"]);
  assert.deepEqual(expiryCalls, ["TED"]);
  assert.equal(result.successful_sources, 2);
  assert.equal(result.failed_sources, 1);
  assert.equal(result.notices_processed, 22);
  assert.equal(result.sources.find((source) => source.source === "HAICOP")?.status, "error");
  assert.match(result.sources.find((source) => source.source === "HAICOP")?.error ?? "", /522/);
});

test("does not close expired notices until each source confirms a complete refresh", async () => {
  const expiryCalls = [];
  const result = await runGlobalCollectorCycle({
    ted: async () => ({ status: "success", pages_processed: 1, notices_processed: 5, cycle_completed: false }),
    haicop: async () => ({ status: "success", pages_processed: 1, notices_processed: 5, latest_window_complete: true }),
    worldbank: async () => ({ status: "success", pages_processed: 1, notices_processed: 5, date_completed: true }),
    closeExpired: async (source) => {
      expiryCalls.push(source);
      return 1;
    },
  });
  assert.deepEqual(expiryCalls.sort(), ["HAICOP", "WORLDBANK"]);
  assert.equal(result.failed_sources, 0);
  assert.equal(result.notices_processed, 15);
});
