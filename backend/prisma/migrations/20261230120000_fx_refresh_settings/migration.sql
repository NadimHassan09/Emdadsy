ALTER TABLE "shipping_fx_settings"
  ADD COLUMN "refresh_hours" INTEGER NOT NULL DEFAULT 6,
  ADD COLUMN "stale_hours" INTEGER NOT NULL DEFAULT 24,
  ADD COLUMN "min_change_percent" DECIMAL(6,3) NOT NULL DEFAULT 0.5;
