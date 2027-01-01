import test from "node:test";
import assert from "node:assert/strict";
import { historicalIntelligencePage } from "../src/historical-intelligence-page.ts";

test("historical intelligence page renders Arabic dashboard with same-origin data source", async () => {
  const response = historicalIntelligencePage();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /text\/html/);
  assert.match(response.headers.get("cache-control") || "", /no-store/);
  assert.match(response.headers.get("content-security-policy") || "", /script-src 'nonce-/);
  const html = await response.text();
  assert.match(html, /وكيل الذاكرة التاريخية/);
  assert.match(html, /api\/intelligence\/insights/);
  assert.match(html, /textContent/);
  assert.match(html, /مراجع الأدلة|المناقصات المرجعية/);
  assert.match(html, /noopener noreferrer/);
  assert.match(html, /evidence-link/);
});
