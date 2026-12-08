-- AI assistant (PR 1): chat history per user. Read-only assistant; no business data is stored here.
CREATE TABLE IF NOT EXISTS "ai_assistant_chat_sessions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "company_id" UUID REFERENCES "companies"("id") ON DELETE SET NULL,
  "title" VARCHAR(200),
  "messages_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "draft_report_json" JSONB,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT "ai_assistant_chat_sessions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "idx_ai_assistant_chat_sessions_user_updated"
  ON "ai_assistant_chat_sessions" ("user_id", "updated_at");
