-- M1-01b (FIN-0220, D-023, D-127): the per-carrier "Webhook updates" switch.
-- While it is off, a carrier's webhooks are stored in the movement log but never applied to an order.
-- Additive and safe to run twice. Every existing carrier stays ON (DEFAULT true), so nothing changes
-- until an admin turns a carrier off.
ALTER TABLE "shipping_providers"
    ADD COLUMN IF NOT EXISTS "webhooks_enabled" BOOLEAN NOT NULL DEFAULT true;
