import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldBankDate, normalizeWorldBankNotice } from "../src/worldbank-ingestion.ts";

test("normalizes World Bank API date formats", () => {
  assert.equal(normalizeWorldBankDate("29-Dec-2026"), "2026-12-29");
  assert.equal(normalizeWorldBankDate("2026-12-29T00:00:00Z"), "2026-12-29");
  assert.equal(normalizeWorldBankDate("not-a-date"), "");
});

test("classifies an invitation with a future deadline as open", () => {
  const result = normalizeWorldBankNotice({
    id: "OP00000123",
    notice_type: "Invitation for Bids",
    noticedate: "29-Dec-2026",
    submission_deadline_date: "15-Jan-2027",
    bid_description: "Supply of medical equipment",
    procurement_group_desc: "Goods",
    project_ctry_code: "TUN",
    url: "https://projects.worldbank.org/en/projects-operations/procurement-detail/OP00000123",
  }, new Date("2026-12-29T12:00:00Z"));
  assert.equal(result?.source, "WORLDBANK");
  assert.equal(result?.source_id, "OP00000123");
  assert.equal(result?.status, "open");
  assert.equal(result?.region, "TUN");
  assert.equal(result?.title, "Supply of medical equipment");
});

test("classifies expired, award, and ambiguous notices safely", () => {
  const now = new Date("2026-12-29T12:00:00Z");
  const expired = normalizeWorldBankNotice({ id: "OP00000001", notice_type: "Invitation for Bids", noticedate: "29-Dec-2026", submission_deadline_date: "28-Dec-2026" }, now);
  const award = normalizeWorldBankNotice({ id: "OP00000002", notice_type: "Contract Award", noticedate: "29-Dec-2026" }, now);
  const ambiguous = normalizeWorldBankNotice({ id: "OP00000003", notice_type: "General Procurement Notice", noticedate: "29-Dec-2026" }, now);
  const cancelledAward = normalizeWorldBankNotice({ id: "OP00000004", notice_type: "Contract Award", notice_status: "Cancelled", noticedate: "29-Dec-2026" }, now);
  assert.equal(expired?.status, "closed");
  assert.equal(award?.status, "completed");
  assert.equal(ambiguous?.status, "review_required");
  assert.equal(cancelledAward?.status, "closed");
});

test("rejects invalid identifiers and unsafe source URLs", () => {
  const invalid = normalizeWorldBankNotice({ id: "not-numeric", noticedate: "29-Dec-2026" });
  const result = normalizeWorldBankNotice({
    id: "OP00000007", notice_type: "Invitation for Bids", noticedate: "29-Dec-2026",
    submission_deadline_date: "30-Dec-2026", url: "http://evil.example/path",
  }, new Date("2026-12-29T00:00:00Z"));
  assert.equal(invalid, null);
  assert.equal(result?.url, "https://projects.worldbank.org/en/projects-operations/procurement-detail/OP00000007");
});

test("sync fetches the official newest-first World Bank procurement feed", async () => {
  const calls = [];
  const db = {
    prepare(sql) {
      return {
        async first() { return { sync_date: "2026-12-28", next_offset: 0 }; },
        bind(...values) {
          return {
            async run() { calls.push({ sql, values }); return { meta: { changes: 1 } }; },
            async first() { return { sync_date: "2026-12-28", next_offset: 0 }; },
          };
        },
      };
    },
    async batch(statements) { calls.push({ batch: statements.length }); return []; },
  };
  let requested;
  const result = await (await import("../src/worldbank-ingestion.ts")).syncWorldBankOpportunities(
    db,
    new Date("2026-12-29T04:00:00.000Z"),
    async (url) => {
      requested = new URL(url);
      return new Response(JSON.stringify({ total: 1, procnotices: [{
        id: "OP00000987",
        url: "https://projects.worldbank.org/en/projects-operations/procurement-detail/OP00000987",
        notice_type: "Invitation for Bids",
        noticedate: "28-Dec-2026",
        bid_description: "Supply of laboratory equipment",
        submission_deadline_date: "15-Jan-2027",
        project_ctry_code: "TUN",
      }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  );
  assert.equal(requested?.hostname, "search.worldbank.org");
  assert.equal(requested?.searchParams.get("format"), "json");
  assert.equal(requested?.searchParams.get("rows"), "100");
  assert.ok(["Invitation for Bids", "Request for Expression of Interest", "Invitation for Prequalification", "General Procurement Notice", "Contract Award"].includes(requested?.searchParams.get("notice_type_exact")));
  assert.equal(requested?.searchParams.get("srt"), "noticedate");
  assert.equal(requested?.searchParams.get("order"), "desc");
  assert.equal(result.status, "success");
  assert.equal(result.pages_processed, 5);
  assert.equal(result.notices_processed, 1);
  assert.equal(result.date_completed, true);
  assert.equal(calls.some(call => call.batch === 1), true);
});


test("imports a full 100-row page for each World Bank notice category", async () => {
  let nextId = 0;
  let batchSize = 0;
  const db = {
    prepare() {
      return {
        async first() { return { next_offset: 0 }; },
        bind() {
          return {
            async run() { return { meta: { changes: 1 } }; },
          };
        },
      };
    },
    async batch(statements) {
      batchSize = statements.length;
      return [];
    },
  };
  const result = await (await import("../src/worldbank-ingestion.ts")).syncWorldBankOpportunities(
    db,
    new Date("2027-01-01T04:00:00.000Z"),
    async (url) => {
      const noticeType = new URL(url).searchParams.get("notice_type_exact");
      return new Response(JSON.stringify({
        total: 100,
        procnotices: Array.from({ length: 100 }, () => ({
          id: "OP" + String(++nextId).padStart(8, "0"),
          notice_type: noticeType,
          noticedate: "31-Dec-2026",
          submission_deadline_date: "15-Jan-2027",
        })),
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  );
  assert.equal(result.status, "success");
  assert.equal(result.pages_processed, 5);
  assert.equal(result.notices_processed, 500);
  assert.equal(batchSize, 500);
});


test("continues World Bank pagination and does not mark a partial cycle complete", async () => {
  const calls = [];
  let stateUpdate;
  const db = {
    prepare(sql) {
      return {
        async first() { return { next_offset: 100 }; },
        bind(...values) {
          return {
            async run() {
              if (sql.includes("UPDATE worldbank_sync_state SET sync_date")) stateUpdate = { sql, values };
              return { meta: { changes: 1 } };
            },
            async first() { return { next_offset: 25 }; },
          };
        },
      };
    },
    async batch(statements) { calls.push({ batch: statements.length }); return []; },
  };
  const result = await (await import("../src/worldbank-ingestion.ts")).syncWorldBankOpportunities(
    db,
    new Date("2026-12-30T04:00:00.000Z"),
    async (url) => {
      const endpoint = new URL(url);
      calls.push({ type: endpoint.searchParams.get("notice_type_exact"), offset: endpoint.searchParams.get("os") });
      return new Response(JSON.stringify({
        total: 250,
        procnotices: [{
          id: "OP00000" + String(100 + Number(endpoint.searchParams.get("os")) + calls.length).slice(-3),
          notice_type: endpoint.searchParams.get("notice_type_exact"),
          noticedate: "29-Dec-2026",
          submission_deadline_date: "15-Jan-2027",
        }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  );
  const offsets = calls.filter((call) => call.type).map((call) => call.offset);
  assert.equal(offsets.length, 10);
  assert.equal(offsets.filter((offset) => offset === "0").length, 5);
  assert.equal(offsets.filter((offset) => offset === "100").length, 5);
  assert.equal(result.status, "partial");
  assert.equal(result.date_completed, false);
  assert.equal(result.pages_processed, 10);
  assert.equal(stateUpdate.values[1], 200);
  assert.equal(stateUpdate.values[3], "partial");
});

test("resets the World Bank cursor only after the final page is reached", async () => {
  let stateUpdate;
  const db = {
    prepare(sql) {
      return {
        async first() { return { next_offset: 100 }; },
        bind(...values) {
          return {
            async run() {
              if (sql.includes("UPDATE worldbank_sync_state SET sync_date")) stateUpdate = { sql, values };
              return { meta: { changes: 1 } };
            },
            async first() { return { next_offset: 25 }; },
          };
        },
      };
    },
    async batch() { return []; },
  };
  const result = await (await import("../src/worldbank-ingestion.ts")).syncWorldBankOpportunities(
    db,
    new Date("2026-12-31T04:00:00.000Z"),
    async () => new Response(JSON.stringify({
      total: 105,
      procnotices: Array.from({ length: 5 }, (_, index) => ({
        id: "OP00001" + String(index).padStart(2, "0"),
        notice_type: "Invitation for Bids",
        noticedate: "30-Dec-2026",
        submission_deadline_date: "15-Jan-2027",
      })),
    }), { status: 200, headers: { "Content-Type": "application/json" } }),
  );
  assert.equal(result.status, "success");
  assert.equal(result.date_completed, true);
  assert.equal(stateUpdate.values[1], 0);
  assert.equal(stateUpdate.values[3], "success");
});


test("does not mark a malformed successful HTTP response as a completed source cycle", async () => {
  const updates = [];
  const db = {
    prepare(sql) {
      return {
        async first() { return { next_offset: 0 }; },
        bind(...values) {
          return {
            async run() {
              if (sql.includes("UPDATE worldbank_sync_state")) updates.push({ sql, values });
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
    async batch() { return []; },
  };
  await assert.rejects(
    () => import("../src/worldbank-ingestion.ts").then(({ syncWorldBankOpportunities }) =>
      syncWorldBankOpportunities(
        db,
        new Date("2027-01-01T04:00:00.000Z"),
        async () => new Response(JSON.stringify({ error: "upstream maintenance" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    ),
    /missing procurement notices/,
  );
  const failure = updates.find((item) => item.sql.includes("last_status = 'error'"));
  assert.ok(failure);
  assert.match(failure.values[1], /^World Bank API response missing procurement notices for /);
});
