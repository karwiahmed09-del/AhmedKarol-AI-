-- Rate limiting for one-time legacy password migration; keys are SHA-256(email + client IP).
CREATE TABLE IF NOT EXISTS legacy_password_migration_attempts (
  key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  window_started_at INTEGER NOT NULL,
  blocked_until INTEGER NOT NULL DEFAULT 0
);
