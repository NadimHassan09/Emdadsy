-- Milestone 14: permanent deletion of cancelled OMS orders (FIN-0190, D-014). Additive only.
-- One append-only row per permanently deleted order; evidence only, never used to restore.

CREATE TABLE "oms_deleted_order_archive" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "oms_order_id" UUID NOT NULL,
    "order_number" TEXT NOT NULL,
    "company_id" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "cancelled_from_status" TEXT,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancellation_reason" TEXT,
    "deletion_reason" TEXT NOT NULL,
    "deleted_by" UUID NOT NULL,
    "deleted_by_role" TEXT NOT NULL,
    "deleted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "outbound_order_id" UUID,
    "outbound_deleted" BOOLEAN NOT NULL DEFAULT false,
    "snapshot" JSONB NOT NULL,

    CONSTRAINT "oms_deleted_order_archive_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "idx_oms_deleted_order_archive_company" ON "oms_deleted_order_archive"("company_id", "deleted_at" DESC);
CREATE INDEX "idx_oms_deleted_order_archive_order" ON "oms_deleted_order_archive"("oms_order_id");

-- Append-only: rows are never changed or removed (same guard as inventory_ledger).
CREATE OR REPLACE FUNCTION fn_oms_deleted_order_archive_immutable()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'oms_deleted_order_archive is append-only: % on row % is forbidden', TG_OP, OLD.id;
END;
$$;

CREATE TRIGGER trg_oms_deleted_order_archive_no_update BEFORE UPDATE ON "oms_deleted_order_archive"
    FOR EACH ROW EXECUTE FUNCTION fn_oms_deleted_order_archive_immutable();
CREATE TRIGGER trg_oms_deleted_order_archive_no_delete BEFORE DELETE ON "oms_deleted_order_archive"
    FOR EACH ROW EXECUTE FUNCTION fn_oms_deleted_order_archive_immutable();
