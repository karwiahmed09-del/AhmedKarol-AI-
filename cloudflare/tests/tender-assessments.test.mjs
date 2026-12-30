import test from "node:test";
import assert from "node:assert/strict";
import { buildTenderAssessment, handleTenderAssessment } from "../src/tender-assessments.ts";

test("deterministic tender assessment rewards verified capability and geographic overlap", () => {
  const result = buildTenderAssessment({
    company_name: "Medical Supply Co", sectors: "medical equipment", capabilities: "medical equipment supply and maintenance",
    keywords: "medical ventilator equipment", operating_regions: "Tunisia", certifications: "ISO 9001",
    annual_turnover: "250000", 
  }, {
    title: "Supply of medical equipment and ventilators", category: "medical equipment", summary: "Supply and maintenance of medical ventilator equipment",
    region: "Tunisia", buyer: "Ministry of Health", deadline: "2027-02-12", status: "open",
  }, new Date("2026-12-30T10:00:00Z"));
  assert.ok(result.score >= 75);
  assert.equal(result.readiness, "strong_fit");
  assert.ok(result.assessment.matched_terms.length > 0);
  assert.equal(result.assessment.score_components.geographic_fit, 15);
});

test("missing company data never becomes a strong fit and surfaces missing evidence", () => {
  const result = buildTenderAssessment({ company_name: "Demo company", sectors: "", capabilities: "", keywords: "", operating_regions: "", certifications: "", annual_turnover: null },
    { title: "Network equipment", category: "equipment", summary: "Purchase of network equipment", deadline: "", status: "open" }, new Date("2026-12-30T10:00:00Z"));
  assert.equal(result.readiness, "insufficient_data");
  assert.equal(result.score, 8);
  assert.ok(result.assessment.missing_information.length > 0);
  assert.ok(result.assessment.risks.length > 0);
});

function fakeDb({ membership = true, company = null, tender = null, saved = null } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) { return { bind(...values) { return {
      async first() {
        calls.push({ sql, values });
        if (sql.includes("organization_members")) return membership ? { role: "owner" } : null;
        if (sql.includes("bidlens_company_capabilities")) return company;
        if (sql.includes("FROM opportunities")) return tender;
        if (sql.includes("FROM tender_assessments")) return saved;
        return null;
      },
      async all() { calls.push({ sql, values }); return { results: [] }; },
      async run() { calls.push({ sql, values }); return { meta: { changes: 1 } }; },
    }; } }; },
  };
}
const session = async () => ({ user: { id: "user-a" } });

test("tender assessment is membership scoped and persists the deterministic result", async () => {
  const database = fakeDb({
    company: { company_name: "Medical Supply", sectors: "medical", capabilities: "medical equipment", keywords: "medical", operating_regions: "Tunisia", certifications: "ISO 9001", annual_turnover: "100000" },
    tender: { id: 7, title: "Medical equipment supply", buyer: "Health ministry", category: "medical", region: "Tunisia", summary: "Medical equipment supply", deadline: "2027-02-12", status: "open", url: "https://example.test/tender" },
    saved: { id: "assessment-1", fit_score: 90, readiness: "strong_fit", assessment: "{}", created_at: "2026-12-30T00:00:00Z" },
  });
  const response = await handleTenderAssessment(new Request("https://app.test/api/tender-assessments", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ organization_id: "org-a", opportunity_id: 7 }),
  }), database, null, session);
  assert.equal(response.status, 201);
  assert.equal((await response.json()).tender.id, 7);
  assert.ok(database.calls.some(x => x.sql.includes("INSERT INTO tender_assessments")));
});

test("non-members cannot assess a tender", async () => {
  const database = fakeDb({ membership: false });
  const response = await handleTenderAssessment(new Request("https://app.test/api/tender-assessments", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ organization_id: "org-a", opportunity_id: 7 }),
  }), database, null, session);
  assert.equal(response.status, 403);
});
