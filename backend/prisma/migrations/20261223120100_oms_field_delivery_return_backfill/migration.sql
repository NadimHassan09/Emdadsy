-- Field Delivery is not a return: drop unconfirmed return drafts on failed_delivery orders.
UPDATE "oms_returns"
SET
  "status" = 'cancelled',
  "notes" = LEFT(
    CONCAT(
      COALESCE("notes", ''),
      CASE WHEN COALESCE("notes", '') = '' THEN '' ELSE E'\n' END,
      'Auto-cancelled: Field Delivery is not a return.'
    ),
    2000
  ),
  "updated_at" = NOW()
WHERE "status" IN ('requested', 'approved')
  AND "oms_order_id" IN (
    SELECT "id" FROM "oms_orders" WHERE "status" = 'failed_delivery'
  );

-- Explicit pending returns that already exist on in-flight/delivered orders.
UPDATE "oms_orders"
SET "status" = 'return_pending_receipt',
    "updated_at" = NOW()
WHERE "status" IN ('shipped', 'out_for_delivery', 'delivered')
  AND EXISTS (
    SELECT 1
    FROM "oms_returns" r
    WHERE r."oms_order_id" = "oms_orders"."id"
      AND r."status" IN ('requested', 'approved')
  );
