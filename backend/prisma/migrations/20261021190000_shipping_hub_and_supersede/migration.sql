-- Staging: hub selection + superseded carrier shipments.
-- Additive and idempotent. Does not touch Production.

ALTER TABLE "outbound_orders"
  ADD COLUMN IF NOT EXISTS "shipping_hub_id" VARCHAR(64);

ALTER TABLE "oms_orders"
  ADD COLUMN IF NOT EXISTS "shipping_hub_id" VARCHAR(64);

ALTER TABLE "carrier_shipments"
  ADD COLUMN IF NOT EXISTS "superseded_at" TIMESTAMPTZ(6);
