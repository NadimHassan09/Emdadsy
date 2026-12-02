-- FIN-0009: financial values that were missing and replaced by a safe default (marker + correction).
-- FIN-0211: tenant table with the standard row-level security policies (internal staff see all,
-- a client principal sees only its own company).
CREATE TABLE finance_missing_values (
    id              UUID         NOT NULL DEFAULT gen_random_uuid(),
    company_id      UUID         NOT NULL,
    entity_type     VARCHAR(40)  NOT NULL,
    entity_id       UUID         NOT NULL,
    entity_label    VARCHAR(120),
    field           VARCHAR(60)  NOT NULL,
    default_value   TEXT,
    corrected_value TEXT,
    status          VARCHAR(16)  NOT NULL DEFAULT 'open',
    created_at      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    resolved_at     TIMESTAMPTZ(6),
    resolved_by     UUID,
    CONSTRAINT finance_missing_values_pkey PRIMARY KEY (id),
    CONSTRAINT finance_missing_values_company_id_fkey FOREIGN KEY (company_id)
        REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT chk_finance_missing_values_status CHECK (status IN ('open', 'resolved'))
);

CREATE INDEX idx_finance_missing_values_status_field ON finance_missing_values(status, field);
CREATE INDEX idx_finance_missing_values_company_status ON finance_missing_values(company_id, status);
-- One open marker per value.
CREATE UNIQUE INDEX uq_finance_missing_values_open
    ON finance_missing_values(entity_type, entity_id, field) WHERE status = 'open';

CALL apply_rls_policies('finance_missing_values');
ALTER TABLE finance_missing_values ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_missing_values FORCE ROW LEVEL SECURITY;
