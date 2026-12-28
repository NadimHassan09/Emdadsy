-- D-160 New Syrian lira. Additive only: no existing order, COD, settlement or line is updated.
-- The database defaults stay 'USD' so the previous image still works after a rollback.

CREATE TABLE fx_rates (
    id              UUID           NOT NULL DEFAULT gen_random_uuid(),
    source          VARCHAR(16)    NOT NULL,
    bulletin_date   DATE,
    buy             DECIMAL(18,6),
    sell            DECIMAL(18,6),
    -- NEW lira for one US dollar (138.50), never the old pound.
    new_syp_per_usd DECIMAL(18,6)  NOT NULL,
    status          VARCHAR(20)    NOT NULL,
    note            TEXT,
    created_by      UUID,
    created_at      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    decided_by      UUID,
    decided_at      TIMESTAMPTZ(6),
    CONSTRAINT fx_rates_pkey PRIMARY KEY (id),
    CONSTRAINT fx_rates_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fx_rates_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT chk_fx_rates_source CHECK (source IN ('cbs_bulletin', 'api', 'manual')),
    CONSTRAINT chk_fx_rates_status CHECK (status IN ('usable', 'waiting_approval', 'refused')),
    CONSTRAINT chk_fx_rates_range CHECK (new_syp_per_usd BETWEEN 20 AND 2000)
);
CREATE UNIQUE INDEX uq_fx_rates_bulletin ON fx_rates(bulletin_date, sell) WHERE source = 'cbs_bulletin';
CREATE INDEX idx_fx_rates_created_at ON fx_rates(created_at DESC);

-- The rate already in the system (old pound) becomes the first row, so the release changes nothing.
INSERT INTO fx_rates (source, new_syp_per_usd, status, note)
    SELECT 'manual', manual_rate / 100, 'usable', 'Rate in use before D-160'
    FROM shipping_fx_settings WHERE id = 'default' AND manual_rate BETWEEN 2000 AND 200000;

-- The one switch, and how the rate is chosen.
CREATE TABLE money_settings (
    id                  TEXT           NOT NULL DEFAULT 'default',
    order_currency      VARCHAR(8)     NOT NULL DEFAULT 'USD',
    switched_at         TIMESTAMPTZ(6),
    switched_by         UUID,
    -- The switch on the Exchange rate screen: typed by hand, or read from an API.
    rate_mode           VARCHAR(16)    NOT NULL DEFAULT 'manual',
    active_rate_id      UUID,
    -- Which API: the Central Bank (ready made) or one a super admin added.
    rate_api_kind       VARCHAR(16)    NOT NULL DEFAULT 'central_bank',
    rate_api_name       VARCHAR(80),
    rate_api_url        TEXT,
    rate_api_path       VARCHAR(200),
    rate_api_key_header VARCHAR(80),
    rate_api_key_enc    TEXT,
    rate_api_old_lira   BOOLEAN        NOT NULL DEFAULT false,
    rate_api_checked_at TIMESTAMPTZ(6),
    rate_api_error      TEXT,
    updated_at          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT money_settings_pkey PRIMARY KEY (id),
    CONSTRAINT money_settings_switched_by_fkey FOREIGN KEY (switched_by) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT money_settings_active_rate_id_fkey FOREIGN KEY (active_rate_id) REFERENCES fx_rates(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT chk_money_settings_one_row CHECK (id = 'default'),
    CONSTRAINT chk_money_settings_currency CHECK (order_currency IN ('USD', 'SYP_NEW')),
    CONSTRAINT chk_money_settings_rate_mode CHECK (rate_mode IN ('api', 'manual')),
    CONSTRAINT chk_money_settings_rate_api CHECK (rate_api_kind = 'central_bank'
        OR (rate_api_kind = 'custom' AND rate_api_url IS NOT NULL AND rate_api_path IS NOT NULL))
);
INSERT INTO money_settings (id, active_rate_id) VALUES ('default', (SELECT id FROM fx_rates LIMIT 1));

-- May this carrier collect lira? Empty means the built-in answer in carrier-money.ts; a super admin can change it.
ALTER TABLE shipping_providers ADD COLUMN lira_cod_allowed BOOLEAN;
ALTER TABLE shipping_providers ADD COLUMN retired_at TIMESTAMPTZ(6);

-- Which currency an inbound order and a subscription cycle belong to (orders and CODs already have one).
ALTER TABLE inbound_orders ADD COLUMN currency VARCHAR(8) NOT NULL DEFAULT 'USD';
ALTER TABLE inbound_orders ADD CONSTRAINT chk_inbound_orders_currency CHECK (currency IN ('USD', 'SYP_NEW'));
ALTER TABLE billing_cycles ADD COLUMN currency VARCHAR(8) NOT NULL DEFAULT 'USD';
ALTER TABLE billing_cycles ADD CONSTRAINT chk_billing_cycles_currency CHECK (currency IN ('USD', 'SYP_NEW'));

-- The rate of the day an order was created. Only for the approximate shipping fee people see until the
-- settlement. No money is ever calculated from it.
ALTER TABLE oms_orders ADD COLUMN fee_estimate_rate DECIMAL(18,6);
ALTER TABLE oms_orders ADD CONSTRAINT chk_oms_orders_fee_estimate_rate CHECK (fee_estimate_rate IS NULL
    OR (currency IS NOT DISTINCT FROM 'SYP_NEW' AND fee_estimate_rate BETWEEN 20 AND 2000));

-- A COD in new lira is a whole number.
ALTER TABLE oms_orders ADD CONSTRAINT chk_oms_orders_whole_lira
    CHECK (currency IS DISTINCT FROM 'SYP_NEW' OR cod_amount IS NULL OR cod_amount = trunc(cod_amount));
ALTER TABLE outbound_orders ADD CONSTRAINT chk_outbound_orders_whole_lira
    CHECK (currency IS DISTINCT FROM 'SYP_NEW' OR cod_amount IS NULL OR cod_amount = trunc(cod_amount));
ALTER TABLE cod_records ADD CONSTRAINT chk_cod_records_whole_lira
    CHECK (currency <> 'SYP_NEW' OR original_amount = trunc(original_amount));

-- One settlement can hold both currencies. Each LINE has a currency, and each currency has its own totals and its own
-- payment. The columns that exist today (cod_total, charges_total, adjustments_total, net) are the DOLLAR part, so an
-- old settlement needs no change. Nothing ever adds the two parts together.
ALTER TABLE settlements
    ADD COLUMN cod_total_syp DECIMAL(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN charges_total_syp DECIMAL(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN adjustments_total_syp DECIMAL(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN net_syp DECIMAL(14,2) NOT NULL DEFAULT 0,
    -- The rate in use for the lira part: it moves with a draft and is fixed when the settlement is issued.
    ADD COLUMN new_syp_per_usd DECIMAL(18,6),
    ADD COLUMN rate_source VARCHAR(64),
    ADD COLUMN rate_fixed_at TIMESTAMPTZ(6),
    -- A rate typed for THIS settlement only. Empty: it follows the global rate. When it is there, it always wins.
    ADD COLUMN own_syp_per_usd DECIMAL(18,6),
    ADD COLUMN syp_payment_reference TEXT,
    ADD COLUMN syp_paid_at TIMESTAMPTZ(6),
    ADD COLUMN syp_paid_by UUID,
    ADD COLUMN usd_payment_reference TEXT,
    ADD COLUMN usd_paid_at TIMESTAMPTZ(6),
    ADD COLUMN usd_paid_by UUID;
ALTER TABLE settlements
    ADD CONSTRAINT chk_settlements_whole_lira CHECK (cod_total_syp = trunc(cod_total_syp) AND charges_total_syp = trunc(charges_total_syp)
        AND adjustments_total_syp = trunc(adjustments_total_syp) AND net_syp = trunc(net_syp)),
    ADD CONSTRAINT chk_settlements_own_rate_wins CHECK (own_syp_per_usd IS NULL
        OR (own_syp_per_usd BETWEEN 20 AND 2000 AND new_syp_per_usd IS NOT DISTINCT FROM own_syp_per_usd)),
    ADD CONSTRAINT chk_settlements_rate_fixed CHECK (rate_fixed_at IS NULL OR COALESCE(new_syp_per_usd, 0) > 0),
    ADD CONSTRAINT chk_settlements_paid_part CHECK (
        (syp_paid_at IS NULL OR (status IN ('issued', 'settled') AND length(btrim(COALESCE(syp_payment_reference, ''))) > 0))
        AND (usd_paid_at IS NULL OR (status IN ('issued', 'settled') AND length(btrim(COALESCE(usd_payment_reference, ''))) > 0)));

-- A lira line keeps the exact dollar price next to the lira amount.
ALTER TABLE settlement_lines
    ADD COLUMN currency VARCHAR(8) NOT NULL DEFAULT 'USD',
    ADD COLUMN shipping_fee_usd DECIMAL(14,2),
    ADD COLUMN fulfillment_fee_usd DECIMAL(14,2),
    ADD COLUMN subscription_fee_usd DECIMAL(14,2);
ALTER TABLE settlement_lines
    ADD CONSTRAINT chk_settlement_lines_currency CHECK (currency IN ('USD', 'SYP_NEW')),
    ADD CONSTRAINT chk_settlement_lines_usd_only_on_lira CHECK (
        currency = 'SYP_NEW' OR (shipping_fee_usd IS NULL AND fulfillment_fee_usd IS NULL AND subscription_fee_usd IS NULL)),
    ADD CONSTRAINT chk_settlement_lines_whole_lira CHECK (currency <> 'SYP_NEW' OR (
        cod_amount = trunc(cod_amount) AND fulfillment_fee = trunc(fulfillment_fee) AND shipping_fee = trunc(shipping_fee)
        AND cod_fee = trunc(cod_fee) AND subscription_fee = trunc(subscription_fee) AND adjustment = trunc(adjustment)));

ALTER TABLE order_edit_corrections ADD COLUMN currency VARCHAR(8) NOT NULL DEFAULT 'USD';
ALTER TABLE order_edit_corrections
    ADD CONSTRAINT chk_order_edit_corrections_currency CHECK (currency IN ('USD', 'SYP_NEW')),
    ADD CONSTRAINT chk_order_edit_corrections_whole_lira CHECK (currency <> 'SYP_NEW' OR difference = trunc(difference));

-- 45 dollars can never become 45 lira: nothing moves into or out of new lira after it is created.
CREATE OR REPLACE FUNCTION fn_keep_lira_currency() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'The currency of a saved % row cannot change.', TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['oms_orders', 'outbound_orders', 'inbound_orders', 'billing_cycles', 'cod_records', 'order_edit_corrections'] LOOP
        EXECUTE format(
            'CREATE TRIGGER trg_%1$s_keep_lira BEFORE UPDATE OF currency ON %1$I FOR EACH ROW
             WHEN (OLD.currency IS DISTINCT FROM NEW.currency AND (OLD.currency = ''SYP_NEW'' OR NEW.currency = ''SYP_NEW''))
             EXECUTE FUNCTION fn_keep_lira_currency()', t);
    END LOOP;
END;
$$;

-- The estimate is made once. It never follows the rate.
CREATE OR REPLACE FUNCTION fn_keep_fee_estimate_rate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'The estimate rate of an order never changes.' USING ERRCODE = 'P0001';
END;
$$;
CREATE TRIGGER trg_oms_orders_keep_fee_estimate_rate BEFORE UPDATE OF fee_estimate_rate ON oms_orders FOR EACH ROW
    WHEN (OLD.fee_estimate_rate IS NOT NULL AND NEW.fee_estimate_rate IS DISTINCT FROM OLD.fee_estimate_rate)
    EXECUTE FUNCTION fn_keep_fee_estimate_rate();

-- Same function as 20270125120000 plus: the rate is fixed on issuing, each currency is paid on its own, and a paid
-- currency never changes again.
CREATE OR REPLACE FUNCTION fn_settlement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_has_syp boolean;
    v_has_usd boolean;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'A settlement is never deleted (cancel it instead).' USING ERRCODE = 'P0001';
    END IF;
    IF OLD.status IN ('settled', 'cancelled') THEN
        RAISE EXCEPTION 'A % settlement cannot change.', OLD.status USING ERRCODE = 'P0001';
    END IF;
    IF NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.number IS DISTINCT FROM OLD.number THEN
        RAISE EXCEPTION 'A settlement keeps its client and number.' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
        (OLD.status = 'draft' AND NEW.status IN ('issued', 'cancelled'))
        OR (OLD.status = 'issued' AND NEW.status IN ('settled', 'cancelled'))) THEN
        RAISE EXCEPTION 'A settlement cannot move from % to %.', OLD.status, NEW.status USING ERRCODE = 'P0001';
    END IF;
    IF OLD.status = 'issued' AND (NEW.new_syp_per_usd, NEW.own_syp_per_usd, NEW.rate_fixed_at)
        IS DISTINCT FROM (OLD.new_syp_per_usd, OLD.own_syp_per_usd, OLD.rate_fixed_at) THEN
        RAISE EXCEPTION 'The exchange rate of an issued settlement cannot change.' USING ERRCODE = 'P0001';
    END IF;
    IF OLD.syp_paid_at IS NOT NULL AND (NEW.syp_paid_at, NEW.syp_paid_by, NEW.syp_payment_reference,
            NEW.cod_total_syp, NEW.charges_total_syp, NEW.adjustments_total_syp, NEW.net_syp)
        IS DISTINCT FROM (OLD.syp_paid_at, OLD.syp_paid_by, OLD.syp_payment_reference,
            OLD.cod_total_syp, OLD.charges_total_syp, OLD.adjustments_total_syp, OLD.net_syp)
       OR OLD.usd_paid_at IS NOT NULL AND (NEW.usd_paid_at, NEW.usd_paid_by, NEW.usd_payment_reference,
            NEW.cod_total, NEW.charges_total, NEW.adjustments_total, NEW.net)
        IS DISTINCT FROM (OLD.usd_paid_at, OLD.usd_paid_by, OLD.usd_payment_reference,
            OLD.cod_total, OLD.charges_total, OLD.adjustments_total, OLD.net) THEN
        RAISE EXCEPTION 'The paid currency of a settlement cannot change.' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.status = 'cancelled' AND (OLD.syp_paid_at IS NOT NULL OR OLD.usd_paid_at IS NOT NULL) THEN
        RAISE EXCEPTION 'A settlement with a paid currency cannot be cancelled.' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('issued', 'settled') THEN
        SELECT COALESCE(bool_or(currency = 'SYP_NEW'), false), COALESCE(bool_or(currency = 'USD'), false)
            INTO v_has_syp, v_has_usd
            FROM settlement_lines WHERE settlement_id = NEW.id AND removed_at IS NULL;
        IF v_has_syp AND NEW.rate_fixed_at IS NULL THEN
            RAISE EXCEPTION 'A settlement with lira lines needs a fixed exchange rate.' USING ERRCODE = 'P0001';
        END IF;
        -- A settlement in dollars only is settled in one step, as before.
        IF NEW.status = 'settled' AND v_has_syp AND (NEW.syp_paid_at IS NULL OR (v_has_usd AND NEW.usd_paid_at IS NULL)) THEN
            RAISE EXCEPTION 'Each currency of a settlement is paid before it is settled.' USING ERRCODE = 'P0001';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- Same function as 20270125120000 plus: a line keeps its currency, uses the currency of its COD, is frozen once its
-- currency is paid, and lira never joins an issued settlement that has no fixed rate.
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
        OR NEW.source_id IS DISTINCT FROM OLD.source_id OR NEW.cod_record_id IS DISTINCT FROM OLD.cod_record_id
        OR NEW.line_type IS DISTINCT FROM OLD.line_type) THEN
        RAISE EXCEPTION 'A settlement line keeps its settlement and source.' USING ERRCODE = 'P0001';
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.removed_at IS NOT NULL AND NEW.removed_at IS NULL THEN
        RAISE EXCEPTION 'A removed line is added again as a new line.' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END;
$$;

-- Same function as 20270125120000, except that a COD may also become settled when ITS currency was paid while the
-- other currency of the same settlement is still open.
CREATE OR REPLACE FUNCTION fn_cod_settled_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.status = 'settled' THEN
            RAISE EXCEPTION 'A settled COD cannot be deleted.' USING ERRCODE = 'P0001';
        END IF;
        RETURN OLD;
    END IF;
    IF OLD.status = 'settled' THEN
        IF NEW.status IS DISTINCT FROM OLD.status OR NEW.original_amount IS DISTINCT FROM OLD.original_amount
            OR NEW.settlement_id IS DISTINCT FROM OLD.settlement_id OR NEW.company_id IS DISTINCT FROM OLD.company_id
            OR NEW.oms_order_id IS DISTINCT FROM OLD.oms_order_id THEN
            RAISE EXCEPTION 'This COD is settled and cannot change.' USING ERRCODE = 'P0001';
        END IF;
    ELSIF NEW.status = 'settled' THEN
        IF NEW.settlement_id IS NULL OR NOT EXISTS (
            SELECT 1 FROM settlements s WHERE s.id = NEW.settlement_id AND s.company_id = NEW.company_id
              AND (s.status = 'settled' OR (s.status = 'issued'
                AND CASE WHEN NEW.currency = 'SYP_NEW' THEN s.syp_paid_at ELSE s.usd_paid_at END IS NOT NULL))) THEN
            RAISE EXCEPTION 'A COD becomes settled only through its Settled settlement.' USING ERRCODE = 'P0001';
        END IF;
    ELSIF NEW.settlement_id IS NOT NULL THEN
        RAISE EXCEPTION 'Only a settled COD links to its settlement.' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END;
$$;
