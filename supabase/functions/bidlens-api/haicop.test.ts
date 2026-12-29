import {
  buildHaicopDataTablesParams,
  mapHaicopTender,
  normalizeHaicopDateTime,
} from "./haicop.ts";

function assertEquals(actual: unknown, expected: unknown, label: string) {
  if (actual !== expected) {
    throw new Error(label + ": expected " + String(expected) + ", got " + String(actual));
  }
}

Deno.test("normalizes HAICOP local timestamps to Tunisia UTC+01", () => {
  assertEquals(
    normalizeHaicopDateTime("2027-02-16 10:00:00", true),
    "2027-02-16T10:00:00+01:00",
    "datetime",
  );
  assertEquals(
    normalizeHaicopDateTime("16-02-2027", true),
    "2027-02-16T23:59:59+01:00",
    "date-only deadline",
  );
});

Deno.test("maps a current HAICOP notice to an open opportunity", () => {
  const item = mapHaicopTender({
    id: "Tender-105437",
    title_fr: "Public works notice",
    tenderPeriod_endDate: "2027-02-16 10:00:00",
    publication_date: "2026-12-29 20:56:03",
    procuringEntityID: "ORG-88849",
    organization: { name_fr: "Société Tunisienne des Marchés de Gros" },
    plan: { planID: "P2026-151653", reservedSME: false },
  }, Date.parse("2026-12-29T12:00:00Z"));
  if (!item) throw new Error("Expected a mapped opportunity");
  assertEquals(item.source, "HAICOP", "source");
  assertEquals(item.source_id, "Tender-105437", "source id");
  assertEquals(item.buyer, "Société Tunisienne des Marchés de Gros", "buyer");
  assertEquals(item.region, "Tunisia", "country region");
  assertEquals(item.status, "open", "status");
  assertEquals(item.deadline, "2027-02-16T10:00:00+01:00", "deadline");
  assertEquals(item.url, "https://www.marchespublics.gov.tn/fr/appels-doffres/Tender-105437", "source URL");
});

Deno.test("marks expired and undated HAICOP notices safely", () => {
  const now = Date.parse("2026-12-29T12:00:00Z");
  const expired = mapHaicopTender({ id: "Tender-old", title_fr: "Expired", tenderPeriod_endDate: "2026-12-01 10:00:00" }, now);
  const undated = mapHaicopTender({ id: "Tender-unknown", title_fr: "Unknown deadline" }, now);
  assertEquals(expired?.status, "closed", "expired status");
  assertEquals(undated?.status, "review_required", "missing deadline status");
  assertEquals(mapHaicopTender({ id: "missing-title" }, now), null, "missing title is skipped");
});

Deno.test("builds the official HAICOP DataTables pagination request", () => {
  const params = buildHaicopDataTablesParams({
    publicationDateFrom: "22-12-2026",
    publicationDateTo: "29-12-2026",
    start: 100,
    length: 100,
    draw: 2,
    cacheBust: 123,
  });
  assertEquals(params.get("publication_date_from"), "22-12-2026", "date from");
  assertEquals(params.get("publication_date_to"), "29-12-2026", "date to");
  assertEquals(params.get("start"), "100", "offset");
  assertEquals(params.get("length"), "100", "page size");
  assertEquals(params.get("columns[1][data]"), "organization.name_fr", "buyer column");
  assertEquals(params.get("search[regex]"), "false", "search regex");
});
