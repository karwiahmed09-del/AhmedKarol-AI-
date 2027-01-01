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

test("normalizes a real official award row and preserves supplier, actual value and solicitation evidence", () => {
  const award = normalizeCanadaBuysAward({
    "referenceNumber-numeroReference": "MX-444148990616",
    "amendmentNumber-numeroModification": "000",
    "title-titre-eng": "Outplacement Career Transition Services",
    "awardStatus-attributionStatut-eng": "Active",
    "contractAwardDate-dateAttributionContrat": "2026-09-01",
    "publicationDate-datePublication": "2026-09-02",
    "contractingEntityName-nomEntitContractante-eng": "Export Development Canada - EDC",
    "procurementCategory-categorieApprovisionnement": "*SRV",
    "supplierLegalName-nomLegalFournisseur-eng": "Lee Hecht Harrison Knightsbridge Corp.",
    "totalContractValue-valeurTotaleContrat": "0.00",
    "contractAmount-montantContrat": "500000.00",
    "contractCurrency-contratMonnaie": "CAD",
    "solicitationNumber-numeroSollicitation": "26-004",
    "awardDescription-descriptionAttribution-eng": "Provision of bilingual Outplacement Career Transition Services.",
  });
  assert.equal(award?.source_id, "MX-444148990616-amendment-000");
  assert.equal(award?.status, "completed");
  assert.equal(award?.buyer, "Export Development Canada - EDC");
  assert.equal(award?.category, "SRV");
  assert.equal(award?.region, "Canada");
  assert.equal(award?.published_at, "2026-09-02");
  assert.match(award?.summary ?? "", /Lee Hecht Harrison Knightsbridge Corp\./);
  assert.match(award?.summary ?? "", /500000\.00 CAD/);
  assert.match(award?.summary ?? "", /26-004/);
  assert.equal(award?.awardee, "Lee Hecht Harrison Knightsbridge Corp.");
  assert.equal(award?.award_amount, "500000.00");
  assert.equal(award?.award_currency, "CAD");
  assert.equal(award?.url, "https://canadabuys.canada.ca/en/tender-opportunities/award-notice/MX-444148990616");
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


test("does not persist a zero contract value when no positive award amount is published", () => {
  const award = normalizeCanadaBuysAward({
    "referenceNumber-numeroReference": "CB-ZERO",
    "title-titre-eng": "Award with no disclosed value",
    "awardStatus-attributionStatut-eng": "Active",
    "contractAwardDate-dateAttributionContrat": "2026-12-01",
    "totalContractValue-valeurTotaleContrat": "0.00",
    "contractAmount-montantContrat": "0.00",
    "contractCurrency-contratMonnaie": "CAD",
  });
  assert.equal(award?.award_amount, "");
  assert.equal(award?.award_currency, "");
  assert.doesNotMatch(award?.summary ?? "", /Published contract value:/);
});

test("writes CanadaBuys award supplier and amount into dedicated D1 columns", async () => {
  const writes = [];
  const db = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async run() { return { meta: { changes: 1 } }; },
            sql,
            values,
          };
        },
      };
    },
    async batch(statements) {
      for (const statement of statements) writes.push({ sql: statement.sql, values: statement.values });
      return [];
    },
  };
  const csv = [
    "referenceNumber-numeroReference,title-titre-eng,awardStatus-attributionStatut-eng,contractAwardDate-dateAttributionContrat,supplierLegalName-nomLegalFournisseur-eng,totalContractValue-valeurTotaleContrat,contractAmount-montantContrat,contractCurrency-contratMonnaie",
    "CB-STRUCTURED,Medical equipment supply,Active,2026-12-01,Example Medical Ltd,0.00,125000.00,CAD",
  ].join("\n");
  const { syncCanadaBuysAwards } = await import("../src/canadabuys-awards-ingestion.ts");
  const result = await syncCanadaBuysAwards(
    db,
    new Date("2027-01-01T04:00:00.000Z"),
    async () => new Response(csv, { status: 200, headers: { "Content-Type": "text/csv" } }),
  );
  assert.equal(result.status, "success");
  assert.equal(result.notices_processed, 1);
  assert.equal(writes.length, 1);
  assert.match(writes[0].sql, /awardee,award_amount,award_currency/);
  assert.equal(writes[0].values.length, 13);
  assert.deepEqual(writes[0].values.slice(-3), ["Example Medical Ltd", "125000.00", "CAD"]);
});
