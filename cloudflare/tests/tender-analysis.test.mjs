import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import worker from "../src/index.ts";
import { pdfTextLines } from "../src/pdf-text.ts";
import { handleTenderAnalysisRequest } from "../src/tender-analysis.ts";

const context = { waitUntil() {} };
const request = (url, init) => new Request("https://worker.test" + url, init);

test("PDF text grouping preserves line boundaries and Arabic source order", () => {
  assert.equal(pdfTextLines([
    { str: "الشروط", transform: [1, 0, 0, 1, 10, 100] },
    { str: "الإدارية", transform: [1, 0, 0, 1, 60, 100] },
    { str: "يجب تقديم السجل التجاري", transform: [1, 0, 0, 1, 10, 90] },
  ]), "الشروط الإدارية\nيجب تقديم السجل التجاري");
});

test("rebuilt analysis page is served with restrictive CSP and all seven actions", async () => {
  const response = await worker.fetch(request("/tools/tender-analysis"), {}, context);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-security-policy") || "", /script-src 'nonce-/);
  const html = await response.text();
  assert.match(html, /فاحص كراس الشروط والمناقصات/);
  assert.match(html, /accept="\.pdf/);
  for (const id of ["sample", "analyze", "clear", "printReport", "wordReport", "csvReport", "download"]) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  const script = html.match(/<script[^>]*>([\s\S]*?)<\/script>/i)?.[1];
  assert.ok(script, "client script is present");
  assert.doesNotThrow(() => new vm.Script(script), "client script parses as valid JavaScript");
});

test("JSON text analysis extracts deadline and source-backed requirements without persistence", async () => {
  const response = await handleTenderAnalysisRequest(request("/api/tools/tender-analysis", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      file_name: "notice.txt",
      text: "طلب عروض لتجهيزات طبية.\nآخر أجل لقبول العروض: 2027-02-15.\nيجب على المشارك تقديم نسخة من السجل التجاري.\nيلتزم العارض بتقديم ضمان مؤقت.",
    }),
  }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.persistence, "not_stored");
  assert.equal(result.data.deadline, "2027-02-15");
  assert.ok(result.data.requirements.length >= 2);
  assert.ok(result.data.requirements.every((row) => row.evidence?.excerpt));
});

test("multipart upload extracts a real TXT file through the shared document pipeline", async () => {
  const form = new FormData();
  form.append("document", new Blob(["طلب عروض\nيجب تقديم شهادة جبائية وسجل تجاري."], { type: "text/plain" }), "notice.txt");
  const response = await handleTenderAnalysisRequest(request("/api/tools/tender-analysis", { method: "POST", body: form }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.persistence, "not_stored");
  assert.ok(result.extraction.characters > 10);
  assert.equal(result.data.document_name, "notice.txt");
});

test("public analysis route requires an authenticated session before parsing", async () => {
  const missingConfig = await worker.fetch(request("/api/tools/tender-analysis", { method: "POST" }), {}, context);
  assert.equal(missingConfig.status, 503);
  const unauthenticated = await worker.fetch(request("/api/tools/tender-analysis", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "ignored" }),
  }), { BETTER_AUTH_SECRET: "a-test-secret-that-is-long-enough-for-better-auth", APP_URL: "https://worker.test", DB: {} }, context);
  assert.equal(unauthenticated.status, 401);
});

test("analysis parser rejects wrong methods, unsupported media and unsafe file extensions", async () => {
  assert.equal((await handleTenderAnalysisRequest(request("/api/tools/tender-analysis"))).status, 405);
  assert.equal((await handleTenderAnalysisRequest(request("/api/tools/tender-analysis", {
    method: "POST", headers: { "Content-Type": "text/plain" }, body: "text",
  }))).status, 415);
  const form = new FormData();
  form.append("document", new Blob(["not a binary executable"], { type: "application/octet-stream" }), "payload.exe");
  assert.equal((await handleTenderAnalysisRequest(request("/api/tools/tender-analysis", { method: "POST", body: form }))).status, 415);
});

function fakeElement(id) {
  const listeners = new Map();
  const classes = new Set();
  return {
    id, value: "", files: [], textContent: "", disabled: false, children: [],
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
    },
    addEventListener: (name, callback) => listeners.set(name, callback),
    async dispatch(name) {
      const callback = listeners.get(name);
      assert.ok(callback, id + " has no " + name + " handler");
      return callback({ preventDefault() {} });
    },
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = [...items]; },
    remove() { this.removed = true; },
    click() { this.wasClicked = true; },
  };
}

test("all seven visible controls execute their click handlers and export actions", async () => {
  const response = await worker.fetch(request("/tools/tender-analysis"), {}, context);
  const html = await response.text();
  const script = html.match(/<script[^>]*>([\s\S]*?)<\/script>/i)?.[1];
  const ids = ["document", "source", "sample", "analyze", "clear", "status", "output", "reportName",
    "deadline", "count", "risks", "words", "requirements", "warnings", "extractionWarnings",
    "disclaimer", "printReport", "wordReport", "csvReport", "download"];
  const elements = new Map(ids.map((id) => [id, fakeElement(id)]));
  const downloads = [];
  let apiCalls = 0, printCalls = 0;
  const document = {
    getElementById: (id) => elements.get(id) || null,
    createElement: (tag) => fakeElement(tag),
    body: { append() {} },
  };
  const fakeURL = {
    createObjectURL: (blob) => { downloads.push(blob); return "blob:test-" + downloads.length; },
    revokeObjectURL() {},
  };
  const report = { document_name: "notice.txt", deadline: "2027-02-15", deadline_time: "10:00",
    requirements: [{ id: "R1", category: "tax_compliance", description: "شهادة جبائية",
      mandatory: true, evidence: { excerpt: "يجب تقديم شهادة جبائية" }, status: "unverified" }],
    risks: [{ code: "CHECK", detail: "تحقق من الأصل", severity: "medium" }, { code: "=HYPERLINK(\"https://attacker.invalid\",\"open\")", detail: "  =WEBSERVICE(\"https://attacker.invalid\")", severity: "high" }],
    disclaimer: "فحص أولي فقط" };
  const sandbox = {
    document, FormData, Blob, JSON, Date, URL: fakeURL, setTimeout: (fn) => { fn(); return 1; },
    window: { print: () => { printCalls += 1; } },
    fetch: async (url, options) => {
      apiCalls += 1;
      assert.equal(url, "/api/tools/tender-analysis");
      assert.equal(options.method, "POST");
      return { ok: true, json: async () => ({ data: report, extraction: { words: 80, warnings: [] } }) };
    },
  };
  new vm.Script(script);
  vm.runInNewContext(script, sandbox, { timeout: 1000 });

  await elements.get("sample").dispatch("click");
  assert.match(elements.get("source").value, /طلب عروض/);
  await elements.get("analyze").dispatch("click");
  assert.equal(apiCalls, 1);
  assert.equal(elements.get("deadline").textContent, "2027-02-15 — 10:00");
  assert.equal(elements.get("requirements").children.length, 1);
  await elements.get("printReport").dispatch("click");
  assert.equal(printCalls, 1);
  await elements.get("wordReport").dispatch("click");
  await elements.get("csvReport").dispatch("click");
  await elements.get("download").dispatch("click");
  assert.equal(downloads.length, 3);
  assert.equal(downloads[0].type, "text/html;charset=utf-8");
  const htmlReport = await downloads[0].text();
  assert.match(htmlReport, /تقرير فحص المناقصة/);
  assert.match(htmlReport, /تحقق من الأصل/);
  assert.equal(downloads[1].type, "text/csv;charset=utf-8");
  const csvReport = await downloads[1].text();
  const csvBytes = new Uint8Array(await downloads[1].arrayBuffer());
  assert.deepEqual(Array.from(csvBytes.slice(0, 3)), [0xef, 0xbb, 0xbf]);
  assert.match(csvReport, /\r\n/);
  assert.doesNotMatch(csvReport, /\\r\\n/);
  assert.match(csvReport, /CHECK/);
  assert.match(csvReport, /خطر/);
  assert.match(csvReport, /'=HYPERLINK/);
  assert.match(csvReport, /'  =WEBSERVICE/);
  await elements.get("clear").dispatch("click");
  assert.equal(elements.get("source").value, "");
  assert.equal(elements.get("output").classList.contains("hidden"), true);
});
