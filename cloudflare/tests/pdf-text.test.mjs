import test from "node:test";
import assert from "node:assert/strict";
import { pdfTextLines } from "../src/pdf-text.ts";

test("groups adjacent PDF text items by baseline without merging separate lines", () => {
  const items = [
    { str: "Avis", transform: [1, 0, 0, 1, 0, 100] },
    { str: "d'appel", transform: [1, 0, 0, 1, 30, 100] },
    { str: "Offres", transform: [1, 0, 0, 1, 0, 95] },
    { str: "Ouverture", transform: [1, 0, 0, 1, 0, 90] },
  ];
  assert.equal(pdfTextLines(items), "Avis d'appel\nOffres\nOuverture");
});

test("preserves Arabic right-to-left reading order supplied by PDF.js", () => {
  const items = [
    { str: "الشركة", transform: [1, 0, 0, 1, 100, 200] },
    { str: "التونسية", transform: [1, 0, 0, 1, 40, 200] },
    { str: "شروط المشاركة", transform: [1, 0, 0, 1, 100, 190] },
  ];
  assert.equal(pdfTextLines(items), "الشركة التونسية\nشروط المشاركة");
});

test("handles empty items and missing baseline metadata safely", () => {
  const items = [
    { str: " " },
    { str: "Clause" },
    { str: "number", transform: [1, 0, 0, 1, 0, 120] },
    { str: "Second line", transform: [1, 0, 0, 1, 0, 110] },
    { str: 42, transform: [1, 0, 0, 1, 0, 100] },
  ];
  assert.equal(pdfTextLines(items), "Clause number\nSecond line");
});
