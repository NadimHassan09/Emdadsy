-- Milestone 5: shipping fee and carrier cost (FIN-0023, FIN-0031, FIN-0035, FIN-0213). Additive only.

-- FIN-0023: a custom pricing group keeps its own weight policy.
ALTER TABLE "shipping_fee_groups"
  ADD COLUMN "base_weight_kg" DECIMAL(12,4),
  ADD COLUMN "increment_kg" DECIMAL(12,4),
  ADD COLUMN "increment_charge" DECIMAL(15,4);

-- FIN-0031: why a value is missing (shipping fee skip reason, missing carrier cost reason).
ALTER TABLE "finance_missing_values" ADD COLUMN "reason" VARCHAR(60);

-- FIN-0035 / FIN-0213 / FIN-0039: manual carrier cost, admin exchange rate, stored USD equivalent.
ALTER TABLE "carrier_shipments"
  ADD COLUMN "manual_cost_amount" DECIMAL(15,4),
  ADD COLUMN "manual_cost_currency" VARCHAR(8),
  ADD COLUMN "manual_cost_reason" TEXT,
  ADD COLUMN "manual_cost_at" TIMESTAMPTZ(6),
  ADD COLUMN "manual_cost_by" UUID,
  ADD COLUMN "cost_fx_rate" DECIMAL(18,6),
  ADD COLUMN "cost_fx_rate_date" DATE,
  ADD COLUMN "cost_usd" DECIMAL(15,4);
