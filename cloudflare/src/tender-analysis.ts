import { analyzeExtractedText } from "./bid-analysis.ts";
import { extractDocumentText, MAX_DOCUMENT_PROCESS_BYTES, MAX_EXTRACTED_TEXT_CHARS } from "./document-extraction.ts";

type AiBinding = { run(model: string, input: Record<string, unknown>): Promise<unknown> };
const MAX_REQUEST_BYTES = MAX_DOCUMENT_PROCESS_BYTES + 512 * 1024;
const ALLOWED_EXTENSIONS = new Set(["pdf", "docx", "xlsx", "xls", "csv", "txt"]);

const json = (data: unknown, status = 200) => Response.json(data, {
  status,
  headers: {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  },
});

async function readBoundedBody(request: Request): Promise<Uint8Array> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const size = Number(declared);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error("INVALID_LENGTH");
    if (size > MAX_REQUEST_BYTES) throw new Error("REQUEST_TOO_LARGE");
  }
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_REQUEST_BYTES) {
        try { await reader.cancel(); } catch { /* enforce the original size limit */ }
        throw new Error("REQUEST_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

function safeFileName(value: unknown): string {
  if (typeof value !== "string" || value.length < 1 || value.length > 180) return "";
  if (value !== value.split(/[\\/]/).pop() || /[\u0000-\u001f\u007f]/.test(value)) return "";
  return value;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

function errorResponse(error: unknown): Response {
  const code = error instanceof Error ? error.message : "";
  if (code === "REQUEST_TOO_LARGE" || code === "DOCUMENT_PROCESSING_LIMIT_EXCEEDED") {
    return json({ error: "حجم الملف يتجاوز الحد المسموح به (25 ميغابايت)." }, 413);
  }
  if (code === "INVALID_LENGTH" || code === "INVALID_JSON") return json({ error: "بيانات الطلب غير صالحة أو ليست JSON صحيحاً." }, 400);
  if (code === "DOCUMENT_EMPTY" || code === "DOCUMENT_HAS_NO_TEXT" || code === "DOCUMENT_EMPTY") {
    return json({ error: "لم يتم العثور على نص قابل للتحليل في الملف." }, 422);
  }
  if (code === "DOCUMENT_FORMAT_UNSUPPORTED") {
    return json({ error: "الصيغ المدعومة: PDF وDOCX وXLSX وXLS وCSV وTXT." }, 415);
  }
  if (code.startsWith("SCANNED_PDF_OCR_")) {
    return json({ error: "تعذرت قراءة PDF الممسوح ضوئياً عبر OCR. تحقق من وضوح الملف أو جرّب نسخة نصية." }, 422);
  }
  if (code.startsWith("OFFICE_ARCHIVE_") || code === "PDF_CONTENT_INVALID") {
    return json({ error: "الملف تالف أو محمي أو لا يطابق بنيته المعلنة." }, 422);
  }
  return json({ error: "تعذر استخراج محتوى الوثيقة بأمان." }, 422);
}

/** Stateless analysis endpoint. Uploaded bytes and extracted text are never persisted. */
export async function handleTenderAnalysisRequest(request: Request, ai?: AiBinding): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data") &&
      !contentType.toLowerCase().includes("application/json")) {
    return json({ error: "Use multipart/form-data or application/json." }, 415);
  }

  let bytes: Uint8Array;
  try { bytes = await readBoundedBody(request); }
  catch (error) { return errorResponse(error); }

  let fileName = "pasted-tender.txt";
  let extracted: { text: string; warnings: string[]; truncated: boolean; pageCount: number | null; ocrUsed: boolean; ocrProvider: string | null };

  try {
    const replay = new Request(request.url, { method: "POST", headers: request.headers, body: bytes });
    if (contentType.toLowerCase().startsWith("multipart/form-data")) {
      const form = await replay.formData();
      const upload = form.get("document");
      const pasted = form.get("text");
      if (upload && typeof upload === "object" && "arrayBuffer" in upload && "name" in upload) {
        const candidate = safeFileName((upload as File).name);
        if (!candidate || !ALLOWED_EXTENSIONS.has(extensionOf(candidate))) {
          return json({ error: "الصيغة غير مدعومة. ارفع PDF أو DOCX أو XLSX أو XLS أو CSV أو TXT." }, 415);
        }
        fileName = candidate;
        const fileBytes = new Uint8Array(await (upload as File).arrayBuffer());
        extracted = await extractDocumentText(fileName, fileBytes, ai);
      } else if (typeof pasted === "string") {
        const pastedText = pasted.trim();
        if (!pastedText) return json({ error: "أدخل نص المناقصة أو ارفع وثيقة أولاً." }, 400);
        if (pastedText.length > MAX_EXTRACTED_TEXT_CHARS) return json({ error: "النص يتجاوز الحد الأقصى المسموح." }, 413);
        extracted = { text: pastedText, warnings: [], truncated: false, pageCount: null, ocrUsed: false, ocrProvider: null };
      } else {
        return json({ error: "أرفق وثيقة أو أدخل نص المناقصة." }, 400);
      }
    } else {
      let parsed: unknown;
      try { parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
      catch { throw new Error("INVALID_JSON"); }
      const body = parsed as Record<string, unknown>;
      if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.text !== "string") {
        return json({ error: "A JSON object with a text field is required." }, 400);
      }
      const pastedText = body.text.trim();
      if (!pastedText) return json({ error: "أدخل نص المناقصة أولاً." }, 400);
      if (pastedText.length > MAX_EXTRACTED_TEXT_CHARS) return json({ error: "النص يتجاوز الحد الأقصى المسموح." }, 413);
      fileName = safeFileName(body.file_name) || fileName;
      extracted = { text: pastedText, warnings: [], truncated: false, pageCount: null, ocrUsed: false, ocrProvider: null };
    }

    if (!extracted.text.trim()) return json({ error: "لم يتم العثور على نص قابل للتحليل." }, 422);
    const data = await analyzeExtractedText(fileName, extracted.text, ai, extracted.truncated);
    return json({
      mode: data.ai_status === "validated_cloudflare_ai" ? "cloudflare_ai_with_evidence_validation" : "deterministic",
      persistence: "not_stored",
      data,
      extraction: {
        characters: extracted.text.length,
        words: extracted.text.split(/\s+/).filter(Boolean).length,
        pages: extracted.pageCount,
        ocr_used: extracted.ocrUsed,
        ocr_provider: extracted.ocrProvider,
        truncated: extracted.truncated,
        warnings: extracted.warnings,
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
