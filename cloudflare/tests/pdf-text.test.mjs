import test from "node:test";
import assert from "node:assert/strict";
import { pdfTextLines } from "../src/pdf-text.ts";

test("PDF text grouping preserves page reading order and Arabic line boundaries", () => {
  const text = pdfTextLines([
    { str: "الشروط", transform: [1, 0, 0, 1, 10, 100] },
    { str: "الإدارية", transform: [1, 0, 0, 1, 60, 100] },
    { str: "يجب تقديم السجل التجاري", transform: [1, 0, 0, 1, 10, 90] },
  ]);
  assert.equal(text, "الشروط الإدارية\nيجب تقديم السجل التجاري");
});

test("PDF text grouping safely handles missing coordinates and empty items", () => {
  const text = pdfTextLines([
    { str: "أول شرط", transform: null },
    { str: "ثان شرط", transform: null },
    { str: "   ", transform: [1, 0, 0, 1, 0, 80] },
  ]);
  assert.equal(text, "أول شرط ثان شرط");
});
