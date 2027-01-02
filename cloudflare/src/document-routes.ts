import {
  DOCUMENT_MAX_BYTES,
  deleteDocument,
  listDocuments,
  readDocumentBytes,
  storeDocument,
} from "./document-storage.ts";
import { findOrganizationMembership } from "./tenant-authorization.ts";

type SessionLookup = (headers: Headers) => Promise<{ user?: { id?: string } } | null>;

// Bound upload buffering per Worker isolate. A 25 MiB upload can temporarily
// require more than 25 MiB while the growable buffer is expanded and hashed.
// Worker isolates are independent; this guard prevents concurrent large bodies
// from multiplying that peak inside one isolate without lowering the file limit.
let activeDocumentUploads = 0;
const MAX_CONCURRENT_DOCUMENT_UPLOADS_PER_ISOLATE = 1;

function corsHeaders(request: Request, allowedOrigin?: string): Headers {
  const headers = new Headers();
  const origin = request.headers.get("Origin");
  if (!origin || !allowedOrigin) return headers;
  try {
    if (origin === new URL(allowedOrigin).origin) {
      headers.set("Access-Control-Allow-Origin", origin);
      headers.set("Vary", "Origin");
    }
  } catch {
    // An invalid configured origin fails closed.
  }
  return headers;
}

const json = (data: unknown, status = 200, request?: Request, allowedOrigin?: string) => {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  });
  if (request) {
    for (const [name, value] of corsHeaders(request, allowedOrigin)) headers.set(name, value);
  }
  return Response.json(data, { status, headers });
};

function decodeFileName(value: string | null): string {
  if (!value) throw new Error("DOCUMENT_FILE_NAME_REQUIRED");
  try {
    return decodeURIComponent(value);
  } catch {
    throw new Error("INVALID_DOCUMENT_FILE_NAME");
  }
}

function parseBoundedQuery(value: string | null, fallback: number, max: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, max);
}

/**
 * Read an upload incrementally so a missing or dishonest Content-Length header
 * cannot make the Worker buffer an unbounded request body before enforcing the
 * documented 25 MiB limit.
 */
async function readBoundedRequestBody(request: Request, maxBytes: number): Promise<Uint8Array> {
  if (!request.body) return new Uint8Array();

  const declaredLength = request.headers.get("Content-Length");
  const declaredSize = declaredLength === null ? null : Number(declaredLength);
  if (declaredSize !== null &&
      (!Number.isSafeInteger(declaredSize) || declaredSize < 0 || declaredSize > maxBytes)) {
    throw new Error(declaredSize > maxBytes ? "DOCUMENT_TOO_LARGE" : "DOCUMENT_INVALID_LENGTH");
  }

  // Most browser uploads include Content-Length. Allocate exactly once in that
  // case; chunked uploads grow geometrically without retaining a second chunks array.
  let buffer = declaredSize === null
    ? new Uint8Array(Math.min(1024 * 1024, maxBytes))
    : new Uint8Array(declaredSize);
  const reader = request.body.getReader();
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const required = total + value.byteLength;
      if (required > maxBytes || (declaredSize !== null && required > declaredSize)) {
        try { await reader.cancel(); } catch { /* the size limit remains authoritative */ }
        throw new Error("DOCUMENT_TOO_LARGE");
      }
      if (required > buffer.byteLength) {
        const capacity = Math.min(maxBytes, Math.max(required, buffer.byteLength * 2));
        const expanded = new Uint8Array(capacity);
        expanded.set(buffer.subarray(0, total));
        buffer = expanded;
      }
      buffer.set(value, total);
      total = required;
    }
  } finally {
    reader.releaseLock();
  }
  if (declaredSize !== null && total !== declaredSize) {
    throw new Error("DOCUMENT_INVALID_LENGTH");
  }
  return buffer.subarray(0, total);
}

function isOrganizationAdmin(role: string): boolean {
  return ["owner", "admin", "organization_admin"].includes(role.toLowerCase());
}

/**
 * Private document API. This module never trusts a user ID supplied by the
 * caller: identity comes only from the Better Auth session cookie.
 */
export async function handlePrivateDocumentRequest(
  request: Request,
  db: D1Database,
  organizationId: string,
  documentId: string | null,
  getSession: SessionLookup,
  allowedOrigin?: string,
): Promise<Response> {
  const respond = (data: unknown, status = 200) => json(data, status, request, allowedOrigin);
  if (!organizationId || organizationId.length > 160 || !/^[A-Za-z0-9_-]+$/.test(organizationId)) {
    return respond({ error: "Not found" }, 404);
  }

  const session = await getSession(request.headers);
  const userId = session?.user?.id;
  if (!userId) return respond({ error: "Authentication required" }, 401);

  const membership = await findOrganizationMembership(db, organizationId, userId);
  if (!membership) return respond({ error: "Not found" }, 404);

  const admin = isOrganizationAdmin(membership.role);
  const url = new URL(request.url);

  if (!documentId) {
    if (request.method === "GET") {
      const limit = parseBoundedQuery(url.searchParams.get("limit"), 50, 50);
      const offset = parseBoundedQuery(url.searchParams.get("offset"), 0, 10000);
      const result = await listDocuments(db, organizationId, limit, offset);
      return respond({
        data: result.documents,
        pagination: {
          total: result.total,
          limit,
          offset,
          has_more: offset + result.documents.length < result.total,
        },
      });
    }

    if (request.method === "POST") {
      if (activeDocumentUploads >= MAX_CONCURRENT_DOCUMENT_UPLOADS_PER_ISOLATE) {
        return respond({ error: "Another document upload is already in progress. Retry shortly." }, 429);
      }
      activeDocumentUploads += 1;
      try {
        const contentLength = request.headers.get("content-length");
        if (contentLength !== null) {
          const declaredLength = Number(contentLength);
          if (!Number.isSafeInteger(declaredLength) || declaredLength < 0) {
            return respond({ error: "Invalid content length" }, 400);
          }
          if (declaredLength > DOCUMENT_MAX_BYTES) {
            return respond({ error: "Document exceeds the 25 MiB limit" }, 413);
          }
        }

        let bytes: Uint8Array;
        try {
          bytes = await readBoundedRequestBody(request, DOCUMENT_MAX_BYTES);
        } catch (error) {
          if (error instanceof Error && error.message === "DOCUMENT_TOO_LARGE") {
            return respond({ error: "Document exceeds the 25 MiB limit" }, 413);
          }
          return respond({ error: "Unable to read document body" }, 400);
        }
        if (bytes.byteLength < 1) return respond({ error: "Empty document" }, 400);
        if (bytes.byteLength > DOCUMENT_MAX_BYTES) {
          return respond({ error: "Document exceeds the 25 MiB limit" }, 413);
        }

        let fileName: string;
        try {
          fileName = decodeFileName(request.headers.get("x-file-name"));
        } catch (error) {
          return respond({ error: error instanceof Error ? error.message : "Invalid file name" }, 400);
        }

        try {
          const stored = await storeDocument(db, {
            organizationId,
            uploaderId: userId,
            fileName,
            mimeType: request.headers.get("content-type") || "application/octet-stream",
            bytes,
          });
          return respond({ data: stored }, 201);
        } catch (error) {
          const reason = error instanceof Error ? error.message : "";
          if (reason === "UNSUPPORTED_DOCUMENT_TYPE") {
            return respond({ error: "Unsupported document type" }, 415);
          }
          if (reason === "DOCUMENT_STORAGE_QUOTA_EXCEEDED") {
            return respond({ error: "Private document storage quota reached" }, 507);
          }
          if (reason === "DOCUMENT_TOO_LARGE") {
            return respond({ error: "Document exceeds the 25 MiB limit" }, 413);
          }
          if (reason === "EMPTY_DOCUMENT") return respond({ error: "Empty document" }, 400);
          return respond({ error: "Unable to store document" }, 503);
        }
      } finally {
        activeDocumentUploads -= 1;
      }
    }

    return respond({ error: "Method not allowed" }, 405);
  }

  if (!/^[A-Za-z0-9_-]{1,160}$/.test(documentId)) {
    return respond({ error: "Not found" }, 404);
  }

  if (request.method === "GET") {
    try {
      const result = await readDocumentBytes(db, organizationId, documentId);
      if (!result) return respond({ error: "Not found" }, 404);
      const asciiName = result.metadata.file_name.replace(/[^A-Za-z0-9._-]/g, "_");
      const encodedName = encodeURIComponent(result.metadata.file_name).replace(/['()*]/g, (char) =>
        `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
      );
      return new Response(result.bytes, {
        status: 200,
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(result.bytes.byteLength),
          "Content-Disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${encodedName}`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
          "Referrer-Policy": "strict-origin-when-cross-origin",
          ...Object.fromEntries(corsHeaders(request, allowedOrigin)),
        },
      });
    } catch {
      return respond({ error: "Unable to verify document integrity" }, 503);
    }
  }

  if (request.method === "DELETE") {
    const deleted = await deleteDocument(db, organizationId, documentId, userId, admin);
    return deleted
      ? new Response(null, {
          status: 204,
          headers: {
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "strict-origin-when-cross-origin",
            ...Object.fromEntries(corsHeaders(request, allowedOrigin)),
          },
        })
      : respond({ error: "Not found" }, 404);
  }

  return respond({ error: "Method not allowed" }, 405);
}
