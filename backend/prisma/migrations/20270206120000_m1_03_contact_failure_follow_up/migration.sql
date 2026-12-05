-- M1-03 (D-128, D-135): contact failures notify staff; the status never changes.
-- Additive only: a new table, a partial unique index and a trigger. No existing column changes.

CREATE TABLE IF NOT EXISTS oms_order_follow_up_flags (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    oms_order_id        UUID NOT NULL REFERENCES oms_orders(id) ON DELETE CASCADE,
    company_id          UUID NOT NULL,
    carrier_shipment_id UUID NULL,
    failure_count       INTEGER NOT NULL,
    threshold           INTEGER NOT NULL,
    flagged_at          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    cleared_at          TIMESTAMPTZ(6) NULL,
    cleared_by          UUID NULL,
    clear_reason        VARCHAR(32) NULL,
    clear_note          TEXT NULL,
    CONSTRAINT chk_oms_follow_up_flags_counts CHECK (failure_count >= 1 AND threshold >= 1),
    CONSTRAINT chk_oms_follow_up_flags_reason CHECK (
        clear_reason IS NULL
        OR clear_reason IN ('followed_up', 'postponed', 'delivered', 'return_started', 'status_changed')
    ),
    CONSTRAINT chk_oms_follow_up_flags_cleared CHECK ((cleared_at IS NULL) = (clear_reason IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_oms_follow_up_flags_order
    ON oms_order_follow_up_flags (oms_order_id, flagged_at DESC);

-- At most one open flag per order: a second evaluation cannot flag (or notify) twice.
CREATE UNIQUE INDEX IF NOT EXISTS uq_oms_follow_up_flags_open
    ON oms_order_follow_up_flags (oms_order_id) WHERE cleared_at IS NULL;

-- The flag clears when the order leaves Out for delivery, whatever path changed the status
-- (Delivered by staff, QR or carrier; a return started; any other move). The trigger only writes the
-- flag table, never the order. Legacy shipped / failed_delivery rows still count as Out for delivery.
CREATE OR REPLACE FUNCTION fn_oms_follow_up_clear_on_status()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status IS DISTINCT FROM OLD.status
       AND NEW.status::text NOT IN ('out_for_delivery', 'shipped', 'failed_delivery') THEN
        UPDATE oms_order_follow_up_flags
           SET cleared_at = now(),
               clear_reason = CASE
                   WHEN NEW.status::text = 'delivered' THEN 'delivered'
                   WHEN NEW.status::text IN ('return_pending_receipt', 'returned') THEN 'return_started'
                   ELSE 'status_changed'
               END
         WHERE oms_order_id = NEW.id
           AND cleared_at IS NULL;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_oms_follow_up_clear_on_status ON oms_orders;
CREATE TRIGGER trg_oms_follow_up_clear_on_status
    AFTER UPDATE OF status ON oms_orders
    FOR EACH ROW EXECUTE FUNCTION fn_oms_follow_up_clear_on_status();
