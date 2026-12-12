-- Owner 2026-12-12: each carrier shipment keeps the carrier's first quote (value + currency), fetched
-- when the shipment is sent. It never changes afterwards; a new shipment (re-ship) gets its own.
-- The actual carrier fee (shipping_cost + currency) starts equal to it and follows carrier updates.
-- Additive only: two nullable columns, no data rewritten.
ALTER TABLE carrier_shipments ADD COLUMN IF NOT EXISTS quoted_amount DECIMAL(15, 4);
ALTER TABLE carrier_shipments ADD COLUMN IF NOT EXISTS quoted_currency VARCHAR(8);
