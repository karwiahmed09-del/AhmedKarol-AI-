import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import * as XLSX from "@stackline/xlsx";
import { extractDocumentText } from "../src/document-extraction.ts";

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, source] of Object.entries(files)) {
    const nameBytes = Buffer.from(name);
    const data = Buffer.from(source);
    const compressed = deflateRawSync(data);
    const crc = crc32(data);
    const localOffset = offset;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    localParts.push(local, nameBytes, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(localOffset, 42);
    centralParts.push(central, nameBytes);
    offset += local.length + nameBytes.length + compressed.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  const entries = Object.keys(files).length;
  end.writeUInt16LE(entries, 8);
  end.writeUInt16LE(entries, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...localParts, ...centralParts, end]));
}

function makeDocx() {
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>طلب عروض لتجهيزات طبية</w:t></w:r></w:p>
    <w:p><w:r><w:t>يجب تقديم شهادة جبائية وسجل تجاري ساري المفعول.</w:t></w:r></w:p>
    <w:sectPr/>
  </w:body>
</w:document>`;
  return makeZip({
    "[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/document.xml": documentXml,
  });
}

function makeXlsx() {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ["البند", "الوصف", "الكمية"],
    ["1", "معدات طبية", 12],
    ["2", "ضمان وقتي إلزامي", 1],
  ]);
  XLSX.utils.book_append_sheet(workbook, sheet, "العروض");
  return new Uint8Array(XLSX.write(workbook, { type: "array", bookType: "xlsx" }));
}

test("extracts Arabic paragraphs from a real DOCX Office Open XML archive", async () => {
  const result = await extractDocumentText("tender.docx", makeDocx());
  assert.match(result.text, /طلب عروض لتجهيزات طبية/);
  assert.match(result.text, /شهادة جبائية وسجل تجاري/);
  assert.equal(result.ocrUsed, false);
  assert.equal(result.truncated, false);
});

test("extracts Arabic cell values and worksheet names from a real XLSX workbook", async () => {
  const result = await extractDocumentText("tender.xlsx", makeXlsx());
  assert.match(result.text, /\[SHEET: العروض\]/);
  assert.match(result.text, /معدات طبية/);
  assert.match(result.text, /ضمان وقتي إلزامي/);
  assert.equal(result.pageCount, 1);
  assert.equal(result.ocrUsed, false);
});

test("rejects a malformed DOCX archive before invoking the Office parser", async () => {
  await assert.rejects(
    () => extractDocumentText("broken.docx", new Uint8Array([1, 2, 3, 4])),
    /OFFICE_ARCHIVE_INVALID/,
  );
});
