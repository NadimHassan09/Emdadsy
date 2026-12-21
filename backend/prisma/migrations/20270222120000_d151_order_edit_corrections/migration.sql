-- D-151 (owner 2026-12-20): staff edit any order in any status. When the order was already paid to the
-- client in a Settled settlement, that settlement never changes: the difference is stored here and is
-- added by itself to the client's next settlement. Additive only.
CREATE TABLE order_edit_corrections (
    id                UUID           NOT NULL DEFAULT gen_random_uuid(),
    company_id        UUID           NOT NULL,
    source_type       VARCHAR(32)    NOT NULL,
    source_id         UUID           NOT NULL,
    order_number      VARCHAR(64)    NOT NULL,
    kind              VARCHAR(24)    NOT NULL,
    old_value         DECIMAL(14,2)  NOT NULL,
    new_value         DECIMAL(14,2)  NOT NULL,
    -- Client view, as settlement adjustments: + = Emdad owes the client, - = the client owes Emdad.
    difference        DECIMAL(14,2)  NOT NULL,
    corrects_line_id  UUID,
    reason            TEXT           NOT NULL,
    created_by        UUID           NOT NULL,
    created_at        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT order_edit_corrections_pkey PRIMARY KEY (id),
    CONSTRAINT order_edit_corrections_company_id_fkey FOREIGN KEY (company_id)
        REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT order_edit_corrections_corrects_line_id_fkey FOREIGN KEY (corrects_line_id)
        REFERENCES settlement_lines(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT chk_order_edit_corrections_kind CHECK (kind IN ('cod', 'cod_fee', 'shipping_fee')),
    CONSTRAINT chk_order_edit_corrections_difference CHECK (difference <> 0)
);
CREATE INDEX idx_order_edit_corrections_company ON order_edit_corrections(company_id);
CREATE INDEX idx_order_edit_corrections_source ON order_edit_corrections(source_id, kind);

-- The line that carries such a difference. correction_amount = how much of it the line covers; what is
-- still waiting = sum(difference) - sum(correction_amount of the lines that are not removed).
ALTER TABLE settlement_lines ADD COLUMN correction_source_id UUID;
ALTER TABLE settlement_lines ADD COLUMN correction_kind VARCHAR(24);
ALTER TABLE settlement_lines ADD COLUMN correction_amount DECIMAL(14,2);
ALTER TABLE settlement_lines ADD CONSTRAINT chk_settlement_lines_correction_source CHECK (
    (correction_source_id IS NULL) = (correction_kind IS NULL)
    AND (correction_source_id IS NULL) = (correction_amount IS NULL));
CREATE INDEX idx_settlement_lines_correction_source ON settlement_lines(correction_source_id, correction_kind)
    WHERE correction_source_id IS NOT NULL;

CALL apply_finance_rls_policies('order_edit_corrections');
ALTER TABLE order_edit_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_edit_corrections FORCE ROW LEVEL SECURITY;
