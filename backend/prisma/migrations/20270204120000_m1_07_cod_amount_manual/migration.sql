-- M1-07 (D-131.2): marks an order whose COD amount was typed in by hand.
-- A product or quantity change before picking recalculates the COD amount from the new lines, unless
-- this flag is true: then the amount is kept and the admin is warned.
-- Additive and safe to run twice. Every existing order gets false (its COD amount is the lines total
-- today), so nothing changes until staff type a COD amount.
ALTER TABLE "oms_orders"
    ADD COLUMN IF NOT EXISTS "cod_amount_manual" BOOLEAN NOT NULL DEFAULT false;
