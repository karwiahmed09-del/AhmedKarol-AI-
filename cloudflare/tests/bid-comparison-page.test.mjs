import test from "node:test";
import assert from "node:assert/strict";
import { bidComparisonPage } from "../src/bid-comparison-page.ts";

test("comparison workspace is served with restrictive same-origin security policy", async () => {
  const response = bidComparisonPage();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /text\/html/);
  const csp = response.headers.get("content-security-policy") || "";
  assert.match(csp, /script-src 'nonce-/);
  assert.match(csp, /connect-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  const html = await response.text();
  assert.match(html, /api\/organizations\//);
  assert.match(html, /api\/bid-analysis\/compare/);
  assert.match(html, /credentials:"same-origin"/);
  assert.match(html, /bidlens-bid-comparison\.csv/);
  assert.match(html, /manual_legal_review_required|فحص أولي/);
});

test("CSV export reads the same requirement evidence field returned by the comparison API", async () => {
  const html = await bidComparisonPage().text();
  assert.match(html, /const checks=r\.requirements\|\|\[\]/);
  assert.doesNotMatch(html, /const checks=r\.requirement_checks\|\|\[\]/);
});


test("language dictionaries initialize without self-references and comparison output is localized", async () => {
  const html = await bidComparisonPage().text();
  assert.ok(!html.includes("noRisks:i18n[lang].noRisks"));
  assert.ok(html.includes('noRisks:"لم تُرجع المقارنة تنبيهات آلية'));
  assert.ok(html.includes('noRisks:"Aucune alerte automatique'));
  assert.ok(html.includes('noRisks:"No automated alerts were returned'));
  assert.ok(html.includes("if(last)render(last)"));
  assert.ok(html.includes("compareFailed"));
});
