-- M1-04: Flexible cycle count schedules (1..365 days + run time in Asia/Damascus)
-- and optional per-product schedule overrides. Additive only.

ALTER TABLE cycle_count_schedules
  DROP CONSTRAINT IF EXISTS cycle_count_schedules_interval_days_chk;

ALTER TABLE cycle_count_schedules
  ADD CONSTRAINT cycle_count_schedules_interval_days_chk
  CHECK (interval_days >= 1 AND interval_days <= 365);

ALTER TABLE cycle_count_schedules
  ADD COLUMN IF NOT EXISTS run_hour INTEGER NOT NULL DEFAULT 9,
  ADD COLUMN IF NOT EXISTS run_minute INTEGER NOT NULL DEFAULT 0;

ALTER TABLE cycle_count_schedules
  DROP CONSTRAINT IF EXISTS cycle_count_schedules_run_time_chk;

ALTER TABLE cycle_count_schedules
  ADD CONSTRAINT cycle_count_schedules_run_time_chk
  CHECK (run_hour >= 0 AND run_hour <= 23 AND run_minute >= 0 AND run_minute <= 59);

CREATE TABLE IF NOT EXISTS cycle_count_product_schedules (
  id             UUID          NOT NULL DEFAULT gen_random_uuid(),
  company_id     UUID          NOT NULL,
  warehouse_id   UUID          NOT NULL,
  product_id     UUID          NOT NULL,
  interval_days  INTEGER       NOT NULL,
  run_hour       INTEGER       NOT NULL DEFAULT 9,
  run_minute     INTEGER       NOT NULL DEFAULT 0,
  enabled        BOOLEAN       NOT NULL DEFAULT true,
  last_run_at    TIMESTAMPTZ(6),
  next_run_at    TIMESTAMPTZ(6),
  created_by     UUID          NOT NULL,
  created_at     TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT cycle_count_product_schedules_pkey PRIMARY KEY (id),
  CONSTRAINT cycle_count_product_schedules_company_id_fkey
    FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT cycle_count_product_schedules_warehouse_id_fkey
    FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT cycle_count_product_schedules_product_id_fkey
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT cycle_count_product_schedules_created_by_fkey
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT cycle_count_product_schedules_interval_days_chk
    CHECK (interval_days >= 1 AND interval_days <= 365),
  CONSTRAINT cycle_count_product_schedules_run_time_chk
    CHECK (run_hour >= 0 AND run_hour <= 23 AND run_minute >= 0 AND run_minute <= 59)
);

CREATE UNIQUE INDEX IF NOT EXISTS cycle_count_product_schedules_company_wh_product_uidx
  ON cycle_count_product_schedules (company_id, warehouse_id, product_id);

CREATE INDEX IF NOT EXISTS idx_cycle_count_product_schedules_due
  ON cycle_count_product_schedules (enabled, next_run_at)
  WHERE (enabled = true);
