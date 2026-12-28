-- D-169 Sena is retired: it is offered nowhere and nothing is sent to it. The row stays, because old shipments
-- point at it and must open with their history. Undo: set retired_at to null and both switches to true.
UPDATE shipping_providers
SET enabled = false, webhooks_enabled = false, retired_at = now(), updated_at = now()
WHERE code = 'SENA_EXPRESS' AND retired_at IS NULL;
