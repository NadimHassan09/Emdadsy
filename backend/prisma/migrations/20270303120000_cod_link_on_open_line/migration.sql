-- D-170 (2026-12-28): an order that came back, went on an open settlement as a returned order and was then delivered
-- is paid by the same line. The line took the COD amount but could not take the COD itself, so the COD stayed
-- Available after the payment. Same function as 20270301120000 except for the block marked D-170. No row changes.
CREATE OR REPLACE FUNCTION fn_settlement_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v settlements%ROWTYPE;
    v_cod_currency text;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'A settlement line is never deleted (remove it instead).' USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v FROM settlements WHERE id = NEW.settlement_id;
    IF v.status IN ('settled', 'cancelled') THEN
        RAISE EXCEPTION 'The lines of a % settlement cannot change.', v.status USING ERRCODE = 'P0001';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.currency IS DISTINCT FROM OLD.currency THEN
        RAISE EXCEPTION 'A settlement line keeps its currency.' USING ERRCODE = 'P0001';
    END IF;
    IF (NEW.currency = 'SYP_NEW' AND v.syp_paid_at IS NOT NULL) OR (NEW.currency = 'USD' AND v.usd_paid_at IS NOT NULL) THEN
        RAISE EXCEPTION 'The paid currency of a settlement cannot change.' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.currency = 'SYP_NEW' AND v.status = 'issued' AND v.rate_fixed_at IS NULL THEN
        RAISE EXCEPTION 'This settlement was issued without lira. Lira lines go on the next one.' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.cod_record_id IS NOT NULL THEN
        SELECT currency INTO v_cod_currency FROM cod_records WHERE id = NEW.cod_record_id;
        IF (v_cod_currency = 'SYP_NEW') IS DISTINCT FROM (NEW.currency = 'SYP_NEW') THEN
            RAISE EXCEPTION 'A settlement line uses the currency of its COD.' USING ERRCODE = 'P0001';
        END IF;
    END IF;
    IF TG_OP = 'UPDATE' AND (NEW.settlement_id IS DISTINCT FROM OLD.settlement_id
        OR NEW.source_id IS DISTINCT FROM OLD.source_id
        OR NEW.line_type IS DISTINCT FROM OLD.line_type) THEN
        RAISE EXCEPTION 'A settlement line keeps its settlement and source.' USING ERRCODE = 'P0001';
    END IF;
    -- D-170: a line without a COD may take the Available COD of its own order, once. It never changes or loses it.
    IF TG_OP = 'UPDATE' AND NEW.cod_record_id IS DISTINCT FROM OLD.cod_record_id
        AND NOT (OLD.cod_record_id IS NULL AND OLD.source_type = 'oms_order' AND EXISTS (
            SELECT 1 FROM cod_records c
            WHERE c.id = NEW.cod_record_id AND c.oms_order_id = OLD.source_id AND c.status = 'available')) THEN
        RAISE EXCEPTION 'A settlement line keeps its settlement and source.' USING ERRCODE = 'P0001';
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.removed_at IS NOT NULL AND NEW.removed_at IS NULL THEN
        RAISE EXCEPTION 'A removed line is added again as a new line.' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END;
$$;
