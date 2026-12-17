-- D-143 (owner 2026-12-17): every money amount of a settlement line is editable on a Draft or Issued
-- settlement. The fulfillment fee, COD fee, subscription fee and carrier cost an admin edits are kept
-- here (e.g. {"fulfillmentFee": "2.00", "carrierCost": "1.50"}) and applied over the source on every
-- refresh, so an edit is never reverted nor flagged for review. The COD and the shipping fee are
-- changed on the COD record and the order instead. Internal: never sent to the client.
ALTER TABLE settlement_lines ADD COLUMN amount_overrides JSONB;

ALTER TABLE settlement_lines ADD CONSTRAINT chk_settlement_lines_amount_overrides
    CHECK (amount_overrides IS NULL OR jsonb_typeof(amount_overrides) = 'object');
