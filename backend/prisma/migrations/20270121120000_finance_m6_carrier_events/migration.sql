-- Milestone 6: carrier events (D-016, D-023; FIN-0199, FIN-0200, FIN-0208, FIN-0209). Additive only.

-- Classification and staff flag on each recorded carrier event.
ALTER TABLE "carrier_shipment_events"
    ADD COLUMN "oms_order_id" UUID,
    ADD COLUMN "classification" VARCHAR(16),
    ADD COLUMN "classification_reason" VARCHAR(64),
    ADD COLUMN "needs_review" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "reviewed_at" TIMESTAMPTZ(6),
    ADD COLUMN "reviewed_by" UUID;

ALTER TABLE "carrier_shipment_events"
    ADD CONSTRAINT "carrier_shipment_events_oms_order_id_fkey"
    FOREIGN KEY ("oms_order_id") REFERENCES "oms_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "idx_carrier_events_oms_order" ON "carrier_shipment_events"("oms_order_id", "created_at" DESC);

-- Per-order switch that stops carrier updates (webhooks and polling).
ALTER TABLE "oms_orders"
    ADD COLUMN "carrier_updates_disabled_at" TIMESTAMPTZ(6),
    ADD COLUMN "carrier_updates_disabled_by" UUID,
    ADD COLUMN "carrier_updates_disabled_reason" TEXT,
    ADD COLUMN "carrier_updates_disabled_auto" BOOLEAN NOT NULL DEFAULT false;

-- D-023: a COD that is Available (or later) stops carrier updates for its order. Apply it to
-- orders that already reached that point before this migration.
UPDATE "oms_orders" o
SET "carrier_updates_disabled_at" = CURRENT_TIMESTAMP,
    "carrier_updates_disabled_reason" = 'COD was Available before carrier events were classified (D-023).',
    "carrier_updates_disabled_auto" = true
FROM "cod_records" c
WHERE c."oms_order_id" = o."id"
  AND c."status" IN ('available', 'paid_out', 'settled')
  AND o."carrier_updates_disabled_at" IS NULL;
