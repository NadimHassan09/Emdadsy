-- M1-09: AI-Powered Reports tables (additive-only)

CREATE TABLE IF NOT EXISTS "ai_provider_configs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "provider_type" VARCHAR(32) NOT NULL,
  "display_name" VARCHAR(120) NOT NULL,
  "protocol" VARCHAR(32) NOT NULL DEFAULT 'openai_compatible',
  "base_url" TEXT,
  "model" VARCHAR(160) NOT NULL,
  "encrypted_api_key" TEXT,
  "api_key_masked" VARCHAR(64),
  "has_api_key" BOOLEAN NOT NULL DEFAULT FALSE,
  "priority" INTEGER NOT NULL DEFAULT 0,
  "enabled" BOOLEAN NOT NULL DEFAULT TRUE,
  "timeout_ms" INTEGER NOT NULL DEFAULT 45000,
  "last_test_at" TIMESTAMPTZ(6),
  "last_test_status" VARCHAR(16),
  "last_test_error" TEXT,
  "discovered_models" JSONB,
  "created_by" UUID REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_by" UUID REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT "ai_provider_configs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "idx_ai_provider_configs_enabled_priority"
  ON "ai_provider_configs" ("enabled", "priority");

CREATE TABLE IF NOT EXISTS "ai_report_templates" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID REFERENCES "companies"("id") ON DELETE CASCADE,
  "name" VARCHAR(160) NOT NULL,
  "description" TEXT,
  "instructions" TEXT NOT NULL,
  "query_spec_json" JSONB NOT NULL,
  "default_filters_json" JSONB,
  "supported_formats" JSONB NOT NULL DEFAULT '["pdf","xlsx","csv"]'::jsonb,
  "preferred_format" VARCHAR(16) NOT NULL DEFAULT 'pdf',
  "source" VARCHAR(24) NOT NULL DEFAULT 'manual',
  "created_by" UUID REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_by" UUID REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT "ai_report_templates_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "idx_ai_report_templates_company_created"
  ON "ai_report_templates" ("company_id", "created_at");

CREATE TABLE IF NOT EXISTS "ai_report_runs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID REFERENCES "companies"("id") ON DELETE SET NULL,
  "requested_by" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "requested_by_name" VARCHAR(160),
  "source_type" VARCHAR(24) NOT NULL,
  "builtin_key" VARCHAR(64),
  "template_id" UUID REFERENCES "ai_report_templates"("id") ON DELETE SET NULL,
  "chat_session_id" UUID,
  "title" VARCHAR(200) NOT NULL,
  "output_format" VARCHAR(16) NOT NULL,
  "status" VARCHAR(24) NOT NULL DEFAULT 'pending',
  "provider_id" UUID REFERENCES "ai_provider_configs"("id") ON DELETE SET NULL,
  "provider_type" VARCHAR(32),
  "provider_name" VARCHAR(120),
  "model" VARCHAR(160),
  "query_spec_json" JSONB,
  "filters_json" JSONB,
  "row_count" INTEGER,
  "summary_text" TEXT,
  "file_name" VARCHAR(255),
  "file_path" TEXT,
  "file_size" INTEGER,
  "file_hash" VARCHAR(128),
  "mime_type" VARCHAR(128),
  "error_message" TEXT,
  "duration_ms" INTEGER,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  "completed_at" TIMESTAMPTZ(6),
  "expires_at" TIMESTAMPTZ(6),
  CONSTRAINT "ai_report_runs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "idx_ai_report_runs_company_created"
  ON "ai_report_runs" ("company_id", "created_at");
CREATE INDEX IF NOT EXISTS "idx_ai_report_runs_user_created"
  ON "ai_report_runs" ("requested_by", "created_at");
CREATE INDEX IF NOT EXISTS "idx_ai_report_runs_expires"
  ON "ai_report_runs" ("expires_at");

CREATE TABLE IF NOT EXISTS "ai_report_chat_sessions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "company_id" UUID REFERENCES "companies"("id") ON DELETE SET NULL,
  "title" VARCHAR(200),
  "messages_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "draft_spec_json" JSONB,
  "preferred_format" VARCHAR(16) NOT NULL DEFAULT 'pdf',
  "ready_to_generate" BOOLEAN NOT NULL DEFAULT FALSE,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT "ai_report_chat_sessions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "idx_ai_report_chat_sessions_user_updated"
  ON "ai_report_chat_sessions" ("user_id", "updated_at");
