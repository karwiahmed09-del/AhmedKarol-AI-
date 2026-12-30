import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const context = { waitUntil() {} };

test("tender analysis mini-app is served with a restrictive CSP", async () => {
  const response = await worker.fetch(new Request("https://worker.test/tools/tender-analysis"), {}, context);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /text\/html/);
  assert.match(response.headers.get("content-security-policy") || "", /script-src 'nonce-/);
  const html = await response.text();
  assert.match(html, /فاحص كراس الشروط/);
  assert.match(html, /api\/tools\/tender-analysis/);
  assert.match(html, /طباعة \/ حفظ PDF/);
  assert.match(html, /تنزيل Word/);
  assert.match(html, /تنزيل Excel/);
  assert.match(html, /تنزيل JSON التقني/);
  for (const id of ["analyze", "sample", "clear", "printReport", "wordReport", "csvReport", "download"]) assert.match(html, new RegExp(`id="${id}"`));
});

test("public tender text analysis extracts deadline and evidence without AI", async () => {
  const response = await worker.fetch(new Request("https://worker.test/api/tools/tender-analysis", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      file_name: "tender.txt",
      text: "طلب عروض لتجهيزات طبية.\nآخر أجل لتقديم العروض: 2027-01-15.\nيجب على المشارك تقديم نسخة من السجل التجاري.\nيلتزم العارض بتقديم ضمان مؤقت.",
    }),
  }), {}, context);
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.mode, "deterministic");
  assert.equal(payload.persistence, "not_stored");
  assert.equal(payload.data.deadline, "2027-01-15");
  assert.ok(payload.data.requirements.length >= 2);
  assert.equal(payload.data.ai_status, "not_configured");
});

test("tender text endpoint validates method, content type, and input", async () => {
  const get = await worker.fetch(new Request("https://worker.test/api/tools/tender-analysis"), {}, context);
  assert.equal(get.status, 405);
  const wrongType = await worker.fetch(new Request("https://worker.test/api/tools/tender-analysis", {
    method: "POST", headers: { "Content-Type": "text/plain" }, body: "x",
  }), {}, context);
  assert.equal(wrongType.status, 415);
  const empty = await worker.fetch(new Request("https://worker.test/api/tools/tender-analysis", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: " " }),
  }), {}, context);
  assert.equal(empty.status, 400);
  const invalidName = await worker.fetch(new Request("https://worker.test/api/tools/tender-analysis", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "طلب عروض", file_name: "../secret.txt" }),
  }), {}, context);
  assert.equal(invalidName.status, 400);
});

test("tender text endpoint enforces request and text size limits", async () => {
  const tooLongText = await worker.fetch(new Request("https://worker.test/api/tools/tender-analysis", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "x".repeat(100_001) }),
  }), {}, context);
  assert.equal(tooLongText.status, 413);
  const tooLargeBody = await worker.fetch(new Request("https://worker.test/api/tools/tender-analysis", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "x".repeat(130_000) }),
  }), {}, context);
  assert.equal(tooLargeBody.status, 413);
});

test("tender text endpoint parses Tunisian Arabic month names when the date is on the next line", async () => {
  const response = await worker.fetch(new Request("https://worker.test/api/tools/tender-analysis", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      file_name: "tender-ar.txt",
      text: "طلب عروض عدد 15/2026\\n7. آخر أجل لقبول العروض:\\n15 فيفري 2027، على الساعة 10:00 صباحاً.",
    }),
  }), {}, context);
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.data.deadline, "2027-02-15");
  assert.equal(payload.data.deadline_time, "10:00");
  assert.equal(payload.data.risks.some((risk) => risk.code === "DEADLINE_NOT_FOUND"), false);
});
