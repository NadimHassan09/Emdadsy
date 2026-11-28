-- Super Admin configurable interval between manual backup starts (default 15 minutes).
ALTER TABLE "backup_storage_settings"
ADD COLUMN IF NOT EXISTS "manual_cooldown_sec" INTEGER NOT NULL DEFAULT 900;
