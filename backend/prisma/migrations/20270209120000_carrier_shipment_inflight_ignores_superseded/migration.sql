-- D-138: "Rollback to Ready to Ship" (ship again) supersedes the earlier carrier shipment but keeps its
-- status 'created', because its carrier cost still counts. The in-flight unique index must ignore
-- superseded rows, otherwise the second carrier's shipment cannot be created.
-- Only loosens the index: still at most one live (not superseded) pending/created shipment per outbound.

CREATE UNIQUE INDEX IF NOT EXISTS uq_carrier_shipments_outbound_inflight_live
  ON carrier_shipments (outbound_order_id)
  WHERE status IN ('pending', 'created') AND superseded_at IS NULL;

DROP INDEX IF EXISTS uq_carrier_shipments_outbound_inflight;
