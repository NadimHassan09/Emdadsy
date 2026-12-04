-- Milestone 7: cancellation and revert (FIN-0181..FIN-0188, FIN-0192..FIN-0197, FIN-0204, FIN-0216).
-- Additive: one new column on oms_orders and one new table. The only data change copies the existing
-- rejection reason of rejected (cancelled) orders into the new cancellation reason column.

-- FIN-0181 / FIN-0183: the reason of the current cancellation, shown in OMS Orders.
ALTER TABLE "oms_orders" ADD COLUMN "cancellation_reason" TEXT;

UPDATE "oms_orders"
   SET "cancellation_reason" = "rejection_reason"
 WHERE "status" = 'cancelled' AND "rejection_reason" IS NOT NULL AND "cancellation_reason" IS NULL;

-- FIN-0196: one record per cancellation, written in the cancel transaction and read by the revert.
CREATE TABLE oms_order_cancellations (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "oms_order_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "outbound_order_id" UUID,
    "actor_kind" TEXT NOT NULL,
    "actor_id" UUID,
    "source" TEXT NOT NULL,
    "reason" TEXT,
    "oms_status_before" TEXT NOT NULL,
    "outbound_status_before" TEXT,
    "delivered_before" BOOLEAN NOT NULL DEFAULT false,
    "reservations_released" INTEGER NOT NULL DEFAULT 0,
    "stock_state" TEXT NOT NULL DEFAULT 'none',
    "stock_movements" JSONB NOT NULL DEFAULT '[]',
    "stock_restored_at" TIMESTAMPTZ(6),
    "stock_restored_by" UUID,
    "cod_record_id" UUID,
    "cod_status_before" TEXT,
    "cod_invalidated" BOOLEAN NOT NULL DEFAULT false,
    "shipment" JSONB,
    "live_shipment" BOOLEAN NOT NULL DEFAULT false,
    "shipment_reviewed_at" TIMESTAMPTZ(6),
    "shipment_reviewed_by" UUID,
    "shipment_review_note" TEXT,
    "carrier_cancel_requested" BOOLEAN NOT NULL DEFAULT false,
    "carrier_cancel_result" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reverted_at" TIMESTAMPTZ(6),
    "reverted_by" UUID,
    "revert_reason" TEXT,
    "revert_stock_movements" JSONB,
    "revert_cod_status" TEXT,

    CONSTRAINT "oms_order_cancellations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "oms_order_cancellations_oms_order_id_fkey" FOREIGN KEY ("oms_order_id")
        REFERENCES "oms_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "chk_oms_cancellation_actor_kind" CHECK ("actor_kind" IN ('staff', 'client', 'system')),
    CONSTRAINT "chk_oms_cancellation_stock_state" CHECK ("stock_state" IN ('none', 'restored', 'awaiting_return'))
);

CREATE INDEX "idx_oms_cancellations_order" ON oms_order_cancellations("oms_order_id", "created_at" DESC);
CREATE INDEX "idx_oms_cancellations_live_shipment" ON oms_order_cancellations("company_id")
    WHERE "live_shipment" = true AND "shipment_reviewed_at" IS NULL AND "reverted_at" IS NULL;
-- At most one open (not reverted) cancellation per order.
CREATE UNIQUE INDEX "uq_oms_cancellations_open" ON oms_order_cancellations("oms_order_id") WHERE "reverted_at" IS NULL;

-- Row-level security: the same policies as the finance and billing tables (D-030).
CALL apply_finance_rls_policies('oms_order_cancellations');
ALTER TABLE oms_order_cancellations ENABLE ROW LEVEL SECURITY;
ALTER TABLE oms_order_cancellations FORCE ROW LEVEL SECURITY;
