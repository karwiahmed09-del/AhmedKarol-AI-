import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  getHaicopOutcomeSummary,
  parseHaicopAwardDetail,
  syncHaicopAwardResults,
} from "../src/haicop-results.ts";

const migration = readFileSync(
  new URL("../migrations/0015_haicop_award_results.sql", import.meta.url),
  "utf8",
);
const outcomeMigration = readFileSync(
  new URL("../migrations/0016_intelligence_outcome_learning.sql", import.meta.url),
  "utf8",
);
const detailBackfillMigration = readFileSync(
  new URL("../migrations/0021_haicop_award_detail_backfill.sql", import.meta.url),
  "utf8",
);
const normalizeAwardForeignKeyMigration = readFileSync(
  new URL("../migrations/0022_normalize_haicop_award_foreign_key.sql", import.meta.url),
  "utf8",
);
const detailAttemptRotationMigration = readFileSync(
  new URL("../migrations/0023_haicop_detail_attempt_rotation.sql", import.meta.url),
  "utf8",
);

function makeDetail({ tender, category, reason = "", amount = "", winner = "" }) {
  const rows = [
    ["Id", tender],
    ["Date de publication", "22.12.2026"],
    ["Objet", "Acquisition et maintenance d'équipements"],
    ["Objet Lot/Article", "Lot informatique"],
    ["Acheteur public", "Centre National de l'Informatique"],
    ["Catégorie de résultat", category],
    ...(reason ? [["Motif", "<p>" + reason + "</p>"]] : []),
    ...(amount ? [["Montant HT", amount], ["Montant TTC", "1190.000 TND"]] : []),
    ...(winner ? [["Raison sociale fr", winner]] : []),
  ];
  return "<table><tbody>" + rows.map(([label, value]) =>
    "<tr><th>" + label + "</th><td>" + value + "</td></tr>",
  ).join("") + "</tbody></table>";
}

function database() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE opportunities (id INTEGER PRIMARY KEY, source TEXT, source_id TEXT, UNIQUE(source,source_id));");
  sqlite.exec(migration);
  sqlite.exec(outcomeMigration);
  sqlite.exec(detailBackfillMigration);
  sqlite.exec(normalizeAwardForeignKeyMigration);
  sqlite.exec(detailAttemptRotationMigration);
  const db = {
    sqlite,
    prepare(sql) {
      return {
        bind(...values) {
          return {
            sql, values,
            async run() {
              const result = sqlite.prepare(sql).run(...values);
              return { meta: { changes: result.changes } };
            },
            async first() { return sqlite.prepare(sql).get(...values) ?? null; },
            async all() { return { results: sqlite.prepare(sql).all(...values) }; },
          };
        },
      };
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((statement) => sqlite.prepare(statement.sql).run(...statement.values));
        sqlite.exec("COMMIT");
        return results.map((result) => ({ meta: { changes: result.changes } }));
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return db;
}

test("parses an official awarded result without losing price, currency or awardee", () => {
  const result = parseHaicopAwardDetail(
    makeDetail({
      tender: "Tender-104122",
      category: "Attribué",
      amount: "1 000.000 TND",
      winner: "Société Exemple",
    }),
    "Award-209129",
    "Tender-104122",
    "2026-12-31T20:00:00.000Z",
  );
  assert.ok(result);
  assert.equal(result.outcome, "awarded");
  assert.equal(result.result_category, "Attribué");
  assert.equal(result.awardee, "Société Exemple");
  assert.equal(result.amount_ht, "1 000.000 TND");
  assert.equal(result.currency, "TND");
  assert.equal(result.reason, null);
  assert.equal(result.source_url, "https://www.marchespublics.gov.tn/fr/resultats/Award-209129");
});

test("parses HAICOP result rows when both label and value cells use td elements", () => {
  const html = "<table><tbody>" +
    "<tr><td>Id</td><td>Tender-td-1</td></tr>" +
    "<tr><td>Catégorie de résultat</td><td>Attribué</td></tr>" +
    "<tr><td>Montant HT</td><td>250.000 TND</td></tr>" +
    "<tr><td>Montant TTC</td><td>297.500 TND</td></tr>" +
    "<tr><td>Raison sociale fr</td><td>Fournisseur TD</td></tr>" +
    "</tbody></table>";
  const parsed = parseHaicopAwardDetail(html, "Award-td-1", "Tender-td-1");
  assert.equal(parsed?.outcome, "awarded");
  assert.equal(parsed?.amount_ht, "250.000 TND");
  assert.equal(parsed?.amount_ttc, "297.500 TND");
  assert.equal(parsed?.awardee, "Fournisseur TD");
});

test("classifies unsuccessful and cancelled results and retains their official reasons", () => {
  const unsuccessful = parseHaicopAwardDetail(
    makeDetail({ tender: "Tender-102128", category: "Infructueux", reason: "Aucune offre reçue." }),
    "Award-208861",
    "Tender-102128",
  );
  const cancelled = parseHaicopAwardDetail(
    makeDetail({ tender: "Tender-92306", category: "Annulé", reason: "Erreurs dans le cahier des charges." }),
    "Award-204263",
    "Tender-92306",
  );
  assert.equal(unsuccessful?.outcome, "unsuccessful");
  assert.equal(unsuccessful?.reason, "Aucune offre reçue.");
  assert.equal(unsuccessful?.awardee, null);
  assert.equal(cancelled?.outcome, "cancelled");
  assert.equal(cancelled?.reason, "Erreurs dans le cahier des charges.");
});

test("decodes HTML entities once without recursively unescaping encoded markup", () => {
  const result = parseHaicopAwardDetail(
    makeDetail({
      tender: "Tender-5",
      category: "Infructueux",
      reason: "A &amp; B &amp;lt;script&amp;gt; &#x1F680;",
    }),
    "Award-5",
    "Tender-5",
  );
  assert.equal(result?.reason, "A & B &lt;script&gt; 🚀");
});

test("rejects mismatched tender identifiers and preserves unrecognized categories as unknown", () => {
  assert.equal(
    parseHaicopAwardDetail(makeDetail({ tender: "Tender-1", category: "Attribué" }), "Award-1", "Tender-2"),
    null,
  );
  const unknown = parseHaicopAwardDetail(
    makeDetail({ tender: "Tender-3", category: "En attente" }),
    "Award-3",
    "Tender-3",
  );
  assert.equal(unknown?.outcome, "unknown");
  assert.equal(unknown?.result_category, "En attente");
});

test("retries a transient HAICOP 522 gateway failure before importing the page", async () => {
  const db = database();
  try {
    let listingCalls = 0;
    const fetcher = async (url) => {
      if (url.includes("/fr/resultats?")) {
        listingCalls++;
        if (listingCalls === 1) return new Response("origin timeout", { status: 522 });
        return Response.json({
          authorized: true,
          recordsTotal: 1,
          recordsFiltered: 1,
          data: [{ id: "Award-522", award_category: 157, lot: { TenderID: "Tender-522" } }],
        });
      }
      return new Response("detail temporarily unavailable", { status: 503 });
    };
    const result = await syncHaicopAwardResults(
      db,
      new Date("2027-01-01T10:15:00Z"),
      fetcher,
      1,
    );
    assert.equal(listingCalls, 2);
    assert.equal(result.status, "success");
    assert.equal(result.records_processed, 1);
    assert.equal(result.total_available, 1);
    assert.equal(result.next_offset, 0);
    const stored = db.sqlite.prepare(
      "SELECT outcome,awardee FROM haicop_award_results WHERE result_id='Award-522'",
    ).get();
    assert.deepEqual({ ...stored }, { outcome: "awarded", awardee: null });
  } finally {
    db.sqlite.close();
  }
});

test("retries HAICOP 523 and honors a short Retry-After before importing", async () => {
  const db = database();
  try {
    let listingCalls = 0;
    const fetcher = async (url) => {
      if (url.includes("/fr/resultats?")) {
        listingCalls++;
        if (listingCalls === 1) {
          return new Response("origin unavailable", {
            status: 523,
            headers: { "Retry-After": "0.001" },
          });
        }
        return Response.json({
          authorized: true,
          recordsTotal: 1,
          recordsFiltered: 1,
          data: [{ id: "Award-523", award_category: 157, lot: { TenderID: "Tender-523" } }],
        });
      }
      return new Response("detail temporarily unavailable", { status: 503 });
    };
    const result = await syncHaicopAwardResults(
      db,
      new Date("2027-01-01T10:15:00Z"),
      fetcher,
      1,
    );
    assert.equal(listingCalls, 2);
    assert.equal(result.status, "success");
    assert.equal(result.records_processed, 1);
    assert.equal(
      db.sqlite.prepare("SELECT outcome FROM haicop_award_results WHERE result_id='Award-523'").get().outcome,
      "awarded",
    );
  } finally {
    db.sqlite.close();
  }
});

test("logs a structured event and stores state for a permanent HAICOP listing failure", async () => {
  const db = database();
  const originalConsoleError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args.join(" "));
  try {
    let listingCalls = 0;
    const fetcher = async () => {
      listingCalls++;
      return new Response("not found", { status: 404 });
    };
    await assert.rejects(
      syncHaicopAwardResults(db, new Date("2027-01-01T10:15:00Z"), fetcher, 1),
      /HAICOP results listing HTTP 404/,
    );
    assert.equal(listingCalls, 1);
    const state = db.sqlite.prepare(
      "SELECT last_run_at,last_status,last_error,lock_until FROM haicop_results_sync_state WHERE id=1",
    ).get();
    assert.equal(state.last_run_at, "2027-01-01T10:15:00.000Z");
    assert.equal(state.last_status, "error");
    assert.match(state.last_error, /HTTP 404/);
    assert.equal(state.lock_until, null);
    assert.equal(logged.length, 1);
    const event = JSON.parse(logged[0]);
    assert.equal(event.event, "haicop_results_sync_failed");
    assert.match(event.error, /HTTP 404/);
  } finally {
    console.error = originalConsoleError;
    db.sqlite.close();
  }
});

test("uses a 100-row default page size for the public HAICOP results listing", async () => {
  const db = database();
  try {
    const requestedLengths = [];
    const result = await syncHaicopAwardResults(
      db,
      new Date("2027-01-01T12:15:00Z"),
      async (url) => {
        const parsed = new URL(url);
        requestedLengths.push(Number(parsed.searchParams.get("length")));
        return Response.json({
          authorized: true,
          recordsTotal: 0,
          recordsFiltered: 0,
          data: [],
        });
      },
    );
    assert.deepEqual(requestedLengths, [100]);
    assert.equal(result.status, "success");
    assert.equal(result.records_processed, 0);
    assert.equal(result.next_offset, 0);
  } finally {
    db.sqlite.close();
  }
});

test("sync imports official result pages incrementally and is idempotent by Award ID", async () => {
  const db = database();
  try {
    const rows = [
      { id: "Award-209129", award_category: 157, lot: { TenderID: "Tender-104122" } },
      { id: "Award-209131", award_category: 158, lot: { TenderID: "Tender-104122" } },
      { id: "Award-204263", award_category: 156, lot: { TenderID: "Tender-92306" } },
    ];
    const calls = [];
    const fetcher = async (url, init = {}) => {
      calls.push({ url, method: init.method || "GET" });
      if (url.includes("/fr/resultats?")) {
        const parsed = new URL(url);
        const start = Number(parsed.searchParams.get("start"));
        const length = Number(parsed.searchParams.get("length"));
        return Response.json({
          authorized: true,
          recordsTotal: rows.length,
          recordsFiltered: rows.length,
          data: rows.slice(start, start + length),
        });
      }
      if (url.endsWith("Award-209129")) {
        return new Response(makeDetail({
          tender: "Tender-104122", category: "Attribué",
          amount: "1 000.000 TND", winner: "Société Exemple",
        }));
      }
      if (url.endsWith("Award-209131")) {
        return new Response(makeDetail({
          tender: "Tender-104122", category: "Infructueux", reason: "Offre non conforme.",
        }));
      }
      if (url.endsWith("Award-204263")) {
        return new Response(makeDetail({
          tender: "Tender-92306", category: "Annulé", reason: "Erreur au cahier des charges.",
        }));
      }
      throw new Error("Unexpected URL " + url);
    };

    const first = await syncHaicopAwardResults(db, new Date("2026-12-31T20:00:00Z"), fetcher, 2);
    assert.deepEqual(first, { status: "success", records_processed: 2, total_available: 3, next_offset: 2 });
    assert.equal(calls.length, 3);
    const firstPage = await getHaicopOutcomeSummary(db);
    assert.deepEqual(
      { total: firstPage.total_results, source: firstPage.source_total, progress: firstPage.import_progress_percent, awarded: firstPage.awarded, unsuccessful: firstPage.unsuccessful, cancelled: firstPage.cancelled },
      { total: 2, source: 3, progress: 66.7, awarded: 1, unsuccessful: 1, cancelled: 0 },
    );

    const second = await syncHaicopAwardResults(db, new Date("2026-12-31T20:05:00Z"), fetcher, 2);
    assert.deepEqual(second, { status: "success", records_processed: 1, total_available: 3, next_offset: 0 });
    const summary = await getHaicopOutcomeSummary(db);
    assert.deepEqual(
      { total: summary.total_results, source: summary.source_total, progress: summary.import_progress_percent, awarded: summary.awarded, unsuccessful: summary.unsuccessful, cancelled: summary.cancelled },
      { total: 3, source: 3, progress: 100, awarded: 1, unsuccessful: 1, cancelled: 1 },
    );
    const award = db.sqlite.prepare("SELECT awardee,amount_ht,outcome FROM haicop_award_results WHERE result_id='Award-209129'").get();
    assert.deepEqual({ ...award }, { awardee: "Société Exemple", amount_ht: "1 000.000 TND", outcome: "awarded" });
  } finally {
    db.sqlite.close();
  }
});

test("500-row HAICOP pages split duplicate checks below D1 variable limits", async () => {
  const db = database();
  try {
    const lookupChunkSizes = [];
    const originalPrepare = db.prepare.bind(db);
    db.prepare = (sql) => {
      const statement = originalPrepare(sql);
      return {
        bind(...values) {
          if (sql.includes("WHERE result_id IN")) lookupChunkSizes.push(values.length);
          return statement.bind(...values);
        },
      };
    };
    const rows = Array.from({ length: 500 }, (_, index) => ({
      id: "Award-" + (index + 1),
      award_category: 157,
      lot: { TenderID: "Tender-" + (index + 1), title_fr: "Lot " + (index + 1) },
    }));
    const fetcher = async (url) => {
      if (url.includes("/fr/resultats?")) {
        return Response.json({
          authorized: true,
          recordsTotal: rows.length,
          recordsFiltered: rows.length,
          data: rows,
        });
      }
      const match = url.match(/Award-(\d+)$/);
      const index = match ? Number(match[1]) : 0;
      if (index < 1 || index > 4) throw new Error("Unexpected detail request " + url);
      return new Response(makeDetail({
        tender: "Tender-" + index,
        category: "Attribué",
        amount: "100.000 TND",
        winner: "Winner " + index,
      }));
    };

    const result = await syncHaicopAwardResults(
      db,
      new Date("2026-12-31T20:00:00Z"),
      fetcher,
      500,
    );
    assert.deepEqual(result, {
      status: "success",
      records_processed: 500,
      total_available: 500,
      next_offset: 0,
    });
    assert.deepEqual(lookupChunkSizes, [80, 80, 80, 80, 80, 80, 20]);
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM haicop_award_results").get().total, 500);
  } finally {
    db.sqlite.close();
  }
});

test("malformed catalogue rows are skipped without aborting the page cursor", async () => {
  const db = database();
  try {
    const fetcher = async (url) => {
      if (url.includes("/fr/resultats?")) {
        return Response.json({
          authorized: true,
          recordsTotal: 3,
          recordsFiltered: 3,
          data: [
            { id: "Award-1", award_category: 157, lot: { TenderID: "Tender-1" } },
            { id: "Award-2", award_category: 157, lot: { TenderID: "invalid-id" } },
            { id: "Award-3", award_category: 158, lot: { TenderID: "Tender-3" } },
          ],
        });
      }
      if (url.endsWith("Award-1")) {
        return new Response(makeDetail({ tender: "Tender-1", category: "Attribué" }));
      }
      if (url.endsWith("Award-3")) {
        return new Response(makeDetail({ tender: "Tender-3", category: "Infructueux" }));
      }
      throw new Error("Unexpected detail URL " + url);
    };
    const result = await syncHaicopAwardResults(
      db,
      new Date("2026-12-31T20:00:00Z"),
      fetcher,
      3,
    );
    assert.deepEqual(result, {
      status: "success",
      records_processed: 2,
      total_available: 3,
      next_offset: 0,
      invalid_rows_skipped: 1,
    });
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM haicop_award_results").get().total, 2);
  } finally {
    db.sqlite.close();
  }
});

test("failed award detail enrichment does not block importing verified catalogue outcomes", async () => {
  const db = database();
  try {
    const fetcher = async (url) => url.includes("/fr/resultats?")
      ? Response.json({
          authorized: true,
          recordsTotal: 1,
          recordsFiltered: 1,
          data: [{ id: "Award-1", award_category: 157, lot: { TenderID: "Tender-1" } }],
        })
      : new Response("unavailable", { status: 503 });
    const result = await syncHaicopAwardResults(
      db,
      new Date("2026-12-31T20:00:00Z"),
      fetcher,
      1,
    );
    assert.deepEqual(result, {
      status: "success",
      records_processed: 1,
      total_available: 1,
      next_offset: 0,
      detail_errors: 1,
    });
    const state = db.sqlite.prepare("SELECT next_offset,last_status,last_error,lock_until FROM haicop_results_sync_state WHERE id=1").get();
    assert.equal(state.next_offset, 0);
    assert.equal(state.last_status, "success");
    assert.equal(state.last_error, null);
    assert.equal(state.lock_until, null);
    const stored = db.sqlite.prepare("SELECT outcome,awardee,amount_ht FROM haicop_award_results WHERE result_id='Award-1'").get();
    assert.deepEqual({ ...stored }, { outcome: "awarded", awardee: null, amount_ht: null });
  } finally {
    db.sqlite.close();
  }
});


test("backfills missing awardee and price evidence for previously imported HAICOP results", async () => {
  const db = database();
  try {
    db.sqlite.prepare(
      "INSERT INTO haicop_award_results " +
      "(result_id,tender_source_id,lot_title,tender_title,buyer,result_category,outcome,source_url,verified_at) " +
      "VALUES ('Award-old','Tender-old','','','Buyer','Attribué','awarded','https://www.marchespublics.gov.tn/fr/resultats/Award-old','2026-12-01')",
    ).run();
    const fetchCalls = [];
    const fetcher = async (url) => {
      fetchCalls.push(url);
      if (url.includes("/fr/resultats?")) {
        return Response.json({ authorized: true, recordsTotal: 0, recordsFiltered: 0, data: [] });
      }
      if (url.endsWith("/Award-old")) {
        return new Response(makeDetail({
          tender: "Tender-old",
          category: "Attribué",
          amount: "42 000.000 TND",
          winner: "Fournisseur historique",
        }));
      }
      throw new Error("Unexpected URL " + url);
    };
    const result = await syncHaicopAwardResults(
      db, new Date("2027-01-01T13:15:00Z"), fetcher, 10,
    );
    assert.deepEqual(result, {
      status: "success",
      records_processed: 0,
      total_available: 0,
      next_offset: 0,
      detail_backfill_processed: 1,
    });
    assert.equal(fetchCalls.length, 2);
    const stored = db.sqlite.prepare(
      "SELECT awardee,amount_ht,currency,detail_checked_at FROM haicop_award_results WHERE result_id='Award-old'",
    ).get();
    assert.deepEqual({ ...stored }, {
      awardee: "Fournisseur historique",
      amount_ht: "42 000.000 TND",
      currency: "TND",
      detail_checked_at: "2027-01-01T13:15:00.000Z",
    });
  } finally {
    db.sqlite.close();
  }
});

test("retries a transient network timeout while backfilling an existing HAICOP award detail", async () => {
  const db = database();
  try {
    db.sqlite.prepare(
      "INSERT INTO haicop_award_results " +
      "(result_id,tender_source_id,lot_title,tender_title,buyer,result_category,outcome,source_url,verified_at) " +
      "VALUES ('Award-retry','Tender-retry','','','Buyer','Attribué','awarded','https://www.marchespublics.gov.tn/fr/resultats/Award-retry','2026-12-01')",
    ).run();
    let detailCalls = 0;
    const fetcher = async (url) => {
      if (url.includes("/fr/resultats?")) {
        return Response.json({ authorized: true, recordsTotal: 0, recordsFiltered: 0, data: [] });
      }
      detailCalls++;
      if (detailCalls === 1) throw new Error("temporary network timeout");
      return new Response(makeDetail({
        tender: "Tender-retry",
        category: "Attribué",
        amount: "12 500.000 TND",
        winner: "Fournisseur après nouvelle tentative",
      }));
    };
    const result = await syncHaicopAwardResults(
      db, new Date("2027-01-01T14:15:00Z"), fetcher, 10,
    );
    assert.deepEqual(result, {
      status: "success",
      records_processed: 0,
      total_available: 0,
      next_offset: 0,
      detail_backfill_processed: 1,
    });
    assert.equal(detailCalls, 2);
    const stored = db.sqlite.prepare(
      "SELECT awardee,amount_ht,detail_checked_at FROM haicop_award_results WHERE result_id='Award-retry'",
    ).get();
    assert.deepEqual({ ...stored }, {
      awardee: "Fournisseur après nouvelle tentative",
      amount_ht: "12 500.000 TND",
      detail_checked_at: "2027-01-01T14:15:00.000Z",
    });
  } finally {
    db.sqlite.close();
  }
});

test("failed HAICOP detail attempts rotate to untouched records instead of starving them", async () => {
  const db = database();
  try {
    const insert = db.sqlite.prepare(
      "INSERT INTO haicop_award_results " +
      "(result_id,tender_source_id,lot_title,tender_title,buyer,result_category,outcome,publication_date,source_url,verified_at) " +
      "VALUES (?,?,?,?,?,?,?,?,?,?)",
    );
    for (let index = 1; index <= 8; index++) {
      insert.run(
        "Award-rotate-" + index,
        "Tender-rotate-" + index,
        "", "", "Buyer", "Attribué", "awarded",
        index <= 4 ? "2026-12-31 23:0" + index : "2026-12-30 12:0" + index,
        "https://www.marchespublics.gov.tn/fr/resultats/Award-rotate-" + index,
        "2026-12-31",
      );
    }

    const firstRunFailedIds = new Set();
    const firstFetcher = async (url) => {
      if (url.includes("/fr/resultats?")) {
        return Response.json({ authorized: true, recordsTotal: 0, recordsFiltered: 0, data: [] });
      }
      const id = url.split("/").pop();
      firstRunFailedIds.add(id);
      throw new Error("temporary source timeout");
    };
    const first = await syncHaicopAwardResults(
      db, new Date("2027-01-01T15:15:00Z"), firstFetcher, 10,
    );
    assert.equal(first.detail_backfill_errors, 4);
    assert.equal(firstRunFailedIds.size, 4);
    assert.equal(firstRunFailedIds.has("Award-rotate-5"), false);

    const secondRunIds = [];
    const secondFetcher = async (url) => {
      if (url.includes("/fr/resultats?")) {
        return Response.json({ authorized: true, recordsTotal: 0, recordsFiltered: 0, data: [] });
      }
      const id = url.split("/").pop();
      secondRunIds.push(id);
      const suffix = id.split("-").pop();
      return new Response(makeDetail({
        tender: "Tender-rotate-" + suffix,
        category: "Attribué",
        amount: "900.000 TND",
        winner: "Fournisseur non bloqué " + suffix,
      }));
    };
    const second = await syncHaicopAwardResults(
      db, new Date("2027-01-01T16:15:00Z"), secondFetcher, 10,
    );
    assert.equal(secondRunIds.length, 4);
    assert.deepEqual(new Set(secondRunIds), new Set([
      "Award-rotate-5", "Award-rotate-6", "Award-rotate-7", "Award-rotate-8",
    ]));
    assert.equal(second.detail_backfill_processed, 4);
    const stored = db.sqlite.prepare(
      "SELECT awardee,detail_checked_at FROM haicop_award_results WHERE result_id='Award-rotate-5'",
    ).get();
    assert.deepEqual({ ...stored }, {
      awardee: "Fournisseur non bloqué 5",
      detail_checked_at: "2027-01-01T16:15:00.000Z",
    });
  } finally {
    db.sqlite.close();
  }
});

test("new results at the top cause safe overlap without skipping older offset pages", async () => {
  const db = database();
  try {
    db.sqlite.prepare(
      "INSERT INTO haicop_award_results " +
      "(result_id,tender_source_id,lot_title,tender_title,buyer,result_category,outcome,source_url,verified_at,detail_checked_at) " +
      "VALUES ('Award-100','Tender-100','','','Buyer','Attribué','awarded','https://example.test/100','2026-12-31','2026-12-31')",
    ).run();
    const calls = [];
    const fetcher = async (url) => {
      if (url.includes("/fr/resultats?")) {
        const parsed = new URL(url);
        const start = Number(parsed.searchParams.get("start"));
        calls.push(start);
        return Response.json({
          authorized: true,
          recordsTotal: 3,
          recordsFiltered: 3,
          data: start === 0
            ? [
                { id: "Award-100", award_category: 157, lot: { TenderID: "Tender-100" } },
                { id: "Award-101", award_category: 158, lot: { TenderID: "Tender-101" } },
              ]
            : [{ id: "Award-102", lot: { TenderID: "Tender-102" } }],
        });
      }
      if (url.endsWith("Award-101")) {
        return new Response(makeDetail({ tender: "Tender-101", category: "Infructueux", reason: "No offer." }));
      }
      if (url.endsWith("Award-102")) {
        return new Response(makeDetail({ tender: "Tender-102", category: "Annulé", reason: "Cancelled." }));
      }
      throw new Error("Previously imported results should not be fetched again: " + url);
    };

    const first = await syncHaicopAwardResults(db, new Date("2026-12-31T20:00:00Z"), fetcher, 2);
    assert.equal(first.records_processed, 1);
    assert.equal(first.next_offset, 2);
    const second = await syncHaicopAwardResults(db, new Date("2026-12-31T20:05:00Z"), fetcher, 2);
    assert.equal(second.records_processed, 1);
    assert.equal(second.next_offset, 0);
    assert.deepEqual(calls, [0, 2]);
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM haicop_award_results").get().total, 3);
  } finally {
    db.sqlite.close();
  }
});
