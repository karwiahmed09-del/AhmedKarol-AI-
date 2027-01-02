import test from "node:test";
import assert from "node:assert/strict";
import { runGlobalCollectorCycle, GLOBAL_PROCUREMENT_SOURCES } from "../src/global-collector.ts";

test("registers all enabled official procurement source connectors", () => {
  assert.deepEqual(
    GLOBAL_PROCUREMENT_SOURCES.map((source) => source.id),
    ["TED", "PNCP", "WORLDBANK", "HAICOP", "TUNEPS", "BOAMP", "CanadaBuys", "CanadaBuys Awards", "UK Find a Tender", "UK Contracts Finder"],
  );
  assert.ok(GLOBAL_PROCUREMENT_SOURCES.every((source) =>
    source.official_url.startsWith("https://") && source.country_coverage.length > 0));
});

test("isolates a failing source and continues successful country/portal collectors", async () => {
  const calls = [];
  const expiryCalls = [];
  const result = await runGlobalCollectorCycle({
    boamp: async () => { calls.push("BOAMP"); return { status: "success", pages_processed: 1, notices_processed: 4, cycle_completed: true }; },
    canadaBuys: async () => { calls.push("CanadaBuys"); return { status: "success", pages_processed: 1, notices_processed: 6, cycle_completed: true }; },
    canadaBuysAwards: async () => { calls.push("CanadaBuys Awards"); return { status: "success", pages_processed: 1, notices_processed: 8, cycle_completed: true }; },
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
    pncp: async () => { calls.push("PNCP"); return { status: "success", pages_processed: 3, notices_processed: 2, latest_window_complete: true }; },
    tuneps: async () => { calls.push("TUNEPS"); return { status: "success", pages_processed: 3, notices_processed: 3, latest_window_complete: true }; },
    findTender: async () => {
      calls.push("UK Find a Tender");
      return { status: "success", pages_processed: 1, notices_processed: 3, cycle_completed: true };
    },
    contractsFinder: async () => {
      calls.push("UK Contracts Finder");
      return { status: "success", pages_processed: 1, notices_processed: 2, cycle_completed: true };
    },
    closeExpired: async (source) => {
      expiryCalls.push(source);
      return 3;
    },
  }, new Date("2027-01-01T10:00:00.000Z"));

  assert.deepEqual(calls.sort(), ["HAICOP", "TED", "WORLDBANK", "PNCP", "TUNEPS", "BOAMP", "CanadaBuys", "CanadaBuys Awards", "UK Contracts Finder", "UK Find a Tender"].sort());
  assert.deepEqual(expiryCalls.sort(), ["TED", "PNCP", "TUNEPS", "BOAMP", "CanadaBuys", "CanadaBuys Awards", "UK Find a Tender", "UK Contracts Finder"].sort());
  assert.equal(result.successful_sources, 9);
  assert.equal(result.failed_sources, 1);
  assert.equal(result.notices_processed, 50);
  assert.equal(result.sources.find((source) => source.source === "HAICOP")?.status, "error");
  assert.match(result.sources.find((source) => source.source === "HAICOP")?.error ?? "", /522/);
});

test("does not close expired notices until each source confirms a complete refresh", async () => {
  const expiryCalls = [];
  const result = await runGlobalCollectorCycle({
    boamp: async () => ({ status: "success", pages_processed: 1, notices_processed: 5, cycle_completed: true }),
    canadaBuys: async () => ({ status: "success", pages_processed: 1, notices_processed: 5, cycle_completed: true }),
    canadaBuysAwards: async () => ({ status: "success", pages_processed: 1, notices_processed: 5, cycle_completed: true }),
    ted: async () => ({ status: "success", pages_processed: 1, notices_processed: 5, cycle_completed: false }),
    haicop: async () => ({ status: "success", pages_processed: 1, notices_processed: 5, latest_window_complete: true }),
    worldbank: async () => ({ status: "success", pages_processed: 1, notices_processed: 5, date_completed: true }),
    pncp: async () => ({ status: "success", pages_processed: 3, notices_processed: 5, latest_window_complete: true }),
    tuneps: async () => ({ status: "success", pages_processed: 3, notices_processed: 5, latest_window_complete: true }),
    findTender: async () => ({ status: "success", pages_processed: 1, notices_processed: 5, cycle_completed: true }),
    contractsFinder: async () => ({ status: "success", pages_processed: 1, notices_processed: 5, cycle_completed: true }),
    closeExpired: async (source) => {
      expiryCalls.push(source);
      return 1;
    },
  });
  assert.deepEqual(expiryCalls.sort(), ["HAICOP", "WORLDBANK", "PNCP", "TUNEPS", "BOAMP", "CanadaBuys", "CanadaBuys Awards", "UK Find a Tender", "UK Contracts Finder"].sort());
  assert.equal(result.failed_sources, 0);
  assert.equal(result.notices_processed, 50);
});


test("limits concurrent upstream source runs to two while preserving every source result", async () => {
  let active = 0;
  let maximumActive = 0;
  const run = async () => {
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return { status: "success", pages_processed: 1, notices_processed: 1, cycle_completed: true, latest_window_complete: true, date_completed: true };
  };
  const result = await runGlobalCollectorCycle({
    ted: run,
    haicop: run,
    worldbank: run,
    pncp: run,
    tuneps: run,
    findTender: run,
    contractsFinder: run,
    boamp: run,
    canadaBuys: run,
    canadaBuysAwards: run,
    closeExpired: async () => 0,
  });
  assert.equal(maximumActive, 2);
  assert.equal(result.sources.length, 10);
  assert.equal(result.successful_sources, 10);
  assert.equal(result.failed_sources, 0);
  assert.equal(result.notices_processed, 10);
});

test("runs the daily source refresh in four disjoint bounded cohorts", async () => {
  const groups = [
    ["TED", "HAICOP", "WORLDBANK", "PNCP"],
    ["TUNEPS", "BOAMP", "UK Find a Tender", "UK Contracts Finder"],
    ["CanadaBuys"],
    ["CanadaBuys Awards"],
  ];
  const calls = [];
  const run = (source) => async () => {
    calls.push(source);
    return {
      status: "success",
      pages_processed: 1,
      notices_processed: 1,
      cycle_completed: true,
      latest_window_complete: true,
      date_completed: true,
    };
  };
  const dependencies = {
    ted: run("TED"),
    haicop: run("HAICOP"),
    worldbank: run("WORLDBANK"),
    pncp: run("PNCP"),
    tuneps: run("TUNEPS"),
    boamp: run("BOAMP"),
    canadaBuys: run("CanadaBuys"),
    canadaBuysAwards: run("CanadaBuys Awards"),
    findTender: run("UK Find a Tender"),
    contractsFinder: run("UK Contracts Finder"),
    closeExpired: async () => 0,
  };

  for (const group of groups) {
    const result = await runGlobalCollectorCycle(
      dependencies,
      new Date("2027-01-02T15:00:00.000Z"),
      group,
    );
    assert.deepEqual(result.sources.map((source) => source.source).sort(), [...group].sort());
    assert.equal(result.successful_sources, group.length);
    assert.equal(result.failed_sources, 0);
  }

  assert.deepEqual(calls.sort(), GLOBAL_PROCUREMENT_SOURCES.map((source) => source.id).sort());
});
