import test from "node:test";
import assert from "node:assert/strict";
import { normalizeCanadaBuysNotice, parseCanadaBuysCsv } from "../src/canadabuys-ingestion.ts";

test("parses bilingual CanadaBuys CSV with commas, escaped quotes and embedded newlines", () => {
  const csv = '\uFEFFreferenceNumber-numeroReference,title-titre-eng,title-titre-fra,tenderClosingDate-appelOffresDateCloture,description\r\n' +
    'CB-1,"Supply, install and maintain","Fournir",2027-02-01T14:00:00.000Z,"Line one\nLine two with ""quotes"""\r\n';
  const rows = parseCanadaBuysCsv(csv);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]["referenceNumber-numeroReference"], "CB-1");
  assert.equal(rows[0].description, 'Line one\nLine two with "quotes"');
});

test("accepts the alternate official CanadaBuys closing-date header spelling", () => {
  const csv = "referenceNumber-numeroReference,title-titre-eng,tenderClosingDate-appelOffresdateCloture\\r\\n" +
    "CB-ALT,Alternate header notice,2027-02-01T14:00:00.000Z\\r\\n";
  const rows = parseCanadaBuysCsv(csv);
  assert.equal(rows.length, 1);
  const notice = normalizeCanadaBuysNotice(rows[0], new Date("2027-01-01T10:00:00Z"));
  assert.equal(notice?.source_id, "CB-ALT");
  assert.equal(notice?.status, "open");
});

test("normalizes CanadaBuys notices using official fields and the published deadline", () => {
  const notice = normalizeCanadaBuysNotice({
    "referenceNumber-numeroReference": "cb-136-81085299",
    "solicitationNumber-numeroSollicitation": "EN578-191713",
    "title-titre-eng": "RFQ for network equipment",
    "title-titre-fra": "Demande de prix pour équipements réseau",
    "publicationDate-datePublication": "2027-01-01",
    "tenderClosingDate-appelOffresDateCloture": "2027-02-01T14:00:00.000Z",
    "tenderStatus-appelOffresStatut-eng": "Open",
    "procurementCategory-categorieApprovisionnement": "*GD",
    "regionsOfDelivery-regionsLivraison-eng": "Ontario",
    "contractingEntityName-nomEntitContractante-eng": "Shared Services Canada",
    "noticeURL-URLavis-eng": "https://www.merx.com/public/solicitations/123/abstract?language=EN",
  }, new Date("2027-01-01T10:00:00Z"));
  assert.equal(notice?.source_id, "cb-136-81085299");
  assert.equal(notice?.buyer, "Shared Services Canada");
  assert.equal(notice?.category, "GD");
  assert.equal(notice?.region, "Canada · Ontario");
  assert.equal(notice?.status, "open");
  assert.equal(notice?.url, "https://www.merx.com/public/solicitations/123/abstract?language=EN");
  assert.match(notice?.summary ?? "", /EN578-191713/);
});

test("uses a CanadaBuys notice URL when no external URL exists and classifies stale Open status by deadline", () => {
  const notice = normalizeCanadaBuysNotice({
    "referenceNumber-numeroReference": "cb-123",
    "title-titre-eng": "Expired notice",
    "tenderClosingDate-appelOffresDateCloture": "2026-12-01T14:00:00.000Z",
    "tenderStatus-appelOffresStatut-eng": "Open",
  }, new Date("2027-01-01T10:00:00Z"));
  assert.equal(notice?.status, "closed");
  assert.equal(notice?.url, "https://canadabuys.canada.ca/en/tender-opportunities/tender-notice/cb-123");
});

test("rejects malformed CSV headers and records without a reference or title", () => {
  assert.throws(() => parseCanadaBuysCsv("a,b\n1,2\n"), /missing required official columns/);
  assert.equal(normalizeCanadaBuysNotice({ "referenceNumber-numeroReference": "x", "title-titre-eng": "" }), null);
});
