import test from "node:test";
import assert from "node:assert/strict";
import { pdfTextLines, requirementHits } from "../../supabase/functions/document-intelligence/requirement-parser.ts";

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

test("French accreditation cahier des charges exposes application, capacity and renewal requirements", () => {
  const text = [
    "Cahier des charges d'agrément des entreprises",
    "Conditions d'octroi de l'agrément",
    "Le dossier de demande d'agrément doit contenir les pièces justificatives.",
    "Le demandeur doit fournir un extrait du registre national des entreprises et une attestation de situation fiscale.",
    "Les moyens humains et matériels doivent être justifiés par les pièces du dossier.",
    "L'agrément est valable pour trois ans et son renouvellement doit être demandé avant son expiration.",
  ].join("\n");

  const sections = requirementHits(text);
  assert.ok(sections["Company accreditation / approval"]);
  assert.ok(sections["Application dossier"]);
  assert.ok(sections["Administrative documents and certificates"]);
  assert.ok(sections["Technical and operational capacity"]);
  assert.ok(sections["Obligations, renewal and withdrawal"]);
});

test("recognizes renewal clauses referring to the applicant's own approval", () => {
  const sections = requirementHits("Le renouvellement de son agrément doit être demandé avant son expiration.");
  assert.ok(sections["Obligations, renewal and withdrawal"]);
});

test("extracts standard French tender deadlines, bid security, opening and validity", () => {
  const text = [
    "La date limite de réception des offres est fixée au vendredi 12 février 2027 à 09h30.",
    "Le cautionnement provisoire est exigé pour chaque lot.",
    "La séance d'ouverture des plis est prévue à 10h00.",
    "Les offres restent valables pendant 120 jours.",
    "Les fiches techniques et les bordereaux des prix doivent être fournis.",
    "Lot n°1 : 280 ventilateurs de réanimation.",
  ].join("\n");
  const sections = requirementHits(text);
  assert.ok(sections["Submission deadline"]);
  assert.ok(sections["Bid security / tender guarantee"]);
  assert.ok(sections["Public opening session"]);
  assert.ok(sections["Offer validity period"]);
  assert.ok(sections["Technical requirements"]);
  assert.ok(sections["Lots and quantities"]);
});

test("recognizes standalone possessive renewal wording", () => {
  const sections = requirementHits("L'agrément est valable trois ans et son renouvellement doit être demandé avant son expiration.");
  assert.ok(sections["Obligations, renewal and withdrawal"]);
});

test("Arabic accreditation requirements are classified after diacritic normalization", () => {
  const text = [
    "كراس شروط اعتماد المؤسسات",
    "يجب على المؤسسة تقديم نسخة من السجل الوطني للمؤسسات وشهادة في الوضعية الجبائية.",
    "تتوفر المؤسسة على الموارد البشرية والمادية اللازمة.",
    "يتم تجديد الاعتماد قبل انتهاء مدة صلاحيته.",
  ].join("\n");

  const sections = requirementHits(text);
  assert.ok(sections["Company accreditation / approval"]);
  assert.ok(sections["Administrative documents and certificates"]);
  assert.ok(sections["Technical and operational capacity"]);
  assert.ok(sections["Obligations, renewal and withdrawal"]);
});

test("unclassified tender clauses are preserved for manual review instead of returning an empty result", () => {
  const sections = requirementHits("The applicant shall provide the requested supporting evidence.");
  assert.deepEqual(sections["Potential requirements — manual review"], [
    "The applicant shall provide the requested supporting evidence.",
  ]);
});
