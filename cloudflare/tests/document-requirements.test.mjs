import test from "node:test";
import assert from "node:assert/strict";
import { pdfTextLines } from "../src/pdf-text.ts";
import { analyzeExtractedText } from "../src/bid-analysis.ts";

async function analyze(text) {
  return analyzeExtractedText("procurement-specification.txt", text);
}

test("PDF text items are grouped into lines without losing page reading order", () => {
  const text = pdfTextLines([
    { str: "Cahier des charges", transform: [1, 0, 0, 1, 30, 700] },
    { str: "d'agrément des entreprises", transform: [1, 0, 0, 1, 180, 700] },
    { str: "Conditions d'octroi de l'agrément", transform: [1, 0, 0, 1, 30, 680] },
    { str: "Le demandeur doit fournir le dossier complet.", transform: [1, 0, 0, 1, 30, 660] },
  ]);
  assert.equal(
    text,
    "Cahier des charges d'agrément des entreprises\nConditions d'octroi de l'agrément\nLe demandeur doit fournir le dossier complet.",
  );
});

test("French accreditation specification exposes approval, documents, tax, registration and equipment requirements", async () => {
  const text = [
    "Cahier des charges d'agrément des entreprises",
    "Les documents à fournir comprennent les pièces justificatives.",
    "Le demandeur doit fournir un extrait du registre national des entreprises et une attestation de situation fiscale.",
    "Les fiches techniques des équipements doivent être jointes au dossier.",
  ].join("\n");

  const result = await analyze(text);
  const categories = new Set(result.requirements.map((item) => item.category));
  assert.equal(result.document_type, "contractor_accreditation");
  assert.ok(categories.has("contractor_authorization"));
  assert.ok(categories.has("required_documents"));
  assert.ok(categories.has("company_registration"));
  assert.ok(categories.has("tax_compliance"));
  assert.ok(categories.has("technical_specifications"));
});

test("French tender deadline, time and bid security are extracted with source evidence", async () => {
  const text = [
    "La date limite de réception des offres est fixée au vendredi 12 février 2027 à 09h30.",
    "Le cautionnement provisoire est exigé pour chaque lot.",
    "Les fiches techniques et les bordereaux des prix doivent être fournis.",
  ].join("\n");
  const result = await analyze(text);
  const categories = new Set(result.requirements.map((item) => item.category));
  assert.equal(result.deadline, "2027-02-12");
  assert.equal(result.deadline_time, "09:30");
  assert.ok(categories.has("bid_security"));
  assert.ok(categories.has("technical_specifications"));
  assert.ok(result.requirements.every((item) => item.evidence.excerpt && item.evidence.document));
});

test("Arabic accreditation requirements are classified after Arabic text normalization", async () => {
  const text = [
    "كراس الشروط المتعلق بممارسة نشاط مقاول",
    "يجب تقديم الوثائق التالية وشهادة في الوضعية الجبائية.",
    "تتوفر المؤسسة على الإمكانيات البشرية والمعدات اللازمة.",
  ].join("\n");
  const result = await analyze(text);
  const categories = new Set(result.requirements.map((item) => item.category));
  assert.ok(categories.has("contractor_authorization"));
  assert.ok(categories.has("required_documents"));
  assert.ok(categories.has("tax_compliance"));
  assert.ok(categories.has("human_resources"));
  assert.ok(categories.has("equipment_and_assets"));
});

test("unclassified tender clauses raise a manual-review risk instead of inventing requirements", async () => {
  const result = await analyze("The applicant shall provide the requested supporting evidence.");
  assert.deepEqual(result.requirements, []);
  assert.ok(result.risks.some((risk) => risk.code === "REQUIREMENTS_NOT_DETECTED"));
});
