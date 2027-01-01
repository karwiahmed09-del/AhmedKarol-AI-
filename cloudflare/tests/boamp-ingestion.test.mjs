import test from "node:test";
import assert from "node:assert/strict";
import { normalizeBoampNotice } from "../src/boamp-ingestion.ts";

test("normalizes a BOAMP open notice using the official ID and notice URL", () => {
  const notice = normalizeBoampNotice({
    idweb: "26-124092",
    objet: "Prestations d'études sociales",
    nomacheteur: "Ville de Saint-Nazaire",
    dateparution: "2026-12-24",
    datelimitereponse: "2027-02-05T11:00:00+01:00",
    nature: "APPEL_OFFRE",
    nature_libelle: "Avis de marché",
    type_marche_facette: ["Services"],
    code_departement: ["44"],
    url_avis: "https://www.boamp.fr/pages/avis/?q=idweb:26-124092",
  }, new Date("2027-01-01T10:00:00Z"));
  assert.equal(notice?.source_id, "26-124092");
  assert.equal(notice?.buyer, "Ville de Saint-Nazaire");
  assert.equal(notice?.status, "open");
  assert.match(notice?.url ?? "", /^https:\/\/www\.boamp\.fr\//);
});

test("classifies BOAMP awards, cancellations, expired and ambiguous deadlines conservatively", () => {
  const now = new Date("2027-01-01T10:00:00Z");
  const normalize = (id, nature, label, deadline) => normalizeBoampNotice({
    idweb: id,
    objet: "Marché " + id,
    nature,
    nature_libelle: label,
    datelimitereponse: deadline,
  }, now);
  assert.equal(normalize("award-1", "ATTRIBUTION", "Résultat de marché", "")?.status, "completed");
  assert.equal(normalize("cancel-1", "ANNULATION", "Avis d'annulation", "2027-02-01")?.status, "closed");
  assert.equal(normalize("expired-1", "APPEL_OFFRE", "Avis de marché", "2026-12-01")?.status, "closed");
  assert.equal(normalize("unknown-1", "APPEL_OFFRE", "Avis de marché", "")?.status, "review_required");
  assert.equal(normalize("date-only-1", "APPEL_OFFRE", "Avis de marché", "2027-01-01")?.status, "open");
});

test("rejects records without a stable ID or title", () => {
  assert.equal(normalizeBoampNotice({ idweb: "x", objet: "" }), null);
  assert.equal(normalizeBoampNotice({ objet: "Missing ID" }), null);
});


test("processes ten BOAMP pages per daily cycle so the rolling 30-day window can keep up", async () => {
  const offsets = [];
  const stateUpdates = [];
  const batchSizes = [];
  const db = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async run() {
              if (sql.includes("UPDATE global_source_sync_state SET cursor=")) {
                stateUpdates.push({ sql, values });
              }
              return { meta: { changes: 1 } };
            },
            async first() {
              if (sql.startsWith("SELECT cursor,page_number")) {
                return { cursor: null, page_number: 1, window_start: null, window_end: null };
              }
              return null;
            },
          };
        },
        async first() { return null; },
      };
    },
    async batch(statements) {
      batchSizes.push(statements.length);
      return [];
    },
  };
  const { syncBoampOpportunities } = await import("../src/boamp-ingestion.ts");
  const result = await syncBoampOpportunities(
    db,
    new Date("2027-01-01T04:00:00.000Z"),
    async (url) => {
      const request = new URL(url);
      offsets.push(request.searchParams.get("offset"));
      return new Response(JSON.stringify({
        total_count: 9_397,
        results: Array.from({ length: 100 }, (_, index) => ({
          idweb: "26-" + String(offsets.length * 100 + index + 1),
          objet: "BOAMP procurement notice " + (offsets.length * 100 + index + 1),
          dateparution: "2026-12-31",
          datelimitereponse: "2027-02-01T12:00:00+00:00",
          nature: "APPEL_OFFRE",
          nature_libelle: "Avis de marché",
        })),
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  );

  assert.deepEqual(offsets, ["0", "100", "200", "300", "400", "500", "600", "700", "800", "900"]);
  assert.deepEqual(batchSizes, Array(10).fill(100));
  assert.equal(result.status, "partial");
  assert.equal(result.pages_processed, 10);
  assert.equal(result.notices_processed, 1_000);
  assert.equal(result.cycle_completed, false);
  assert.equal(stateUpdates.at(-1)?.values[0], "1000");
  assert.equal(stateUpdates.at(-1)?.values[1], 11);
});
