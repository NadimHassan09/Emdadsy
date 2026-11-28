-- Inbound source allocations for OMS order traceability

CREATE TABLE inbound_source_allocations (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id             UUID NOT NULL REFERENCES companies(id),
  oms_order_id           UUID NOT NULL REFERENCES oms_orders(id) ON DELETE CASCADE,
  oms_order_line_id      UUID REFERENCES oms_order_lines(id) ON DELETE SET NULL,
  outbound_order_id      UUID REFERENCES outbound_orders(id) ON DELETE SET NULL,
  outbound_order_line_id UUID REFERENCES outbound_order_lines(id) ON DELETE SET NULL,
  product_id             UUID NOT NULL REFERENCES products(id),
  inbound_order_id       UUID NOT NULL REFERENCES inbound_orders(id) ON DELETE CASCADE,
  inbound_order_line_id  UUID REFERENCES inbound_order_lines(id) ON DELETE SET NULL,
  lot_id                 UUID REFERENCES lots(id),
  quantity               NUMERIC(15, 4) NOT NULL,
  status                 VARCHAR(32) NOT NULL DEFAULT 'allocated',
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_source_alloc_oms_order ON inbound_source_allocations(oms_order_id);
CREATE INDEX idx_source_alloc_outbound_order ON inbound_source_allocations(outbound_order_id);
CREATE INDEX idx_source_alloc_inbound_order ON inbound_source_allocations(inbound_order_id);
CREATE INDEX idx_source_alloc_company_prod_status ON inbound_source_allocations(company_id, product_id, status);

CALL attach_updated_at('inbound_source_allocations');
CALL apply_rls_policies('inbound_source_allocations');
ALTER TABLE inbound_source_allocations ENABLE ROW LEVEL SECURITY;
