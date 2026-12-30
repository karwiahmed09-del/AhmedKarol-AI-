import test from "node:test";
import assert from "node:assert/strict";
import { analyzeExtractedText, extractSupportedText, handleBidAnalysisRequest } from "../src/bid-analysis.ts";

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


test("extracts Arabic named-month deadline, time, and tender conditions with independent categories", async () => {
  const source = [
    "طلب عروض لتجهيزات طبية",
    "آخر أجل لقبول العروض: 15 فيفري 2027 على الساعة 10:00 صباحاً.",
    "يجب تقديم شهادات جبائية وشهادة انخراط بالصندوق الوطني للضمان الاجتماعي.",
    "يلتزم العارض بتوفير معدات جديدة بالكميات المطلوبة.",
    "يشترط تقديم شهادة مطابقة وكتيبات فنية وإجراء اختبار فني.",
    "يجب تقديم تصريح بعدم الإفلاس.",
    "يشترط توفر خبرة لا تقل عن 3 سنوات.",
    "ضمان لمدة سنتين مع توفير قطع غيار وصيانة لمدة 5 سنوات.",
    "ضمان وقتي بنسبة 2% وضمان نهائي بنسبة 3%.",
    "مدة التسليم لا تتجاوز 60 يوماً.",
    "اختبار فني وتدريب لمدة يومين.",
    "تقدم العروض الإدارية والفنية والمالية.",
    "تحدد الأسعار بالدينار التونسي وتشمل النقل والتركيب."
  ].join("\\n");
  const result = await analyzeExtractedText("tender-ar.txt", source);
  assert.equal(result.deadline, "2027-02-15");
  assert.equal(result.deadline_time, "10:00");
  const categories = new Set(result.requirements.map((item) => item.category));
  for (const expected of [
    "tax_compliance", "social_security_compliance", "equipment_and_assets",
    "certifications", "technical_specifications", "eligibility", "experience",
    "bankruptcy_status", "offer_composition", "warranty", "spare_parts",
    "bid_security", "performance_security", "delivery", "training_support", "pricing"
  ]) assert.ok(categories.has(expected), "missing Arabic tender category: " + expected);
  assert.ok(result.requirements.some((item) => item.category === "tax_compliance" && item.mandatory));
  assert.ok(result.requirements.every((item) => item.evidence?.excerpt && source.includes(item.evidence.excerpt)));
});
