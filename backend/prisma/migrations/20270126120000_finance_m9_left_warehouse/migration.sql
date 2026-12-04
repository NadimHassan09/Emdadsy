-- Milestone 9 (Eligibility), FIN-0076 (Q-09): one recorded "left the warehouse" moment per order.
-- The moment is outbound_orders.shipped_at. This trigger makes it reliable for every code path
-- (warehouse dispatch, bulk dispatch, carrier updates, direct status writes):
--   * when an outbound first reaches a left-the-warehouse status (shipped, out_for_delivery,
--     delivered, returned) from a status before departure, and no moment is recorded, it records now;
--   * once recorded, the moment is never changed or cleared (a later re-dispatch keeps the first).
-- Additive only; existing rows are not changed (historical rows without the moment are flagged by
-- the eligibility service, never guessed).

CREATE OR REPLACE FUNCTION fn_outbound_left_warehouse_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.shipped_at IS NOT NULL THEN
        NEW.shipped_at := OLD.shipped_at;
        RETURN NEW;
    END IF;
    IF NEW.shipped_at IS NULL
       AND NEW.status IN ('shipped', 'out_for_delivery', 'delivered', 'returned')
       AND (TG_OP = 'INSERT' OR OLD.status NOT IN ('shipped', 'out_for_delivery', 'delivered', 'returned')) THEN
        NEW.shipped_at := CURRENT_TIMESTAMP;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_outbound_left_warehouse_at BEFORE INSERT OR UPDATE ON "outbound_orders"
    FOR EACH ROW EXECUTE FUNCTION fn_outbound_left_warehouse_at();
