import test from "node:test";
import assert from "node:assert/strict";
import {
  canadaBuysFiscalYear,
  normalizeCanadaBuysAward,
  parseCanadaBuysAwardCsv,
} from "../src/canadabuys-awards-ingestion.ts";

test("parses bilingual award CSV with quoted commas, escaped quotes and embedded newlines", () => {
  const csv = '\uFEFFreferenceNumber-numeroReference,title-titre-eng,awardStatus-attributionStatut-eng,contractAwardDate-dateAttributionContrat,awardDescription-descriptionAttribution-eng\r\n' +
    'CB-AWARD-1,"Supply, install and maintain",Active,2026-12-01,"Line one\nLine two with ""quotes"""\r\n';
  const rows = parseCanadaBuysAwardCsv(csv);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]["referenceNumber-numeroReference"], "CB-AWARD-1");
  assert.equal(rows[0]["awardDescription-descriptionAttribution-eng"], 'Line one\nLine two with "quotes"');
});

test("normalizes verified active awards and preserves supplier, actual value and solicitation evidence", () => {
  const award = normalizeCanadaBuysAward({
    "referenceNumber-numeroReference": "CW2475081",
    "amendmentNumber-numeroModification": "000",
    "title-titre-eng": "Aircraft landing gear maintenance",
    "awardStatus-attributionStatut-eng": "Active",
    "contractAwardDate-dateAttributionContrat": "2026-12-01",
    "publicationDate-datePublication": "2026-12-03",
    "contractingEntityName-nomEntitContractante-eng": "Department of National Defence",
    "procurementCategory-categorieApprovisionnement": "SRV",
    "regionsOfDelivery-regionsLivraison-eng": "*Ontario",
    "supplierLegalName-nomLegalFournisseur-eng": "Example Aviation Ltd.",
    "totalContractValue-valeurTotaleContrat": "0.00",
    "contractAmount-montantContrat": "642405.00",
    "contractCurrency-contratMonnaie": "CAD",
    "solicitationNumber-numeroSollicitation": "WS5957954632",
    "contractNumber-numeroContrat": "CW2475081",
    "awardDescription-descriptionAttribution-eng": "Maintenance and repair services.",
  });
  assert.equal(award?.source_id, "CW2475081-amendment-000");
  assert.equal(award?.status, "completed");
  assert.equal(award?.buyer, "Department of National Defence");
  assert.equal(award?.region, "Canada · *Ontario");
  assert.equal(award?.published_at, "2026-12-01");
  assert.match(award?.summary ?? "", /Example Aviation Ltd\./);
  assert.match(award?.summary ?? "", /642405\.00 CAD/);
  assert.match(award?.summary ?? "", /WS5957954632/);
  assert.equal(award?.url, "https://canadabuys.canada.ca/en/tender-opportunities/award-notice/CW2475081");
});

test("classifies cancelled awards as closed and expired awards as completed", () => {
  const base = {
    "referenceNumber-numeroReference": "CB-1",
    "title-titre-eng": "Award notice",
    "contractAwardDate-dateAttributionContrat": "2026-01-01",
  };
  assert.equal(normalizeCanadaBuysAward({...base, "awardStatus-attributionStatut-eng":"Cancelled"})?.status, "closed");
  assert.equal(normalizeCanadaBuysAward({...base, "awardStatus-attributionStatut-eng":"Expired"})?.status, "completed");
  assert.equal(normalizeCanadaBuysAward({...base, "awardStatus-attributionStatut-eng":"Unknown"}), null);
});

test("calculates the government fiscal year at the April boundary", () => {
  assert.equal(canadaBuysFiscalYear(new Date("2027-01-01T00:00:00Z")), "2026-2027");
  assert.equal(canadaBuysFiscalYear(new Date("2027-03-31T23:59:59Z")), "2026-2027");
  assert.equal(canadaBuysFiscalYear(new Date("2027-04-01T00:00:00Z")), "2027-2028");
});

test("rejects a malformed award CSV schema", () => {
  assert.throws(() => parseCanadaBuysAwardCsv("id,title\n1,test\n"), /missing required official columns/);
});
