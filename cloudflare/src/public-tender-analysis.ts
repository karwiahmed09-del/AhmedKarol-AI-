import { analyzeExtractedText } from "./bid-analysis.ts";

const MAX_BODY_BYTES = 128 * 1024;
const MAX_TEXT_CHARS = 100_000;

const json = (data: unknown, status = 200) => Response.json(data, {
  status,
  headers: {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  },
});

async function readBoundedBody(request: Request): Promise<Uint8Array> {
  if (!request.body) return new Uint8Array();
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const size = Number(declared);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error("INVALID_LENGTH");
    if (size > MAX_BODY_BYTES) throw new Error("TOO_LARGE");
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        try { await reader.cancel(); } catch { /* size limit remains authoritative */ }
        throw new Error("TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

/**
 * Stateless tender-text screening. Text is processed in this request only:
 * it is not written to D1, R2, logs, or an external AI provider.
 */
export async function handlePublicTenderTextAnalysis(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return json({ error: "Content-Type must be application/json" }, 415);
  }

  let bytes: Uint8Array;
  try {
    bytes = await readBoundedBody(request);
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "TOO_LARGE") return json({ error: "Request exceeds the 128 KiB limit" }, 413);
    return json({ error: "Invalid request length" }, 400);
  }

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return json({ error: "Invalid JSON or UTF-8 request" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ error: "A JSON object is required" }, 400);
  }
  const input = body as Record<string, unknown>;
  if (typeof input.text !== "string" || !input.text.trim()) {
    return json({ error: "Tender text is required" }, 400);
  }
  if (input.text.length > MAX_TEXT_CHARS) {
    return json({ error: "Tender text exceeds the 100,000 character limit" }, 413);
  }
  const fileName = typeof input.file_name === "string" ? input.file_name.trim() : "pasted-tender-text.txt";
  if (!fileName || fileName.length > 120 || /[\\/\u0000-\u001f]/.test(fileName)) {
    return json({ error: "Invalid document name" }, 400);
  }

  try {
    const data = await analyzeExtractedText(fileName, input.text, undefined, false);
    return json({
      data,
      mode: "deterministic",
      persistence: "not_stored",
      privacy: "The submitted text is processed for this request and is not persisted by this endpoint.",
    });
  } catch {
    return json({ error: "Tender analysis failed safely. Please verify the text and retry." }, 422);
  }
}
