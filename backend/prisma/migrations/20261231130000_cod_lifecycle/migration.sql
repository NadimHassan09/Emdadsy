-- Milestone 4: COD lifecycle integrity (FIN-0054, FIN-0044, FIN-0042, FIN-0048). Additive only.

-- FIN-0054 / D-002 / D-010: system statuses. `invalidated` replaces deleting a COD record;
-- `settled` is written only by the Settled settlement transition (Milestone 10).
ALTER TYPE "cod_record_status" ADD VALUE IF NOT EXISTS 'invalidated';
ALTER TYPE "cod_record_status" ADD VALUE IF NOT EXISTS 'settled';

-- FIN-0044: who invalidated the record, when and why (the record itself is never deleted).
ALTER TABLE "cod_records"
  ADD COLUMN "invalidated_at" TIMESTAMPTZ(6),
  ADD COLUMN "invalidated_by" UUID,
  ADD COLUMN "invalidation_reason" TEXT;

-- FIN-0048: a reverted return adjustment is kept and cancelled by a counter-entry linked to it.
ALTER TABLE "cod_adjustments"
  ADD COLUMN "reverses_adjustment_id" UUID;
CREATE UNIQUE INDEX "cod_adjustments_reverses_adjustment_id_key"
  ON "cod_adjustments" ("reverses_adjustment_id");
ALTER TABLE "cod_adjustments"
  ADD CONSTRAINT "cod_adjustments_reverses_adjustment_id_fkey"
  FOREIGN KEY ("reverses_adjustment_id") REFERENCES "cod_adjustments"("id")
  ON DELETE NO ACTION ON UPDATE CASCADE;

-- FIN-0042: why COD generation failed, shown with the retry action.
ALTER TABLE "oms_orders"
  ADD COLUMN "cod_generation_error" TEXT;
