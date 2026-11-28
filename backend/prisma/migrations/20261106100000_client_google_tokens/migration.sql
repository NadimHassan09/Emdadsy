-- client_google_tokens: per-user Google Sheets OAuth tokens
CREATE TABLE IF NOT EXISTS "client_google_tokens" (
  "id"            UUID        NOT NULL DEFAULT gen_random_uuid(),
  "user_id"       UUID        NOT NULL,
  "access_token"  TEXT        NOT NULL,
  "refresh_token" TEXT,
  "expires_at"    TIMESTAMPTZ(6) NOT NULL,
  "scope"         TEXT,
  "sheet_id"      TEXT,
  "sheet_url"     TEXT,
  "created_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  "updated_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT "client_google_tokens_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "client_google_tokens_user_id_key" UNIQUE ("user_id"),
  CONSTRAINT "client_google_tokens_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
);
