PRAGMA foreign_keys = ON;

-- D1 Free has a 500 MB per-database limit and a 2 MB maximum BLOB/row size.
-- Store private files as 1 MiB chunks and reserve headroom for application data.
CREATE TABLE IF NOT EXISTS document_storage_quota (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  used_bytes INTEGER NOT NULL DEFAULT 0
    CHECK (used_bytes >= 0 AND used_bytes <= 367001600)
);

INSERT OR IGNORE INTO document_storage_quota (id, used_bytes) VALUES (1, 0);

CREATE TABLE IF NOT EXISTS document_objects (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  uploaded_by TEXT NOT NULL,
  storage_path TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255),
  mime_type TEXT NOT NULL CHECK (length(mime_type) BETWEEN 1 AND 127),
  byte_size INTEGER NOT NULL CHECK (byte_size BETWEEN 1 AND 52428800),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  chunk_count INTEGER NOT NULL CHECK (chunk_count BETWEEN 1 AND 50),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (uploaded_by) REFERENCES "user"(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS document_objects_org_created_idx
  ON document_objects (organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS document_objects_org_uploader_idx
  ON document_objects (organization_id, uploaded_by, created_at DESC);

CREATE TABLE IF NOT EXISTS document_object_chunks (
  object_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL CHECK (chunk_index BETWEEN 0 AND 49),
  chunk_bytes BLOB NOT NULL CHECK (length(chunk_bytes) BETWEEN 1 AND 1048576),
  PRIMARY KEY (object_id, chunk_index),
  FOREIGN KEY (object_id) REFERENCES document_objects(id) ON DELETE CASCADE
);

CREATE TRIGGER IF NOT EXISTS document_objects_quota_before_insert
BEFORE INSERT ON document_objects
BEGIN
  SELECT CASE
    WHEN (SELECT used_bytes FROM document_storage_quota WHERE id = 1) + NEW.byte_size > 367001600
    THEN RAISE(ABORT, 'DOCUMENT_STORAGE_QUOTA_EXCEEDED')
  END;
END;

CREATE TRIGGER IF NOT EXISTS document_objects_quota_after_insert
AFTER INSERT ON document_objects
BEGIN
  UPDATE document_storage_quota
  SET used_bytes = used_bytes + NEW.byte_size
  WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS document_objects_quota_after_delete
AFTER DELETE ON document_objects
BEGIN
  UPDATE document_storage_quota
  SET used_bytes = MAX(0, used_bytes - OLD.byte_size)
  WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS document_objects_byte_size_immutable
BEFORE UPDATE OF byte_size ON document_objects
BEGIN
  SELECT RAISE(ABORT, 'DOCUMENT_BYTE_SIZE_IMMUTABLE');
END;
