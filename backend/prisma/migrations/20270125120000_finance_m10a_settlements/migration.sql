-- Milestone 10 part A: settlement engine foundation (behind the go-live switch, FIN-0212). Additive only.

CREATE TYPE settlement_status AS ENUM ('draft', 'issued', 'settled', 'cancelled');
CREATE TYPE settlement_line_type AS ENUM (
    'oms_order', 'inbound_order', 'outbound_order', 'subscription_cycle', 'custom', 'correction');

-- A12: STL-YYYY-00001.
CREATE SEQUENCE IF NOT EXISTS settlement_number_seq START WITH 1 INCREMENT BY 1;

-- FIN-0092: one financial statement for one client.
CREATE TABLE settlements (
    id                 UUID              NOT NULL DEFAULT gen_random_uuid(),
    company_id         UUID              NOT NULL,
    number             VARCHAR(32)       NOT NULL,
    status             settlement_status NOT NULL DEFAULT 'draft',
    period_from        DATE,
    period_to          DATE,
    notes              TEXT,
    cod_total          DECIMAL(14,2)     NOT NULL DEFAULT 0,
    charges_total      DECIMAL(14,2)     NOT NULL DEFAULT 0,
    adjustments_total  DECIMAL(14,2)     NOT NULL DEFAULT 0,
    -- FIN-0097: COD - charges + adjustments; positive = Emdad owes the client (client view).
    net                DECIMAL(14,2)     NOT NULL DEFAULT 0,
    payment_reference  TEXT,
    created_by         UUID              NOT NULL,
    created_at         TIMESTAMPTZ(6)    NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ(6)    NOT NULL DEFAULT now(),
    issued_at          TIMESTAMPTZ(6),
    issued_by          UUID,
    settled_at         TIMESTAMPTZ(6),
    settled_by         UUID,
    cancelled_at       TIMESTAMPTZ(6),
    cancelled_by       UUID,
    cancel_reason      TEXT,
    CONSTRAINT settlements_pkey PRIMARY KEY (id),
    CONSTRAINT settlements_company_id_fkey FOREIGN KEY (company_id)
        REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT chk_settlements_period CHECK (period_from IS NULL OR period_to IS NULL OR period_from <= period_to),
    CONSTRAINT chk_settlements_settled_reference CHECK (
        status <> 'settled' OR (payment_reference IS NOT NULL AND length(btrim(payment_reference)) > 0 AND settled_at IS NOT NULL)),
    CONSTRAINT chk_settlements_cancel_reason CHECK (
        status <> 'cancelled' OR (cancel_reason IS NOT NULL AND length(btrim(cancel_reason)) >= 3))
);
CREATE UNIQUE INDEX uq_settlements_number ON settlements(number);
CREATE INDEX idx_settlements_company_status ON settlements(company_id, status);

-- FIN-0092: one traceable item (source + rule snapshot), or a custom / correction line.
CREATE TABLE settlement_lines (
    id                UUID                 NOT NULL DEFAULT gen_random_uuid(),
    settlement_id     UUID                 NOT NULL,
    company_id        UUID                 NOT NULL,
    line_type         settlement_line_type NOT NULL,
    source_type       VARCHAR(32),
    source_id         UUID,
    cod_record_id     UUID,
    description       TEXT                 NOT NULL,
    occurred_at       TIMESTAMPTZ(6),
    cod_amount        DECIMAL(14,2)        NOT NULL DEFAULT 0,
    fulfillment_fee   DECIMAL(14,2)        NOT NULL DEFAULT 0,
    shipping_fee      DECIMAL(14,2)        NOT NULL DEFAULT 0,
    cod_fee           DECIMAL(14,2)        NOT NULL DEFAULT 0,
    subscription_fee  DECIMAL(14,2)        NOT NULL DEFAULT 0,
    -- Custom and correction lines: + = Emdad owes the client, - = the client owes Emdad.
    adjustment        DECIMAL(14,2)        NOT NULL DEFAULT 0,
    -- Internal only (never in a client response): what the carrier charged Emdad.
    carrier_cost      DECIMAL(14,2),
    net               DECIMAL(14,2)        NOT NULL DEFAULT 0,
    rule_snapshot     JSONB,
    reason            TEXT,
    corrects_line_id  UUID,
    shipping_fee_edited BOOLEAN            NOT NULL DEFAULT false,
    source_changed_at TIMESTAMPTZ(6),
    source_change     TEXT,
    created_by        UUID                 NOT NULL,
    created_at        TIMESTAMPTZ(6)       NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ(6)       NOT NULL DEFAULT now(),
    removed_at        TIMESTAMPTZ(6),
    removed_by        UUID,
    remove_reason     TEXT,
    CONSTRAINT settlement_lines_pkey PRIMARY KEY (id),
    CONSTRAINT settlement_lines_settlement_id_fkey FOREIGN KEY (settlement_id)
        REFERENCES settlements(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT settlement_lines_company_id_fkey FOREIGN KEY (company_id)
        REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT settlement_lines_cod_record_id_fkey FOREIGN KEY (cod_record_id)
        REFERENCES cod_records(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT settlement_lines_corrects_line_id_fkey FOREIGN KEY (corrects_line_id)
        REFERENCES settlement_lines(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT chk_settlement_lines_source CHECK (
        (line_type IN ('custom', 'correction') AND source_id IS NULL)
        OR (line_type NOT IN ('custom', 'correction') AND source_type IS NOT NULL AND source_id IS NOT NULL)),
    CONSTRAINT chk_settlement_lines_correction CHECK (
        (line_type = 'correction') = (corrects_line_id IS NOT NULL)),
    CONSTRAINT chk_settlement_lines_reason CHECK (
        line_type NOT IN ('custom', 'correction') OR (reason IS NOT NULL AND length(btrim(reason)) >= 3)),
    CONSTRAINT chk_settlement_lines_charges CHECK (
        cod_amount >= 0 AND fulfillment_fee >= 0 AND shipping_fee >= 0 AND cod_fee >= 0 AND subscription_fee >= 0)
);
CREATE INDEX idx_settlement_lines_settlement ON settlement_lines(settlement_id);
CREATE INDEX idx_settlement_lines_company ON settlement_lines(company_id);
-- FIN-0093 (I-01): an item and a COD are on at most one line that is not removed.
CREATE UNIQUE INDEX uq_settlement_lines_source_active
    ON settlement_lines(source_type, source_id) WHERE removed_at IS NULL AND source_id IS NOT NULL;
CREATE UNIQUE INDEX uq_settlement_lines_cod_active
    ON settlement_lines(cod_record_id) WHERE removed_at IS NULL AND cod_record_id IS NOT NULL;

-- FIN-0102: the history of a settlement (the client sees it once Issued).
CREATE TABLE settlement_events (
    id             UUID           NOT NULL DEFAULT gen_random_uuid(),
    settlement_id  UUID           NOT NULL,
    company_id     UUID           NOT NULL,
    line_id        UUID,
    action         VARCHAR(48)    NOT NULL,
    reason         TEXT,
    details        JSONB,
    actor_id       UUID,
    created_at     TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT settlement_events_pkey PRIMARY KEY (id),
    CONSTRAINT settlement_events_settlement_id_fkey FOREIGN KEY (settlement_id)
        REFERENCES settlements(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT settlement_events_company_id_fkey FOREIGN KEY (company_id)
        REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX idx_settlement_events_settlement ON settlement_events(settlement_id, created_at);

-- FIN-0105 (D-010): the settlement that settled a COD.
ALTER TABLE cod_records ADD COLUMN settlement_id UUID;
ALTER TABLE cod_records ADD COLUMN settled_at TIMESTAMPTZ(6);
ALTER TABLE cod_records ADD COLUMN settled_by UUID;
ALTER TABLE cod_records ADD CONSTRAINT cod_records_settlement_id_fkey FOREIGN KEY (settlement_id)
    REFERENCES settlements(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX idx_cod_records_settlement ON cod_records(settlement_id);

-- FIN-0098 / FIN-0101 (I-02): a Settled or Cancelled settlement never changes and is never deleted;
-- only draft -> issued -> settled and draft|issued -> cancelled.
CREATE OR REPLACE FUNCTION fn_settlement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_settlement_guard BEFORE UPDATE OR DELETE ON settlements
    FOR EACH ROW EXECUTE FUNCTION fn_settlement_guard();

CREATE OR REPLACE FUNCTION fn_settlement_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_status settlement_status;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'A settlement line is never deleted (remove it instead).' USING ERRCODE = 'P0001';
    END IF;
    SELECT status INTO v_status FROM settlements WHERE id = NEW.settlement_id;
    IF v_status IN ('settled', 'cancelled') THEN
        RAISE EXCEPTION 'The lines of a % settlement cannot change.', v_status USING ERRCODE = 'P0001';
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
CREATE TRIGGER trg_settlement_line_guard BEFORE INSERT OR UPDATE OR DELETE ON settlement_lines
    FOR EACH ROW EXECUTE FUNCTION fn_settlement_line_guard();

-- D-010: only the Settled transition writes `settled`, and a settled COD never changes again.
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
            SELECT 1 FROM settlements s WHERE s.id = NEW.settlement_id AND s.status = 'settled'
              AND s.company_id = NEW.company_id) THEN
            RAISE EXCEPTION 'A COD becomes settled only through its Settled settlement.' USING ERRCODE = 'P0001';
        END IF;
    ELSIF NEW.settlement_id IS NOT NULL THEN
        RAISE EXCEPTION 'Only a settled COD links to its settlement.' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_cod_settled_guard BEFORE UPDATE OR DELETE ON cod_records
    FOR EACH ROW EXECUTE FUNCTION fn_cod_settled_guard();

CREATE OR REPLACE FUNCTION fn_cod_adjustment_settled_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM cod_records r WHERE r.id = NEW.cod_record_id AND r.status = 'settled') THEN
        RAISE EXCEPTION 'This COD is settled and cannot change.' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_cod_adjustment_settled_guard BEFORE INSERT OR UPDATE ON cod_adjustments
    FOR EACH ROW EXECUTE FUNCTION fn_cod_adjustment_settled_guard();

-- FIN-0211 (D-030): company-scoped tables get the finance row-level security.
CALL apply_finance_rls_policies('settlements');
ALTER TABLE settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE settlements FORCE ROW LEVEL SECURITY;
CALL apply_finance_rls_policies('settlement_lines');
ALTER TABLE settlement_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE settlement_lines FORCE ROW LEVEL SECURITY;
CALL apply_finance_rls_policies('settlement_events');
ALTER TABLE settlement_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE settlement_events FORCE ROW LEVEL SECURITY;
