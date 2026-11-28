-- Distinct OMS state for a created return that is not yet warehouse-received.
-- Must be a separate migration from any UPDATE that uses the new value (PG enum visibility).
ALTER TYPE "oms_order_status" ADD VALUE IF NOT EXISTS 'return_pending_receipt';
