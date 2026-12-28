import {
  DOCUMENT_MAX_BYTES,
  deleteDocument,
  listDocuments,
  readDocumentBytes,
  storeDocument,
} from "./document-storage.ts";
import { findOrganizationMembership } from "./tenant-authorization.ts";

type SessionLookup = (headers: Headers) => Promise<{ user?: { id?: string } } | null>;

const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type, X-File-Name",
      "Access-Control-Max-Age": "600",
    },
  });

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
 * documented 50 MiB limit.
 */
async function readBoundedRequestBody(request: Request, maxBytes: number): Promise<Uint8Array> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* the size limit remains authoritative */ }
        throw new Error("DOCUMENT_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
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
): Promise<Response> {
  if (!organizationId || organizationId.length > 160 || !/^[A-Za-z0-9_-]+$/.test(organizationId)) {
    return json({ error: "Not found" }, 404);
  }

  const session = await getSession(request.headers);
  const userId = session?.user?.id;
  if (!userId) return json({ error: "Authentication required" }, 401);

  const membership = await findOrganizationMembership(db, organizationId, userId);
  if (!membership) return json({ error: "Not found" }, 404);

  const admin = isOrganizationAdmin(membership.role);
  const url = new URL(request.url);

  if (!documentId) {
    if (request.method === "GET") {
      const limit = parseBoundedQuery(url.searchParams.get("limit"), 50, 50);
      const offset = parseBoundedQuery(url.searchParams.get("offset"), 0, 10000);
      const result = await listDocuments(db, organizationId, limit, offset);
      return json({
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
      const contentLength = request.headers.get("content-length");
      if (contentLength !== null) {
        const declaredLength = Number(contentLength);
        if (!Number.isSafeInteger(declaredLength) || declaredLength < 0) {
          return json({ error: "Invalid content length" }, 400);
        }
        if (declaredLength > DOCUMENT_MAX_BYTES) {
          return json({ error: "Document exceeds the 50 MiB limit" }, 413);
        }
      }

      let bytes: Uint8Array;
      try {
        bytes = await readBoundedRequestBody(request, DOCUMENT_MAX_BYTES);
      } catch (error) {
        if (error instanceof Error && error.message === "DOCUMENT_TOO_LARGE") {
          return json({ error: "Document exceeds the 50 MiB limit" }, 413);
        }
        return json({ error: "Unable to read document body" }, 400);
      }
      if (bytes.byteLength < 1) return json({ error: "Empty document" }, 400);
      if (bytes.byteLength > DOCUMENT_MAX_BYTES) {
        return json({ error: "Document exceeds the 50 MiB limit" }, 413);
      }

      let fileName: string;
      try {
        fileName = decodeFileName(request.headers.get("x-file-name"));
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : "Invalid file name" }, 400);
      }

      try {
        const stored = await storeDocument(db, {
          organizationId,
          uploaderId: userId,
          fileName,
          mimeType: request.headers.get("content-type") || "application/octet-stream",
          bytes,
        });
        return json({ data: stored }, 201);
      } catch (error) {
        const reason = error instanceof Error ? error.message : "";
        if (reason === "UNSUPPORTED_DOCUMENT_TYPE") {
          return json({ error: "Unsupported document type" }, 415);
        }
        if (reason === "DOCUMENT_STORAGE_QUOTA_EXCEEDED") {
          return json({ error: "Private document storage quota reached" }, 507);
        }
        if (reason === "DOCUMENT_TOO_LARGE") {
          return json({ error: "Document exceeds the 50 MiB limit" }, 413);
        }
        if (reason === "EMPTY_DOCUMENT") return json({ error: "Empty document" }, 400);
        return json({ error: "Unable to store document" }, 503);
      }
    }

    return json({ error: "Method not allowed" }, 405);
  }

  if (!/^[A-Za-z0-9_-]{1,160}$/.test(documentId)) {
    return json({ error: "Not found" }, 404);
  }

  if (request.method === "GET") {
    try {
      const result = await readDocumentBytes(db, organizationId, documentId);
      if (!result) return json({ error: "Not found" }, 404);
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
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Content-Type, X-File-Name",
        },
      });
    } catch {
      return json({ error: "Unable to verify document integrity" }, 503);
    }
  }

  if (request.method === "DELETE") {
    const deleted = await deleteDocument(db, organizationId, documentId, userId, admin);
    return deleted ? new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": "*" } }) : json({ error: "Not found" }, 404);
  }

  return json({ error: "Method not allowed" }, 405);
}
