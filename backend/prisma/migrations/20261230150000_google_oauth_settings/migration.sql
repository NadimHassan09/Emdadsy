-- CreateTable
CREATE TABLE "google_oauth_settings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "encrypted_client_id" TEXT,
    "encrypted_client_secret" TEXT,
    "redirect_uri" TEXT,
    "last_test_at" TIMESTAMPTZ(6),
    "last_test_status" VARCHAR(16),
    "last_test_error" TEXT,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "google_oauth_settings_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "google_oauth_settings"
    ADD CONSTRAINT "google_oauth_settings_updated_by_user_id_fkey"
    FOREIGN KEY ("updated_by_user_id")
    REFERENCES "users"("id")
    ON DELETE SET NULL
    ON UPDATE CASCADE;
