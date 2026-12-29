export const DOCUMENT_MAX_BYTES = 50 * 1024 * 1024;
export const DOCUMENT_CHUNK_BYTES = 1024 * 1024;
export const DOCUMENT_STORAGE_QUOTA_BYTES = 350 * 1024 * 1024;

const ALLOWED_EXTENSIONS = new Set(["pdf", "doc", "docx", "xls", "xlsx", "csv", "txt"]);

export interface StoredDocument {
  id: string;
  organization_id: string;
  uploaded_by: string;
  storage_path: string;
  file_name: string;
  mime_type: string;
  byte_size: number;
  sha256: string;
  chunk_count: number;
  created_at: string;
}

export interface StoreDocumentInput {
  organizationId: string;
  uploaderId: string;
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  id?: string;
}

function safeIdentifier(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,160}$/.test(value);
}

function sanitizeFileName(value: string): string {
  const name = value
    .normalize("NFKC")
    .replace(/[\\/\u0000-\u001f\u007f]/g, "_")
    .trim()
    .slice(0, 255);
  const extension = name.includes(".") ? name.split(".").pop()?.toLowerCase() : "";
  if (!name || !extension || !ALLOWED_EXTENSIONS.has(extension)) {
    throw new Error("UNSUPPORTED_DOCUMENT_TYPE");
  }
  return name;
}

function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  // Cloudflare D1 may materialize a BLOB from first() as a numeric byte array.
  if (Array.isArray(value)) {
    if (value.length < 1 || value.length > DOCUMENT_CHUNK_BYTES ||
        !value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
      throw new Error("DOCUMENT_CHUNK_INVALID");
    }
    return Uint8Array.from(value);
  }
  throw new Error("DOCUMENT_CHUNK_INVALID");
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Persist a private document as 1 MiB D1 BLOB chunks.
 * Call only after the request's Better Auth session and organization membership
 * have been verified by trusted Worker code.
 */
export async function storeDocument(
  db: D1Database,
  input: StoreDocumentInput,
): Promise<StoredDocument> {
  if (!safeIdentifier(input.organizationId) || !safeIdentifier(input.uploaderId)) {
    throw new Error("INVALID_DOCUMENT_OWNER");
  }
  if (!(input.bytes instanceof Uint8Array) || input.bytes.byteLength < 1) {
    throw new Error("EMPTY_DOCUMENT");
  }
  if (input.bytes.byteLength > DOCUMENT_MAX_BYTES) {
    throw new Error("DOCUMENT_TOO_LARGE");
  }
  if (typeof input.mimeType !== "string" || input.mimeType.length < 1 || input.mimeType.length > 127 || /[\r\n\u0000]/.test(input.mimeType)) {
    throw new Error("INVALID_DOCUMENT_MIME_TYPE");
  }

  const fileName = sanitizeFileName(input.fileName);
  const id = input.id ?? crypto.randomUUID();
  if (!safeIdentifier(id)) throw new Error("INVALID_DOCUMENT_ID");

  const storagePath = `${input.organizationId}/${input.uploaderId}/${id}/${fileName}`;
  const chunkCount = Math.ceil(input.bytes.byteLength / DOCUMENT_CHUNK_BYTES);
  const sha256 = await sha256Hex(input.bytes);
  const createdAt = new Date().toISOString();

  const statements: D1PreparedStatement[] = [
    db.prepare(`
      INSERT INTO document_objects
        (id, organization_id, uploaded_by, storage_path, file_name, mime_type,
         byte_size, sha256, chunk_count, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      id,
      input.organizationId,
      input.uploaderId,
      storagePath,
      fileName,
      input.mimeType,
      input.bytes.byteLength,
      sha256,
      chunkCount,
      createdAt,
      createdAt,
    ),
  ];

  for (let index = 0; index < chunkCount; index += 1) {
    const start = index * DOCUMENT_CHUNK_BYTES;
    const chunk = input.bytes.subarray(start, Math.min(start + DOCUMENT_CHUNK_BYTES, input.bytes.byteLength));
    statements.push(
      db.prepare(`
        INSERT INTO document_object_chunks (object_id, chunk_index, chunk_bytes)
        VALUES (?, ?, ?)
      `).bind(id, index, chunk),
    );
  }

  try {
    await db.batch(statements);
  } catch (error) {
    if (String(error).includes("DOCUMENT_STORAGE_QUOTA_EXCEEDED")) {
      throw new Error("DOCUMENT_STORAGE_QUOTA_EXCEEDED");
    }
    throw error;
  }

  return {
    id,
    organization_id: input.organizationId,
    uploaded_by: input.uploaderId,
    storage_path: storagePath,
    file_name: fileName,
    mime_type: input.mimeType,
    byte_size: input.bytes.byteLength,
    sha256,
    chunk_count: chunkCount,
    created_at: createdAt,
  };
}

/**
 * Read only within the supplied organization. The caller must still validate
 * the user's membership and role before calling this helper.
 */
export async function readDocumentBytes(
  db: D1Database,
  organizationId: string,
  documentId: string,
): Promise<{ metadata: StoredDocument; bytes: Uint8Array } | null> {
  const metadata = await db.prepare(`
    SELECT id, organization_id, uploaded_by, storage_path, file_name, mime_type,
           byte_size, sha256, chunk_count, created_at
    FROM document_objects
    WHERE id = ? AND organization_id = ?
  `).bind(documentId, organizationId).first<StoredDocument>();

  if (!metadata) return null;
  if (metadata.byte_size < 1 || metadata.byte_size > DOCUMENT_MAX_BYTES ||
      metadata.chunk_count < 1 || metadata.chunk_count > 50) {
    throw new Error("DOCUMENT_METADATA_INVALID");
  }

  const bytes = new Uint8Array(metadata.byte_size);
  let offset = 0;

  for (let index = 0; index < metadata.chunk_count; index += 1) {
    const row = await db.prepare(`
      SELECT chunk_bytes
      FROM document_object_chunks
      WHERE object_id = ? AND chunk_index = ?
    `).bind(documentId, index).first<{ chunk_bytes: ArrayBuffer | Uint8Array }>();

    if (!row) throw new Error("DOCUMENT_CHUNK_MISSING");
    const chunk = toBytes(row.chunk_bytes);
    if (chunk.byteLength < 1 || chunk.byteLength > DOCUMENT_CHUNK_BYTES ||
        offset + chunk.byteLength > bytes.byteLength) {
      throw new Error("DOCUMENT_CHUNK_INVALID");
    }
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  if (offset !== metadata.byte_size || await sha256Hex(bytes) !== metadata.sha256) {
    throw new Error("DOCUMENT_CHECKSUM_MISMATCH");
  }

  return { metadata, bytes };
}

/**
 * Only the uploader or an organization admin may delete the object.
 * Membership/role must be verified before this call.
 */
export async function deleteDocument(
  db: D1Database,
  organizationId: string,
  documentId: string,
  actorId: string,
  isOrganizationAdmin = false,
): Promise<boolean> {
  const result = await db.prepare(`
    DELETE FROM document_objects
    WHERE id = ? AND organization_id = ?
      AND (uploaded_by = ? OR ? = 1)
  `).bind(documentId, organizationId, actorId, isOrganizationAdmin ? 1 : 0).run();

  if (Number(result.meta?.changes ?? 0) > 0) return true;

  // D1 may report a zero/omitted changes count even when the DELETE committed.
  // Confirm the row state so callers do not receive a false 404 after deletion.
  const remaining = await db.prepare(
    "SELECT 1 AS present FROM document_objects WHERE id = ? AND organization_id = ? LIMIT 1",
  ).bind(documentId, organizationId).first<{ present: number }>();
  return !remaining;
}

export async function getDocumentStorageUsage(
  db: D1Database,
): Promise<number> {
  const row = await db.prepare(
    "SELECT used_bytes FROM document_storage_quota WHERE id = 1",
  ).first<{ used_bytes: number }>();

  return Number(row?.used_bytes ?? 0);
}

export async function listDocuments(
  db: D1Database,
  organizationId: string,
  limit = 50,
  offset = 0,
): Promise<{ documents: StoredDocument[]; total: number }> {
  if (!safeIdentifier(organizationId)) throw new Error("INVALID_DOCUMENT_OWNER");
  const boundedLimit = Math.max(1, Math.min(50, Math.trunc(limit) || 50));
  const boundedOffset = Math.max(0, Math.min(10000, Math.trunc(offset) || 0));
  const [count, rows] = await Promise.all([
    db.prepare(
      "SELECT COUNT(*) AS total FROM document_objects WHERE organization_id = ?",
    ).bind(organizationId).first<{ total: number }>(),
    db.prepare(`
      SELECT id, organization_id, uploaded_by, storage_path, file_name, mime_type,
             byte_size, sha256, chunk_count, created_at
      FROM document_objects
      WHERE organization_id = ?
      ORDER BY created_at DESC, id DESC
      LIMIT ? OFFSET ?
    `).bind(organizationId, boundedLimit, boundedOffset).all<StoredDocument>(),
  ]);
  return { documents: rows.results, total: Number(count?.total ?? 0) };
}
