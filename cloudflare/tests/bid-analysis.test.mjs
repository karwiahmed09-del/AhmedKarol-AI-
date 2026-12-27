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
  const requirements = result.requirements as Array<Record<string, unknown>>;
  assert.equal(requirements.length, 2);
  assert.equal(requirements[0].category, "submission_deadline");
  assert.equal(requirements[1].mandatory, true);
  assert.equal((requirements[1].evidence as Record<string, unknown>).excerpt, "The bidder must provide a bid security guarantee.");
  assert.equal((result.scoring as Record<string, unknown>).status, "not_scored");
});

test("AI cannot invent evidence or override deterministic category classification", async () => {
  const source = "The bidder must provide a bid security guarantee.";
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
  const requirements = result.requirements as Array<Record<string, unknown>>;
  assert.equal(requirements.length, 1);
  assert.equal(requirements[0].category, "bid_security");
  assert.equal(result.ai_status, "validated_cloudflare_ai");
});

test("analysis route rejects anonymous callers before touching private storage", async () => {
  let dbTouched = false;
  const db = { prepare() { dbTouched = true; throw new Error("must not query"); } } as unknown as D1Database;
  const request = new Request("https://dev.example/api/bid-analysis/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ organization_id: "org-a", document_id: "doc-a" }),
  });
  const response = await handleBidAnalysisRequest(request, db, async () => null);
  assert.equal(response.status, 401);
  assert.equal(dbTouched, false);
});
