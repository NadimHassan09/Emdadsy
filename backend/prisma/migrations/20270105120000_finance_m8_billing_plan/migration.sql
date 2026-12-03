-- Milestone 8 (Billing plan). Additive only.
-- FIN-0070: COD percentage fee on the plan.
ALTER TABLE billing_plans ADD COLUMN cod_fee_percent DECIMAL(5,2) NOT NULL DEFAULT 0;
ALTER TABLE billing_plans ADD CONSTRAINT chk_billing_plans_cod_fee_percent
    CHECK (cod_fee_percent >= 0 AND cod_fee_percent <= 100);

-- FIN-0062: one fulfillment rule per order type (inbound_order, outbound_order, oms_order).
CREATE TABLE billing_plan_fee_rules (
    id                UUID           NOT NULL DEFAULT gen_random_uuid(),
    company_id        UUID           NOT NULL,
    billing_plan_id   UUID           NOT NULL,
    kind              billing_charge_kind NOT NULL,
    base_weight_kg    DECIMAL(12,3)  NOT NULL DEFAULT 0,
    base_units        INTEGER        NOT NULL DEFAULT 0,
    base_price        DECIMAL(12,2)  NOT NULL DEFAULT 0,
    weight_step_kg    DECIMAL(12,3)  NOT NULL DEFAULT 0,
    weight_step_price DECIMAL(12,2)  NOT NULL DEFAULT 0,
    unit_step         INTEGER        NOT NULL DEFAULT 0,
    unit_step_price   DECIMAL(12,2)  NOT NULL DEFAULT 0,
    created_at        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT billing_plan_fee_rules_pkey PRIMARY KEY (id),
    CONSTRAINT billing_plan_fee_rules_company_id_fkey FOREIGN KEY (company_id)
        REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT billing_plan_fee_rules_billing_plan_id_fkey FOREIGN KEY (billing_plan_id)
        REFERENCES billing_plans(id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT chk_billing_plan_fee_rules_kind CHECK (kind IN ('inbound_order', 'outbound_order', 'oms_order')),
    CONSTRAINT chk_billing_plan_fee_rules_non_negative CHECK (
        base_weight_kg >= 0 AND base_units >= 0 AND base_price >= 0 AND weight_step_kg >= 0
        AND weight_step_price >= 0 AND unit_step >= 0 AND unit_step_price >= 0)
);
CREATE UNIQUE INDEX uq_billing_plan_fee_rules_plan_kind ON billing_plan_fee_rules(billing_plan_id, kind);
CREATE INDEX idx_billing_plan_fee_rules_company ON billing_plan_fee_rules(company_id);

-- FIN-0068: a plan price change waiting for its settlement (consumed by the settlement builder, M10).
CREATE TABLE billing_plan_changes (
    id                UUID           NOT NULL DEFAULT gen_random_uuid(),
    company_id        UUID           NOT NULL,
    billing_plan_id   UUID           NOT NULL,
    changed_by        UUID,
    previous_prices   JSONB          NOT NULL,
    new_prices        JSONB          NOT NULL,
    warning           TEXT           NOT NULL,
    settlement_status VARCHAR(16)    NOT NULL DEFAULT 'pending',
    settlement_id     UUID,
    consumed_at       TIMESTAMPTZ(6),
    created_at        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT billing_plan_changes_pkey PRIMARY KEY (id),
    CONSTRAINT billing_plan_changes_company_id_fkey FOREIGN KEY (company_id)
        REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT billing_plan_changes_billing_plan_id_fkey FOREIGN KEY (billing_plan_id)
        REFERENCES billing_plans(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT chk_billing_plan_changes_status CHECK (settlement_status IN ('pending', 'created', 'nothing_eligible'))
);
CREATE INDEX idx_billing_plan_changes_company_status ON billing_plan_changes(company_id, settlement_status);

-- FIN-0064 (D-004): fee and rule fixed once when the order leaves the warehouse.
CREATE TABLE order_fee_snapshots (
    id               UUID           NOT NULL DEFAULT gen_random_uuid(),
    company_id       UUID           NOT NULL,
    order_kind       billing_charge_kind NOT NULL,
    order_id         UUID           NOT NULL,
    billing_plan_id  UUID,
    rule             JSONB          NOT NULL,
    weight_kg        DECIMAL(14,3)  NOT NULL,
    units            DECIMAL(15,4)  NOT NULL,
    weight_steps     INTEGER        NOT NULL,
    unit_steps       INTEGER        NOT NULL,
    fulfillment_fee  DECIMAL(12,2)  NOT NULL,
    cod_fee_percent  DECIMAL(5,2)   NOT NULL,
    fixed_at         TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT order_fee_snapshots_pkey PRIMARY KEY (id),
    CONSTRAINT order_fee_snapshots_company_id_fkey FOREIGN KEY (company_id)
        REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT chk_order_fee_snapshots_kind CHECK (order_kind IN ('inbound_order', 'outbound_order', 'oms_order'))
);
CREATE UNIQUE INDEX uq_order_fee_snapshots_order ON order_fee_snapshots(order_kind, order_id);
CREATE INDEX idx_order_fee_snapshots_company_fixed ON order_fee_snapshots(company_id, fixed_at);

-- FIN-0211 (D-030): the company-scoped billing tables get the standard row-level security.
-- Internal roles are exactly INTERNAL_ROLES of backend/src/common/prisma/tenant-rls.ts, so a fee
-- written while a viewer or inventory_controller action runs (a dispatch, for example) is never
-- refused. The shared fn_is_internal_role() of the older tables is left unchanged.
CREATE OR REPLACE FUNCTION fn_finance_is_internal_role()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
    SELECT current_setting('app.user_role', TRUE) IN
        ('super_admin','wh_manager','wh_operator','finance','viewer','inventory_controller');
$$;

CREATE OR REPLACE PROCEDURE apply_finance_rls_policies(p_table TEXT)
LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE format('DROP POLICY IF EXISTS pol_internal_access ON %I', p_table);
    EXECUTE format('DROP POLICY IF EXISTS pol_client_access ON %I', p_table);
    EXECUTE format('DROP POLICY IF EXISTS pol_client_boundary ON %I', p_table);
    EXECUTE format('
        CREATE POLICY pol_internal_access ON %I
        AS PERMISSIVE USING (fn_finance_is_internal_role())', p_table);
    EXECUTE format('
        CREATE POLICY pol_client_access ON %I
        AS PERMISSIVE
        USING (company_id IS NOT NULL AND company_id = fn_session_company_id())',
        p_table);
    EXECUTE format('
        CREATE POLICY pol_client_boundary ON %I
        AS RESTRICTIVE
        USING (fn_finance_is_internal_role() OR company_id = fn_session_company_id())',
        p_table);
END;
$$;

CALL apply_finance_rls_policies('billing_plan_fee_rules');
ALTER TABLE billing_plan_fee_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_plan_fee_rules FORCE ROW LEVEL SECURITY;
CALL apply_finance_rls_policies('billing_plan_changes');
ALTER TABLE billing_plan_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_plan_changes FORCE ROW LEVEL SECURITY;
CALL apply_finance_rls_policies('order_fee_snapshots');
ALTER TABLE order_fee_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_fee_snapshots FORCE ROW LEVEL SECURITY;
