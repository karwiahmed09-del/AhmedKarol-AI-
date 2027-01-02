import test from "node:test";
import assert from "node:assert/strict";
import { normalizeTunepsOpportunity, syncTunepsOpportunities } from "../src/tuneps-ingestion.ts";

function notice(id, overrides = {}) {
  const n = String(id).padStart(5, "0");
  return {
    epBidMasterId: id,
    bidNo: "202701" + n,
    bidModSeq: "00",
    bidNmFr: "Fourniture de matériel &amp; équipements",
    bidNmEn: "Supply of equipment",
    bidNmAr: "اقتناء معدات",
    bidInstNm: "Ministère de l'Education",
    publicDt: "2026-12-31 19:27:45.833151",
    bdRecvEndDt: "2027-01-31 10:00:00.0",
    publicYn: "Y",
    pbkStrFr: "Fourniture de biens",
    executionPlaceStrFr: "TUNIS",
    staffNm: "Must not be stored",
    encCert: "encrypted-certificate-payload",
    ...overrides,
  };
}

function mockDatabase(initialState = {}) {
  const batches = [];
  const state = {
    cursor: null,
    page_number: 1,
    window_start: null,
    window_end: null,
    lock_until: null,
    last_started_at: null,
    last_status: "never",
    last_error: null,
    ...initialState,
  };
  return {
    batches,
    state,
    prepare(sql) {
      return {
        bind(...values) {
          return {
            sql,
            values,
            async first() { return { ...state }; },
            async run() {
              if (sql.includes("SET lock_until = ?, last_started_at = ?")) {
                if (state.lock_until && state.lock_until >= values[3]) return { meta: { changes: 0 } };
                state.lock_until = values[0];
                state.last_started_at = values[1];
                return { meta: { changes: 1 } };
              }
              if (sql.includes("SET cursor = ?, page_number = ?")) {
                state.cursor = values[0];
                state.page_number = values[1];
                state.window_start = values[2];
                state.window_end = values[3];
                state.lock_until = sql.includes("lock_until = ?") ? values[4] : null;
                return { meta: { changes: 1 } };
              }
              if (sql.includes("SET cursor = NULL, page_number = 1")) {
                state.cursor = null;
                state.page_number = 1;
                state.window_start = null;
                state.window_end = null;
                state.last_status = "success";
                state.last_imported = values[1];
                state.lock_until = null;
                return { meta: { changes: 1 } };
              }
              if (sql.includes("SET last_finished_at = ?, last_status = 'error'")) {
                state.last_status = "error";
                state.last_error = values[1];
                state.lock_until = null;
                return { meta: { changes: 1 } };
              }
              if (sql.includes("SET lock_until = NULL")) {
                state.lock_until = null;
                return { meta: { changes: 1 } };
              }
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
    async batch(statements) {
      batches.push(statements);
      return [];
    },
  };
}

test("normalizes a public TUNEPS notice without retaining staff names or encrypted certificate fields", () => {
  const result = normalizeTunepsOpportunity(notice(136077), new Date("2027-01-01T12:00:00Z"));
  assert.equal(result?.source, "TUNEPS");
  assert.equal(result?.source_id, "136077");
  assert.equal(result?.title, "Fourniture de matériel & équipements");
  assert.equal(result?.buyer, "Ministère de l'Education");
  assert.equal(result?.category, "Fourniture de biens");
  assert.equal(result?.region, "TUNIS");
  assert.equal(result?.published_at, "2026-12-31T18:27:45.833Z");
  assert.equal(result?.deadline, "2027-01-31T09:00:00.000Z");
  assert.equal(result?.status, "open");
  assert.equal(result?.url, "https://www.tuneps.tn/portail/offres/details/136077/202701136077");
  assert.doesNotMatch(result?.summary ?? "", /Must not be stored|encrypted-certificate/);
});

test("decodes one HTML entity layer without turning escaped markup into markup", () => {
  const result = normalizeTunepsOpportunity(notice(136078, {
    bidNmFr: "Texte &amp;lt;script&amp;gt; non interprété",
  }));
  assert.equal(result?.title, "Texte &lt;script&gt; non interprété");
});

test("classifies expired or unpublished TUNEPS notices conservatively", () => {
  const now = new Date("2027-02-01T12:00:00Z");
  const expired = normalizeTunepsOpportunity(notice(1, {
    bdRecvEndDt: "2027-01-31 10:00:00.0",
  }), now);
  const unpublished = normalizeTunepsOpportunity(notice(2, {
    publicYn: "N",
  }), now);
  const missingDeadline = normalizeTunepsOpportunity(notice(3, {
    bdRecvEndDt: null,
  }), now);
  assert.equal(expired?.status, "closed");
  assert.equal(unpublished?.status, "review_required");
  assert.equal(missingDeadline?.status, "review_required");
});

test("accepts TUNEPS procurement numbers with variable numeric lengths", () => {
  const result = normalizeTunepsOpportunity(notice(6, { bidNo: "202701123456" }));
  assert.equal(result?.status, "open");
  assert.equal(result?.url, "https://www.tuneps.tn/portail/offres/details/6/202701123456");
});

test("rejects malformed TUNEPS notice identifiers", () => {
  assert.equal(normalizeTunepsOpportunity(notice(4, { epBidMasterId: "bad" })), null);
  assert.equal(normalizeTunepsOpportunity(notice(5, { bidNo: "123" })), null);
});

test("fetches the newest TUNEPS pages with the public date-window POST contract", async () => {
  const db = mockDatabase();
  const requests = [];
  const result = await syncTunepsOpportunities(
    db,
    new Date("2027-01-01T12:00:00.000Z"),
    async (url, init) => {
      const payload = JSON.parse(init?.body ?? "{}");
      requests.push({ url, method: init?.method, payload });
      const offset = payload.pagination.offSet;
      const count = offset === 100 ? 20 : 50;
      const data = Array.from({ length: count }, (_, i) => notice(offset + i + 1));
      return Response.json({ code: "200", payload: { total: 120, data } });
    },
  );

  assert.equal(requests.length, 3);
  assert.ok(requests.every((request) => request.url === "https://www.tuneps.tn/api2/portail/bid/master/data"));
  assert.ok(requests.every((request) => request.method === "POST"));
  assert.deepEqual(requests.map((request) => request.payload.pagination.offSet), [0, 50, 100]);
  assert.ok(requests.every((request) => request.payload.pagination.limit === 50));
  assert.deepEqual(requests[0].payload.dataSearch, [
    { key: "publicDt", value: "2026-12-25", specificSearch: ">" },
    { key: "publicDt", value: "2027-01-01", specificSearch: "<" },
  ]);
  assert.deepEqual(requests[0].payload.sort, { nameCol: "publicDt", direction: "DESC nulls last" });
  assert.equal(result.status, "success");
  assert.equal(result.pages_processed, 3);
  assert.equal(result.notices_processed, 120);
  assert.equal(result.latest_window_complete, true);
  assert.equal(db.batches.length, 3);
  assert.equal(db.batches.reduce((total, batch) => total + batch.length, 0), 120);
  assert.ok(db.batches.every((batch) => batch.every((statement) => statement.values[0] === "TUNEPS")));
});

test("continues TUNEPS pagination without gaps when the API caps pages below 50", async () => {
  const db = mockDatabase();
  const offsets = [];
  const result = await syncTunepsOpportunities(
    db,
    new Date("2027-01-01T12:00:00.000Z"),
    async (_url, init) => {
      const payload = JSON.parse(init?.body ?? "{}");
      offsets.push(payload.pagination.offSet);
      const data = Array.from({ length: 10 }, (_, i) => notice(payload.pagination.offSet + i + 1));
      return Response.json({ code: "200", payload: { total: 100, data } });
    },
  );
  assert.deepEqual(offsets, [0, 10, 20]);
  assert.equal(result.pages_processed, 3);
  assert.equal(result.notices_processed, 30);
  assert.equal(result.latest_window_complete, false);
});

test("marks the TUNEPS latest window partial when more than three pages exist", async () => {
  const db = mockDatabase();
  const result = await syncTunepsOpportunities(
    db,
    new Date("2027-01-01T12:00:00.000Z"),
    async (_url, init) => {
      const offset = JSON.parse(init?.body ?? "{}").pagination.offSet;
      const data = Array.from({ length: 50 }, (_, i) => notice(offset + i + 1));
      return Response.json({ code: "200", payload: { total: 400, data } });
    },
  );
  assert.equal(result.status, "partial");
  assert.equal(result.pages_processed, 3);
  assert.equal(result.notices_processed, 150);
  assert.equal(result.latest_window_complete, false);
});

test("handles an empty TUNEPS publication window as a completed cycle", async () => {
  const db = mockDatabase();
  const result = await syncTunepsOpportunities(
    db,
    new Date("2027-01-01T12:00:00.000Z"),
    async () => Response.json({ code: "200", payload: { total: 0, data: [] } }),
  );
  assert.equal(result.status, "success");
  assert.equal(result.pages_processed, 1);
  assert.equal(result.notices_processed, 0);
  assert.equal(result.latest_window_complete, true);
  assert.equal(db.batches.length, 0);
});

test("retries a temporarily empty TUNEPS page at the same offset", async () => {
  const db = mockDatabase();
  const offsets = [];
  const callsByOffset = new Map();
  const result = await syncTunepsOpportunities(
    db,
    new Date("2027-01-01T12:00:00.000Z"),
    async (_url, init) => {
      const offset = JSON.parse(init?.body ?? "{}").pagination.offSet;
      offsets.push(offset);
      const count = callsByOffset.get(offset) ?? 0;
      callsByOffset.set(offset, count + 1);
      if (offset === 0 && count === 0) {
        return Response.json({ code: "200", payload: { total: 60, data: [] } });
      }
      const length = offset === 0 ? 50 : 10;
      return Response.json({
        code: "200",
        payload: { total: 60, data: Array.from({ length }, (_, index) => notice(offset + index + 1)) },
      });
    },
  );
  assert.deepEqual(offsets, [0, 0, 50]);
  assert.equal(result.status, "success");
  assert.equal(result.pages_processed, 2);
  assert.equal(result.notices_processed, 60);
  assert.equal(db.state.cursor, null);
});

test("restarts a resumed TUNEPS window when its advertised total shrinks below the saved offset", async () => {
  const db = mockDatabase({
    cursor: "50",
    page_number: 2,
    window_start: "2026-12-25",
    window_end: "2027-01-01",
  });
  const offsets = [];
  const result = await syncTunepsOpportunities(
    db,
    new Date("2027-01-02T12:00:00.000Z"),
    async (_url, init) => {
      const offset = JSON.parse(init?.body ?? "{}").pagination.offSet;
      offsets.push(offset);
      return Response.json({
        code: "200",
        payload: {
          total: 40,
          data: offset === 0 ? Array.from({ length: 40 }, (_, index) => notice(index + 1)) : [],
        },
      });
    },
  );
  assert.deepEqual(offsets, [50, 0]);
  assert.equal(result.status, "success");
  assert.equal(result.notices_processed, 40);
  assert.equal(result.latest_window_complete, true);
  assert.equal(db.state.cursor, null);
});

test("keeps the TUNEPS cursor unchanged when an empty page remains empty after retries", async () => {
  const db = mockDatabase({
    cursor: "50",
    page_number: 2,
    window_start: "2026-12-25",
    window_end: "2027-01-01",
  });
  const offsets = [];
  await assert.rejects(
    syncTunepsOpportunities(
      db,
      new Date("2027-01-02T12:00:00.000Z"),
      async (_url, init) => {
        offsets.push(JSON.parse(init?.body ?? "{}").pagination.offSet);
        return Response.json({ code: "200", payload: { total: 100, data: [] } });
      },
    ),
    /after retries before the saved offset/,
  );
  assert.deepEqual(offsets, [50, 50, 50]);
  assert.equal(db.state.cursor, "50");
  assert.equal(db.state.window_start, "2026-12-25");
  assert.equal(db.state.window_end, "2027-01-01");
  assert.equal(db.state.last_status, "error");
});

test("rejects invalid TUNEPS API payloads rather than marking a source complete", async () => {
  await assert.rejects(
    syncTunepsOpportunities(mockDatabase(), new Date("2027-01-01T12:00:00Z"), async () =>
      Response.json({ code: "500", payload: { total: "unknown", data: {} } })),
    /TUNEPS API request failed/,
  );
});


test("persists a fixed TUNEPS date window and resumes the next offset on the following run", async () => {
  const db = mockDatabase();
  const requestedOffsets = [];
  const firstRun = await syncTunepsOpportunities(
    db,
    new Date("2027-01-01T12:00:00.000Z"),
    async (_url, init) => {
      const payload = JSON.parse(init?.body ?? "{}");
      requestedOffsets.push(payload.pagination.offSet);
      return Response.json({
        code: "200",
        payload: {
          total: 400,
          data: Array.from({ length: 50 }, (_, index) => notice(payload.pagination.offSet + index + 1)),
        },
      });
    },
  );

  assert.equal(firstRun.status, "partial");
  assert.equal(firstRun.pages_processed, 3);
  assert.equal(firstRun.notices_processed, 150);
  assert.equal(db.state.cursor, "150");
  assert.equal(db.state.window_start, "2026-12-25");
  assert.equal(db.state.window_end, "2027-01-01");
  assert.deepEqual(requestedOffsets, [0, 50, 100]);

  const nextOffsets = [];
  const secondRun = await syncTunepsOpportunities(
    db,
    new Date("2027-01-02T12:00:00.000Z"),
    async (_url, init) => {
      const payload = JSON.parse(init?.body ?? "{}");
      nextOffsets.push(payload.pagination.offSet);
      assert.equal(payload.dataSearch[0].value, "2026-12-25");
      assert.equal(payload.dataSearch[1].value, "2027-01-01");
      return Response.json({
        code: "200",
        payload: {
          total: 400,
          data: Array.from({ length: 50 }, (_, index) => notice(payload.pagination.offSet + index + 1)),
        },
      });
    },
  );

  assert.equal(secondRun.status, "partial");
  assert.deepEqual(nextOffsets, [150, 200, 250]);
  assert.equal(db.state.cursor, "300");
  assert.equal(db.state.window_start, "2026-12-25");
  assert.equal(db.state.window_end, "2027-01-01");
});

test("clears TUNEPS pagination only after the fixed window reaches its total", async () => {
  const db = mockDatabase({
    cursor: "100",
    page_number: 3,
    window_start: "2026-12-25",
    window_end: "2027-01-01",
  });
  const offsets = [];
  const result = await syncTunepsOpportunities(
    db,
    new Date("2027-01-02T12:00:00.000Z"),
    async (_url, init) => {
      const payload = JSON.parse(init?.body ?? "{}");
      offsets.push(payload.pagination.offSet);
      return Response.json({
        code: "200",
        payload: {
          total: 150,
          data: Array.from({ length: 50 }, (_, index) => notice(payload.pagination.offSet + index + 1)),
        },
      });
    },
  );
  assert.equal(result.status, "success");
  assert.equal(result.latest_window_complete, true);
  assert.deepEqual(offsets, [100]);
  assert.equal(db.state.cursor, null);
  assert.equal(db.state.window_start, null);
  assert.equal(db.state.window_end, null);
});

test("preserves the saved TUNEPS cursor when an upstream request fails", async () => {
  const db = mockDatabase({
    cursor: "150",
    page_number: 4,
    window_start: "2026-12-25",
    window_end: "2027-01-01",
  });
  await assert.rejects(
    syncTunepsOpportunities(
      db,
      new Date("2027-01-02T12:00:00.000Z"),
      async () => new Response("temporary outage", { status: 503 }),
    ),
    /TUNEPS API request failed/,
  );
  assert.equal(db.state.cursor, "150");
  assert.equal(db.state.window_start, "2026-12-25");
  assert.equal(db.state.window_end, "2027-01-01");
  assert.equal(db.state.last_status, "error");
  assert.equal(db.state.lock_until, null);
});

test("does not start a second TUNEPS cycle while the source lock is active", async () => {
  const db = mockDatabase({ lock_until: "2027-01-02T12:08:00.000Z" });
  let called = false;
  const result = await syncTunepsOpportunities(
    db,
    new Date("2027-01-02T12:00:00.000Z"),
    async () => {
      called = true;
      return Response.json({ code: "200", payload: { total: 0, data: [] } });
    },
  );
  assert.equal(result.status, "locked");
  assert.equal(called, false);
});