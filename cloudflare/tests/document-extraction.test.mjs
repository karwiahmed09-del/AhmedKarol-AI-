import test from "node:test";
import assert from "node:assert/strict";
import {
  extractDocumentText,
  transcribeScannedPdfWithCloudflare,
  MAX_OCR_PDF_BYTES,
  MAX_OCR_PAGES,
} from "../src/document-extraction.ts";

function makeEmptyPdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << >> /Contents 4 0 R >>",
    "<< /Length 0 >>\nstream\n\nendstream",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(new TextEncoder().encode(pdf).length);
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = new TextEncoder().encode(pdf).length;
  pdf += `xref\n0 5\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

function makeMixedPdf() {
  const textStream = "BT /F1 12 Tf 10 50 Td (Tender submission deadline and mandatory temporary guarantee.) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R >>",
    "<< /Length " + new TextEncoder().encode(textStream).length + " >>\nstream\n" + textStream + "\nendstream",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << >> /Contents 7 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length 0 >>\nstream\n\nendstream",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(new TextEncoder().encode(pdf).length);
    pdf += (index + 1) + " 0 obj\n" + objects[index] + "\nendobj\n";
  }
  const xrefOffset = new TextEncoder().encode(pdf).length;
  pdf += "xref\n0 8\n0000000000 65535 f \n";
  for (const offset of offsets.slice(1)) pdf += String(offset).padStart(10, "0") + " 00000 n \n";
  pdf += "trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n" + xrefOffset + "\n%%EOF";
  return new TextEncoder().encode(pdf);
}

test("extracts UTF-8 CSV and preserves Arabic procurement text", async () => {
  const bytes = new TextEncoder().encode("lot,description\n1,ضمان وقتي إلزامي");
  const result = await extractDocumentText("notice.csv", bytes);
  assert.match(result.text, /ضمان وقتي/);
  assert.equal(result.ocrUsed, false);
  assert.equal(result.truncated, false);
});

test("rejects empty, oversized and unsupported documents before parsing", async () => {
  await assert.rejects(() => extractDocumentText("empty.txt", new Uint8Array()), /DOCUMENT_EMPTY/);
  await assert.rejects(() => extractDocumentText("large.txt", new Uint8Array(25 * 1024 * 1024 + 1)), /DOCUMENT_PROCESSING_LIMIT_EXCEEDED/);
  await assert.rejects(() => extractDocumentText("notice.doc", new Uint8Array([1, 2, 3])), /DOCUMENT_FORMAT_UNSUPPORTED/);
});

test("runs OCR when a scanned page is mixed with an otherwise readable PDF", async () => {
  const pdf = makeMixedPdf();
  let called = false;
  const ai = {
    async run() {
      called = true;
      return {
        answers: {
          transcription: {
            value: "[PAGE 1]\nTender submission deadline and mandatory temporary guarantee.\n[PAGE 2]\n[UNREADABLE]",
          },
        },
        truncated: false,
      };
    },
  };
  const result = await extractDocumentText("mixed-notice.pdf", pdf, ai);
  assert.equal(called, true);
  assert.equal(result.ocrUsed, true);
  assert.equal(result.pageCount, 2);
  assert.match(result.text, /\[PAGE 2\]/);
});

test("sends scanned PDF bytes to Cloudflare Clairic and accepts usable transcription", async () => {
  const pdf = makeEmptyPdf();
  const transcription = "[PAGE 1]\nيجب على العارض تقديم الضمان الوقتي قبل آخر أجل."
  let call;
  const ai = {
    async run(model, input) {
      call = { model, input };
      return { answers: { transcription: { value: transcription } }, truncated: false };
    },
  };
  const result = await extractDocumentText("scanned-notice.pdf", pdf, ai);
  assert.equal(result.ocrUsed, true);
  assert.equal(result.ocrProvider, "cloudflare_clairic_flash");
  assert.equal(result.pageCount, 1);
  assert.match(result.text, /الضمان الوقتي/);
  assert.equal(call.model, "@cf/cloudflare/clairic-flash");
  assert.equal(call.input.documents[0].content_type, "application/pdf");
  assert.equal(call.input.documents[0].base64, Buffer.from(pdf).toString("base64"));
  assert.equal(call.input.fields.transcription.type, "text");
});

test("requires explicit sequential page markers for OCR provenance", async () => {
  const valid = "[PAGE 1]\nنص الصفحة الأولى يحتوي على شروط المشاركة والضمانات.\n[PAGE 2]\nنص الصفحة الثانية يحتوي على آخر أجل.";
  const result = await transcribeScannedPdfWithCloudflare(
    new Uint8Array([1, 2, 3]), "two-pages.pdf", 2,
    { async run() { return { answers: { transcription: { value: valid } }, truncated: false }; } },
  );
  assert.equal(result, valid);
  await assert.rejects(
    () => transcribeScannedPdfWithCloudflare(
      new Uint8Array([1, 2, 3]), "two-pages.pdf", 2,
      { async run() { return { answers: { transcription: { value: "[PAGE 1]\nنص الصفحة الأولى والصفحة الثانية مفقودة." } }, truncated: false }; } },
    ),
    /SCANNED_PDF_OCR_PAGE_BOUNDARIES_MISSING/,
  );
  await assert.rejects(
    () => transcribeScannedPdfWithCloudflare(
      new Uint8Array([1, 2, 3]), "two-pages.pdf", 2,
      { async run() { return { answers: { transcription: { value: "[PAGE 1]\nنص الصفحة الأولى.\n[PAGE 1]\nتكرار غير صحيح للصفحة الأولى." } }, truncated: false }; } },
    ),
    /SCANNED_PDF_OCR_PAGE_BOUNDARIES_MISSING/,
  );
});

test("rejects scanned PDF OCR above provider byte and page limits", async () => {
  const ai = { async run() { throw new Error("must not call provider"); } };
  await assert.rejects(
    () => transcribeScannedPdfWithCloudflare(new Uint8Array(MAX_OCR_PDF_BYTES + 1), "large.pdf", 1, ai),
    /SCANNED_PDF_OCR_LIMIT_EXCEEDED/,
  );
  await assert.rejects(
    () => transcribeScannedPdfWithCloudflare(new Uint8Array([1]), "large.pdf", MAX_OCR_PAGES + 1, ai),
    /SCANNED_PDF_OCR_LIMIT_EXCEEDED/,
  );
});

test("does not accept truncated or empty OCR output", async () => {
  const pdf = new Uint8Array([1, 2, 3]);
  await assert.rejects(
    () => transcribeScannedPdfWithCloudflare(pdf, "scan.pdf", 1, { async run() { return { answers: { transcription: { value: "short" } }, truncated: false }; } }),
    /SCANNED_PDF_OCR_INSUFFICIENT_TEXT/,
  );
  await assert.rejects(
    () => transcribeScannedPdfWithCloudflare(pdf, "scan.pdf", 1, { async run() { return { answers: { transcription: { value: "This is a sufficiently long transcription from a document." } }, truncated: true }; } }),
    /SCANNED_PDF_OCR_TRUNCATED/,
  );
});
