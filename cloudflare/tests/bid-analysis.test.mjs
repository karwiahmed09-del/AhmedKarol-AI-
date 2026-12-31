import test from "node:test";
import assert from "node:assert/strict";
import { analyzeExtractedText, compareBidDocuments, extractSupportedText, handleBidAnalysisRequest, handleBidComparisonRequest } from "../src/bid-analysis.ts";

test("extracts UTF-8 text and preserves Arabic evidence", () => {
  const bytes = new TextEncoder().encode("آخر أجل لتقديم العروض هو 2027-02-12\nيجب تقديم الضمان الوقتي.");
  const extracted = extractSupportedText("tender.txt", bytes);
  assert.match(extracted.text, /آخر أجل/);
  assert.equal(extracted.warnings.length, 0);
});

test("refuses PDF and Office bytes instead of interpreting binary as text", () => {
  for (const name of ["notice.pdf", "notice.docx", "notice.xlsx"]) {
    assert.throws(() => extractSupportedText(name, new Uint8Array([0x50, 0x4b, 0x03, 0x04])), /FORMAT_REQUIRES_DOCUMENT_EXTRACTION/);
  }
});

test("deterministic requirements include exact source evidence and mandatory markers", async () => {
  const source = "Submission deadline: 2027-02-12\nThe bidder must provide a bid security guarantee.";
  const result = await analyzeExtractedText("notice.txt", source);
  assert.equal(result.deadline, "2027-02-12");
  const requirements = result.requirements;
  assert.equal(requirements.length, 2);
  assert.equal(requirements[0].category, "submission_deadline");
  assert.equal(requirements[1].mandatory, true);
  assert.equal(requirements[1].evidence.excerpt, "The bidder must provide a bid security guarantee.");
  assert.equal(result.scoring.status, "not_scored");
});

test("AI cannot invent evidence or override deterministic category classification", async () => {
  const source = "The bidder must provide a bid security guarantee. This notice forms part of the official procurement file for the purchasing authority.";
  const ai = {
    async run() {
      return { response: JSON.stringify({ requirements: [
        { category: "eligibility", description: "Invented eligibility rule", mandatory: true, evidence_excerpt: source },
        { category: "bid_security", description: "Verified guarantee", mandatory: true, evidence_excerpt: source },
        { category: "bid_security", description: "Fabricated clause", mandatory: true, evidence_excerpt: "The bidder shall provide ISO 9001." },
      ] }) };
    },
  };
  const result = await analyzeExtractedText("notice.txt", source, ai);
  const requirements = result.requirements;
  assert.equal(requirements.length, 1);
  assert.equal(requirements[0].category, "bid_security");
  assert.equal(result.ai_status, "validated_cloudflare_ai");
});

test("analysis route rejects oversized streamed JSON before parsing or querying private storage", async () => {
  let dbTouched = false;
  let chunksSent = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (chunksSent >= 17) {
        controller.close();
        return;
      }
      chunksSent += 1;
      controller.enqueue(new Uint8Array(1024).fill(0x20));
    },
  });
  const request = new Request("https://dev.example/api/bid-analysis/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    duplex: "half",
  });
  assert.equal(request.headers.has("content-length"), false);
  const db = { prepare() { dbTouched = true; throw new Error("must not query"); } };
  const response = await handleBidAnalysisRequest(request, db, async () => null);
  assert.equal(response.status, 413);
  assert.equal(dbTouched, false);
});

test("analysis route rejects anonymous callers before touching private storage", async () => {
  let dbTouched = false;
  const db = { prepare() { dbTouched = true; throw new Error("must not query"); } };
  const request = new Request("https://dev.example/api/bid-analysis/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ organization_id: "org-a", document_id: "doc-a" }),
  });
  const response = await handleBidAnalysisRequest(request, db, async () => null);
  assert.equal(response.status, 401);
  assert.equal(dbTouched, false);
});

test("classifies Arabic contractor accreditation clauses without inventing a tender deadline", async () => {
  const source = [
    "كرّاس الشروط المتعلق بممارسة نشاط مقاول في ميدان البناء والأشغال العمومية",
    "يجب على المقاول أن تتوفر فيه الشروط التالية:",
    "له المعرف الجبائي وسجل تجاري.",
    "انخراط المسؤول الأول عن المقاولة وكل الأعوان بالصندوق الوطني للضمان الاجتماعي.",
    "له رأس مال اجتماعي يساوي أو يفوق القيمة الدنيا المحددة.",
    "يتعين على المقاول توفير الإمكانيات البشرية والمادية والمالية.",
    "يلتزم المقاول بإبرام عقد تأمين لضمان مسؤولياته المدنية.",
    "تودع نسخة من القانون الأساسي ونسخة من مضمون السجل التجاري.",
    "يمكن سحب كراس الشروط في حالات الإخلال."
  ].join("\n");
  const result = await analyzeExtractedText("cahier-agrement.txt", source);
  assert.equal(result.document_type, "contractor_accreditation");
  const categories = new Set(result.requirements.map((item) => item.category));
  for (const expected of [
    "contractor_authorization",
    "company_registration",
    "social_security_compliance",
    "financial_capacity",
    "human_resources",
    "professional_insurance",
    "required_documents",
    "sanctions"
  ]) assert.ok(categories.has(expected), `missing ${expected}`);
  assert.equal(result.deadline, null);
  assert.ok(!result.risks.some((risk) => risk.code === "DEADLINE_NOT_FOUND"));
  assert.ok(result.requirements.some((item) => item.category === "professional_insurance" && item.mandatory));
});


test("extrait une date limite française, son heure et les clauses principales du marché", async () => {
  const source = [
    "Appel d'offres pour la fourniture d'équipements médicaux.",
    "Date limite de réception des offres : 15 février 2027 à 10h00.",
    "Le soumissionnaire doit fournir une attestation fiscale et une attestation de régularité sociale.",
    "Le candidat doit fournir des équipements neufs conformément aux quantités demandées.",
    "Une attestation de conformité et les fiches techniques doivent être jointes.",
    "Le candidat doit fournir une déclaration de non-faillite.",
    "Le soumissionnaire doit justifier d'une expérience professionnelle d'au moins 3 ans.",
    "Les équipements sont garantis pendant deux ans ; les pièces de rechange et la maintenance sont assurées pendant 5 ans.",
    "Une caution provisoire de 2 % et une caution définitive de 3 % sont exigées.",
    "Le délai de livraison ne doit pas dépasser 60 jours.",
    "Un essai technique et une formation de deux jours sont prévus.",
    "Les offres administrative, technique et financière doivent être présentées séparément.",
    "Les prix sont exprimés en dinars tunisiens et comprennent le transport et l'installation."
  ].join("\n");
  const resultat = await analyzeExtractedText("appel-offres-fr.txt", source);
  assert.equal(resultat.deadline, "2027-02-15");
  assert.equal(resultat.deadline_time, "10:00");
  const categories = new Set(resultat.requirements.map((item) => item.category));
  for (const attendue of [
    "tax_compliance", "social_security_compliance", "equipment_and_assets",
    "certifications", "technical_specifications", "eligibility", "experience",
    "bankruptcy_status", "offer_composition", "warranty", "spare_parts",
    "bid_security", "performance_security", "delivery", "training_support", "pricing"
  ]) assert.ok(categories.has(attendue), "catégorie française manquante : " + attendue);
  assert.ok(resultat.requirements.every((item) => item.evidence?.excerpt && source.includes(item.evidence.excerpt)));
});


test("extrait une échéance arabe tunisienne sans modifier la langue du code", async () => {
  const source = [
    "طلب عروض لتجهيزات طبية.",
    "آخر أجل لقبول العروض: 15 فيفري 2027 على الساعة 10:00 صباحاً.",
    "يجب على المشارك تقديم شهادة في الوضعية الجبائية.",
    "يجب تقديم شهادة الانخراط بالصندوق الوطني للضمان الاجتماعي."
  ].join("\n");
  const resultat = await analyzeExtractedText("appel-offres-ar.txt", source);
  assert.equal(resultat.deadline, "2027-02-15");
  assert.equal(resultat.deadline_time, "10:00");
  const categories = new Set(resultat.requirements.map((exigence) => exigence.category));
  assert.ok(categories.has("tax_compliance"));
  assert.ok(categories.has("social_security_compliance"));
});

test("bid comparison scores mandatory, technical, delivery and comparable commercial evidence", () => {
  const tender = {
    truncated: false,
    requirements: [
      { id: "REQ-001", category: "bid_security", description: "The bidder must provide a bid security guarantee", mandatory: true, evidence: { document: "tender.txt", excerpt: "The bidder must provide a bid security guarantee" } },
      { id: "REQ-002", category: "technical_specifications", description: "Provide medical equipment with ISO 9001 certification", mandatory: false, evidence: { document: "tender.txt", excerpt: "Provide medical equipment with ISO 9001 certification" } },
    ],
  };
  const bids = [
    { name: "bid-a.txt", text: "The bidder must provide a bid security guarantee.\nMedical equipment with ISO 9001 certification.\nDelivery within 30 days.\nGrand total: 12,000 TND." },
    { name: "bid-b.txt", text: "The bidder must provide a bid security guarantee.\nMedical equipment without certification.\nDelivery within 60 days.\nGrand total: 15,000 TND." },
  ];
  const result = compareBidDocuments(tender, bids);
  assert.equal(result.price_comparison_enabled, true);
  assert.equal(result.currency, "TND");
  const ranked = result.bids;
  assert.equal(ranked[0].bid_name, "bid-a.txt");
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[0].score, 100);
  assert.equal(ranked[1].rank, 2);
  assert.equal(ranked[1].score, 66);
  assert.equal(ranked[1].eligibility_screening.status, "no_missing_mandatory_evidence_detected");
  assert.match(result.disclaimer, /not proof of compliance/);
});

test("bid comparison disables price ranking for mixed currencies", () => {
  const tender = {
    requirements: [{ id: "REQ-001", category: "eligibility", description: "The bidder must submit company registration", mandatory: true, evidence: { document: "tender.txt", excerpt: "The bidder must submit company registration" } }],
  };
  const result = compareBidDocuments(tender, [
    { name: "a.txt", text: "The bidder must submit company registration. Grand total: 100 TND." },
    { name: "b.txt", text: "The bidder must submit company registration. Grand total: 90 EUR." },
  ]);
  assert.equal(result.price_comparison_enabled, false);
  assert.equal(result.currency, null);
  assert.ok(result.bids.every((bid) => bid.rank === null));
  assert.ok(result.bids.every((bid) => bid.risks.some((risk) => risk.code === "PRICE_NOT_COMPARABLE")));
});

test("bid comparison refuses to rank when the tender has no extracted requirements", () => {
  assert.throws(() => compareBidDocuments({ requirements: [] }, [{ name: "bid.txt", text: "Offer" }]), /TENDER_REQUIREMENTS_NOT_EXTRACTED/);
});

test("bid comparison endpoint rejects anonymous callers before reading D1", async () => {
  let touched = false;
  const db = { prepare() { touched = true; throw new Error("must not query"); } };
  const request = new Request("https://dev.example/api/bid-analysis/compare", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ organization_id: "org-a", tender_document_id: "tender-a", bid_document_ids: ["bid-a"] }),
  });
  const response = await handleBidComparisonRequest(request, db, async () => null);
  assert.equal(response.status, 401);
  assert.equal(touched, false);
});
