-- Generated from live Supabase catalog on 2026-12-26. Application schema only; secrets intentionally excluded.
PRAGMA foreign_keys = ON;

-- Better Auth D1-compatible core tables. Keep in sync with the Better Auth schema generator before production.
CREATE TABLE IF NOT EXISTS "user" (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, emailVerified INTEGER NOT NULL DEFAULT 0, image TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS "session" (id TEXT PRIMARY KEY, expiresAt INTEGER NOT NULL, token TEXT NOT NULL UNIQUE, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, ipAddress TEXT, userAgent TEXT, userId TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS "account" (id TEXT PRIMARY KEY, accountId TEXT NOT NULL, providerId TEXT NOT NULL, userId TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE, accessToken TEXT, refreshToken TEXT, idToken TEXT, accessTokenExpiresAt INTEGER, refreshTokenExpiresAt INTEGER, scope TEXT, password TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS "verification" (id TEXT PRIMARY KEY, identifier TEXT NOT NULL, value TEXT NOT NULL, expiresAt INTEGER NOT NULL, createdAt INTEGER, updatedAt INTEGER);

CREATE TABLE IF NOT EXISTS "alert_events" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-a' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  "organization_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "opportunity_id" INTEGER,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL DEFAULT '',
  "source_url" TEXT,
  "read_at" TEXT,
  "created_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  "match_key" TEXT NOT NULL,
  PRIMARY KEY ("id"),
  FOREIGN KEY (opportunity_id) REFERENCES opportunities(id) ON DELETE SET NULL,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES "user"(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "bidlens_assistant_conversations" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-a' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  "organization_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "title" TEXT NOT NULL DEFAULT 'New tender discussion',
  "created_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  "updated_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  PRIMARY KEY ("id"),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES "user"(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "bidlens_assistant_messages" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-a' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  "conversation_id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "sources" TEXT NOT NULL DEFAULT '[]' CHECK ("sources" IS NULL OR json_valid("sources")),
  "created_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  PRIMARY KEY ("id"),
  FOREIGN KEY (conversation_id) REFERENCES bidlens_assistant_conversations(id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES "user"(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "bidlens_company_capabilities" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-a' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  "organization_id" TEXT NOT NULL,
  "created_by" TEXT NOT NULL,
  "company_name" TEXT NOT NULL,
  "sectors" TEXT NOT NULL DEFAULT '',
  "operating_regions" TEXT NOT NULL DEFAULT '',
  "keywords" TEXT NOT NULL DEFAULT '',
  "capabilities" TEXT NOT NULL DEFAULT '',
  "certifications" TEXT NOT NULL DEFAULT '',
  "annual_turnover" TEXT,
  "turnover_currency" TEXT NOT NULL DEFAULT 'USD',
  "created_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  "updated_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  PRIMARY KEY ("id"),
  FOREIGN KEY (created_by) REFERENCES "user"(id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  UNIQUE (organization_id)
);

CREATE TABLE IF NOT EXISTS "company_profiles" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "sectors" TEXT NOT NULL,
  "regions" TEXT NOT NULL DEFAULT '',
  "keywords" TEXT NOT NULL DEFAULT '',
  "email" TEXT,
  "created_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  "organization_id" TEXT,
  "created_by" TEXT,
  FOREIGN KEY (created_by) REFERENCES "user"(id) ON DELETE SET NULL,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "content_queue" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "title" TEXT NOT NULL,
  "format" TEXT NOT NULL,
  "brief" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "created_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now')
);

CREATE TABLE IF NOT EXISTS "notification_preferences" (
  "user_id" TEXT NOT NULL,
  "email_enabled" INTEGER NOT NULL DEFAULT 1 CHECK ("email_enabled" IN (0,1)),
  "frequency" TEXT NOT NULL DEFAULT 'daily',
  "created_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  "updated_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  PRIMARY KEY ("user_id"),
  FOREIGN KEY (user_id) REFERENCES "user"(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "opportunities" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "source" TEXT NOT NULL,
  "source_id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "buyer" TEXT,
  "category" TEXT,
  "region" TEXT,
  "published_at" TEXT,
  "deadline" TEXT,
  "estimated_value" TEXT,
  "url" TEXT NOT NULL,
  "summary" TEXT,
  "status" TEXT NOT NULL DEFAULT 'open',
  "created_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  UNIQUE (source, source_id)
);

CREATE TABLE IF NOT EXISTS "organization_invitations" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-a' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  "organization_id" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "invited_by" TEXT NOT NULL,
  "expires_at" TEXT NOT NULL,
  "accepted_at" TEXT,
  "created_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  PRIMARY KEY ("id"),
  CHECK (((length(trim(email)) >= 3) AND (length(trim(email)) <= 320))),
  FOREIGN KEY (invited_by) REFERENCES "user"(id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  UNIQUE (token_hash)
);

CREATE TABLE IF NOT EXISTS "organization_members" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-a' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  "organization_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'member',
  "created_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  PRIMARY KEY ("id"),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES "user"(id) ON DELETE CASCADE,
  UNIQUE (organization_id, user_id)
);

CREATE TABLE IF NOT EXISTS "organizations" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-a' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  "name" TEXT NOT NULL,
  "created_by" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  "updated_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  PRIMARY KEY ("id"),
  CHECK (((length(trim(name)) >= 2) AND (length(trim(name)) <= 160))),
  FOREIGN KEY (created_by) REFERENCES "user"(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS "plan_catalog" (
  "code" TEXT NOT NULL,
  "display_name" TEXT NOT NULL,
  "monthly_price_usd" TEXT,
  "features" TEXT NOT NULL DEFAULT '[]' CHECK ("features" IS NULL OR json_valid("features")),
  "is_public" INTEGER NOT NULL DEFAULT 1 CHECK ("is_public" IN (0,1)),
  PRIMARY KEY ("code")
);

CREATE TABLE IF NOT EXISTS "saved_searches" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-a' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  "organization_id" TEXT NOT NULL,
  "created_by" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "query" TEXT NOT NULL DEFAULT '',
  "region" TEXT NOT NULL DEFAULT '',
  "filters" TEXT NOT NULL DEFAULT '{}' CHECK ("filters" IS NULL OR json_valid("filters")),
  "is_active" INTEGER NOT NULL DEFAULT 1 CHECK ("is_active" IN (0,1)),
  "created_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  "updated_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  PRIMARY KEY ("id"),
  CHECK (((length(trim(name)) >= 2) AND (length(trim(name)) <= 120))),
  FOREIGN KEY (created_by) REFERENCES "user"(id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "subscriptions" (
  "organization_id" TEXT NOT NULL,
  "plan_code" TEXT NOT NULL DEFAULT 'free',
  "status" TEXT NOT NULL DEFAULT 'trialing',
  "billing_provider" TEXT,
  "provider_customer_id" TEXT,
  "provider_subscription_id" TEXT,
  "current_period_end" TEXT,
  "created_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  "updated_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  PRIMARY KEY ("organization_id"),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (plan_code) REFERENCES plan_catalog(code)
);

CREATE TABLE IF NOT EXISTS "sync_control" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT DEFAULT 1 CHECK ("id" IN (0,1)),
  "last_started_at" TEXT NOT NULL DEFAULT '2000-01-01T00:00:00.000Z',
  "last_finished_at" TEXT,
  "last_status" TEXT NOT NULL DEFAULT 'never',
  "last_error" TEXT,
  "updated_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  "ted_iteration_query" TEXT,
  "ted_iteration_next_token" TEXT,
  "ted_iteration_started_at" TEXT,
  "ted_iteration_pages_processed" INTEGER NOT NULL DEFAULT 0,
  "ted_iteration_total_notices" INTEGER,
  "ted_page_query" TEXT,
  "ted_page_number" INTEGER NOT NULL DEFAULT 1,
  "ted_page_window_index" INTEGER NOT NULL DEFAULT 1,
  "ted_page_window_total" INTEGER,
  "ted_page_pages_processed" INTEGER NOT NULL DEFAULT 0,
  "ted_page_cycle_processed" INTEGER NOT NULL DEFAULT 0,
  "ted_page_cycle_expected" INTEGER NOT NULL DEFAULT 0,
  "ted_page_cycle_started_at" TEXT,
  "ted_page_windows" TEXT CHECK ("ted_page_windows" IS NULL OR json_valid("ted_page_windows")),
  "boamp_page_offset" INTEGER NOT NULL DEFAULT 0,
  "boamp_window_from" TEXT,
  "boamp_window_to" TEXT,
  "boamp_total_count" INTEGER NOT NULL DEFAULT 0,
  "canadabuys_last_started_at" TEXT,
  "canadabuys_last_finished_at" TEXT,
  "canadabuys_last_status" TEXT,
  "canadabuys_last_error" TEXT,
  "canadabuys_last_imported" INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY ("id"),
  CHECK ((boamp_page_offset >= 0)),
  CHECK ((boamp_total_count >= 0)),
  CHECK ((canadabuys_last_imported >= 0)),
  CHECK (id)
);

CREATE TABLE IF NOT EXISTS "tender_assessments" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-a' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  "organization_id" TEXT NOT NULL,
  "created_by" TEXT NOT NULL,
  "opportunity_id" INTEGER NOT NULL,
  "fit_score" INTEGER NOT NULL,
  "readiness" TEXT NOT NULL,
  "assessment" TEXT NOT NULL DEFAULT '{}' CHECK ("assessment" IS NULL OR json_valid("assessment")),
  "created_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  PRIMARY KEY ("id"),
  CHECK (((fit_score >= 0) AND (fit_score <= 100))),
  FOREIGN KEY (created_by) REFERENCES "user"(id) ON DELETE RESTRICT,
  FOREIGN KEY (opportunity_id) REFERENCES opportunities(id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  UNIQUE (organization_id, opportunity_id)
);

CREATE TABLE IF NOT EXISTS "tender_document_analyses" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-a' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  "organization_id" TEXT NOT NULL,
  "uploaded_by" TEXT NOT NULL,
  "storage_path" TEXT NOT NULL,
  "file_name" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL DEFAULT 'application/octet-stream',
  "extraction_status" TEXT NOT NULL DEFAULT 'pending',
  "extracted_text" TEXT,
  "page_count" INTEGER,
  "word_count" INTEGER,
  "extraction_error" TEXT,
  "metadata" TEXT NOT NULL DEFAULT '{}' CHECK ("metadata" IS NULL OR json_valid("metadata")),
  "created_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  "updated_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  PRIMARY KEY ("id"),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (uploaded_by) REFERENCES "user"(id) ON DELETE CASCADE,
  UNIQUE (storage_path)
);

CREATE TABLE IF NOT EXISTS "user_profiles" (
  "id" TEXT NOT NULL,
  "full_name" TEXT NOT NULL DEFAULT '',
  "created_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  "updated_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  PRIMARY KEY ("id"),
  FOREIGN KEY (id) REFERENCES "user"(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "private_platform_admins" (
  "user_id" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  PRIMARY KEY ("user_id"),
  FOREIGN KEY (user_id) REFERENCES "user"(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "private_source_http_requests" (
  "request_id" INTEGER NOT NULL,
  "source" TEXT NOT NULL,
  "page" INTEGER NOT NULL,
  "requested_at" TEXT NOT NULL DEFAULT strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  "processed_at" TEXT,
  "status_code" INTEGER,
  "records_upserted" INTEGER,
  "error" TEXT,
  PRIMARY KEY ("request_id")
);

-- Port safe B-tree indexes; PostgreSQL GIN/trigram indexes are intentionally replaced later by a measured D1 FTS5 design.
CREATE UNIQUE INDEX IF NOT EXISTS "platform_admins_pkey" ON "platform_admins" (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS "source_http_requests_pkey" ON "source_http_requests" (request_id);
CREATE INDEX IF NOT EXISTS "alert_events_opportunity_id_idx" ON "alert_events" (opportunity_id);
CREATE INDEX IF NOT EXISTS "alert_events_organization_id_idx" ON "alert_events" (organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS "alert_events_pkey" ON "alert_events" (id);
CREATE UNIQUE INDEX IF NOT EXISTS "alert_events_user_match_key_uidx" ON "alert_events" (user_id, match_key);
CREATE INDEX IF NOT EXISTS "alert_events_user_unread_idx" ON "alert_events" (user_id, created_at DESC) WHERE (read_at IS NULL);
CREATE INDEX IF NOT EXISTS "bidlens_assistant_conversations_org_user_idx" ON "bidlens_assistant_conversations" (organization_id, user_id, updated_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS "bidlens_assistant_conversations_pkey" ON "bidlens_assistant_conversations" (id);
CREATE INDEX IF NOT EXISTS "bidlens_assistant_conversations_user_id_idx" ON "bidlens_assistant_conversations" (user_id);
CREATE INDEX IF NOT EXISTS "bidlens_assistant_messages_conversation_idx" ON "bidlens_assistant_messages" (conversation_id, created_at);
CREATE INDEX IF NOT EXISTS "bidlens_assistant_messages_organization_id_idx" ON "bidlens_assistant_messages" (organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS "bidlens_assistant_messages_pkey" ON "bidlens_assistant_messages" (id);
CREATE INDEX IF NOT EXISTS "bidlens_assistant_messages_user_id_idx" ON "bidlens_assistant_messages" (user_id);
CREATE INDEX IF NOT EXISTS "bidlens_company_capabilities_created_by_idx" ON "bidlens_company_capabilities" (created_by);
CREATE UNIQUE INDEX IF NOT EXISTS "bidlens_company_capabilities_organization_id_key" ON "bidlens_company_capabilities" (organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS "bidlens_company_capabilities_pkey" ON "bidlens_company_capabilities" (id);
CREATE INDEX IF NOT EXISTS "company_profiles_created_by_idx" ON "company_profiles" (created_by);
CREATE INDEX IF NOT EXISTS "company_profiles_org_idx" ON "company_profiles" (organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS "company_profiles_pkey" ON "company_profiles" (id);
CREATE UNIQUE INDEX IF NOT EXISTS "content_queue_pkey" ON "content_queue" (id);
CREATE UNIQUE INDEX IF NOT EXISTS "notification_preferences_pkey" ON "notification_preferences" (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS "opportunities_pkey" ON "opportunities" (id);
CREATE UNIQUE INDEX IF NOT EXISTS "opportunities_source_source_id_key" ON "opportunities" (source, source_id);
CREATE INDEX IF NOT EXISTS "opportunities_status_published_idx" ON "opportunities" (status, published_at DESC);
CREATE INDEX IF NOT EXISTS "organization_invitations_email_idx" ON "organization_invitations" (lower(email), expires_at) WHERE (accepted_at IS NULL);
CREATE INDEX IF NOT EXISTS "organization_invitations_invited_by_idx" ON "organization_invitations" (invited_by);
CREATE INDEX IF NOT EXISTS "organization_invitations_org_created_idx" ON "organization_invitations" (organization_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS "organization_invitations_pkey" ON "organization_invitations" (id);
CREATE UNIQUE INDEX IF NOT EXISTS "organization_invitations_token_hash_key" ON "organization_invitations" (token_hash);
CREATE UNIQUE INDEX IF NOT EXISTS "organization_members_organization_id_user_id_key" ON "organization_members" (organization_id, user_id);
CREATE UNIQUE INDEX IF NOT EXISTS "organization_members_pkey" ON "organization_members" (id);
CREATE INDEX IF NOT EXISTS "organization_members_user_id_idx" ON "organization_members" (user_id);
CREATE INDEX IF NOT EXISTS "organizations_created_by_idx" ON "organizations" (created_by);
CREATE UNIQUE INDEX IF NOT EXISTS "organizations_pkey" ON "organizations" (id);
CREATE UNIQUE INDEX IF NOT EXISTS "plan_catalog_pkey" ON "plan_catalog" (code);
CREATE INDEX IF NOT EXISTS "saved_searches_created_by_idx" ON "saved_searches" (created_by);
CREATE INDEX IF NOT EXISTS "saved_searches_org_active_idx" ON "saved_searches" (organization_id, is_active);
CREATE UNIQUE INDEX IF NOT EXISTS "saved_searches_pkey" ON "saved_searches" (id);
CREATE UNIQUE INDEX IF NOT EXISTS "subscriptions_pkey" ON "subscriptions" (organization_id);
CREATE INDEX IF NOT EXISTS "subscriptions_plan_code_idx" ON "subscriptions" (plan_code);
CREATE UNIQUE INDEX IF NOT EXISTS "sync_control_pkey" ON "sync_control" (id);
CREATE INDEX IF NOT EXISTS "tender_assessments_created_by_idx" ON "tender_assessments" (created_by);
CREATE INDEX IF NOT EXISTS "tender_assessments_opportunity_id_idx" ON "tender_assessments" (opportunity_id);
CREATE INDEX IF NOT EXISTS "tender_assessments_org_created_idx" ON "tender_assessments" (organization_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS "tender_assessments_organization_id_opportunity_id_key" ON "tender_assessments" (organization_id, opportunity_id);
CREATE UNIQUE INDEX IF NOT EXISTS "tender_assessments_pkey" ON "tender_assessments" (id);
CREATE INDEX IF NOT EXISTS "tender_document_analyses_org_created_idx" ON "tender_document_analyses" (organization_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS "tender_document_analyses_pkey" ON "tender_document_analyses" (id);
CREATE UNIQUE INDEX IF NOT EXISTS "tender_document_analyses_storage_path_key" ON "tender_document_analyses" (storage_path);
CREATE INDEX IF NOT EXISTS "tender_document_analyses_uploaded_by_idx" ON "tender_document_analyses" (uploaded_by);
CREATE UNIQUE INDEX IF NOT EXISTS "user_profiles_pkey" ON "user_profiles" (id);

-- Security note: every D1 request must enforce tenant membership and roles in Worker code. D1 does not implement PostgreSQL RLS.
-- Never copy private.runtime_secrets values into this database.
