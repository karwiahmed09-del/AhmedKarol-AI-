import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import worker from "../src/index.ts";

const context = { waitUntil() {} };

function makeElement(id) {
  const listeners = new Map();
  const classes = new Set();
  return {
    id, value: id === "filename" ? "tender-document.txt" : "",
    textContent: "", disabled: false, children: [], dataset: {},
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
    },
    addEventListener: (name, callback) => listeners.set(name, callback),
    async dispatch(name) { const callback = listeners.get(name); assert.ok(callback, id + " has no " + name + " handler"); return callback({ preventDefault() {} }); },
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = [...items]; },
    click() { this.wasClicked = true; },
  };
}

test("all tender-analysis buttons execute their real click handlers", async () => {
  const response = await worker.fetch(new Request("https://worker.test/tools/tender-analysis"), {}, context);
  assert.equal(response.status, 200);
  const html = await response.text();
  const script = html.match(/<script[^>]*>([\s\S]*?)<\/script>/i)?.[1];
  assert.ok(script, "inline application script exists");

  const ids = ["analyze", "sample", "clear", "printReport", "wordReport", "csvReport", "download",
    "source", "filename", "output", "status", "deadline", "count", "risks", "reportName",
    "reportDate", "reportLanguage", "requirements", "warnings", "disclaimer"];
  const elements = new Map(ids.map((id) => [id, makeElement(id)]));
  const downloads = [];
  let printCount = 0;
  let apiCalls = 0;
  const document = {
    getElementById: (id) => elements.get(id) || null,
    createElement: (tag) => {
      const item = makeElement(tag);
      item.tagName = tag;
      return item;
    },
  };
  const fakeUrl = {
    createObjectURL: (blob) => { downloads.push(blob); return "blob:test-" + downloads.length; },
    revokeObjectURL() {},
  };
  const payload = { mode: "deterministic", data: {
    document_name: "tender-document.txt", language: "ar", deadline: "2027-02-15",
    deadline_time: "10:00", requirements: [{ id: "REQ-001", category: "tax_compliance",
      description: "شهادة جبائية", mandatory: true, evidence: { excerpt: "شهادة جبائية" }, status: "unverified" }],
    risks: [{ code: "REVIEW", severity: "medium", detail: "تحقق من الوثيقة الأصلية" }],
    disclaimer: "فحص أولي فقط",
  } };
  const fetch = async (url, options) => {
    apiCalls++;
    assert.equal(url, "/api/tools/tender-analysis");
    assert.equal(options.method, "POST");
    assert.ok(JSON.parse(options.body).text);
    return { ok: true, json: async () => payload };
  };
  const sandbox = {
    document, fetch, URL: fakeUrl, Blob, JSON, Date, URLSearchParams,
    location: { search: "" }, window: { print: () => { printCount++; } },
    setTimeout: (fn) => { fn(); return 1; },
    console,
  };
  try {
    new vm.Script(script, { filename: "tender-analysis-inline.js" });
  } catch (error) {
    const line = Number(error.stack?.match(/tender-analysis-inline\\.js:(\\d+)/)?.[1] || error.lineNumber || 0);
    const excerpt = line ? script.split("\\n").slice(Math.max(0, line - 3), line + 2).join("\\n") : script.slice(0, 1200);
    assert.fail("Inline tender-analysis script is invalid: " + error.message + "\\n" + excerpt);
  }
  vm.runInNewContext(script, sandbox, { timeout: 1000 });

  await elements.get("sample").dispatch("click");
  assert.match(elements.get("source").value, /طلب عروض/);
  await elements.get("analyze").dispatch("click");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(apiCalls, 1, "analyze button sends the POST request");
  assert.equal(elements.get("deadline").textContent, "2027-02-15 — 10:00");
  assert.equal(elements.get("requirements").children.length, 1);
  assert.equal(elements.get("warnings").children.length, 1);
  assert.equal(elements.get("analyze").disabled, false);

  await elements.get("printReport").dispatch("click");
  assert.equal(printCount, 1, "print button opens the print flow");
  await elements.get("wordReport").dispatch("click");
  await elements.get("csvReport").dispatch("click");
  await elements.get("download").dispatch("click");
  assert.equal(downloads.length, 3, "Word, CSV and JSON buttons each create a downloadable file");

  await elements.get("clear").dispatch("click");
  assert.equal(elements.get("source").value, "");
  assert.equal(elements.get("output").classList.contains("hidden"), true);
  assert.equal(elements.get("status").textContent, "");
});
