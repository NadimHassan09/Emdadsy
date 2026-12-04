-- M1-01 (D-126 item 1, D-127): OMS "shipped" and "failed_delivery" are no longer main statuses.
-- After dispatch the main statuses are only Out for delivery -> Delivered, or Return pending receipt
-- -> Returned. A failed attempt is a movement entry (carrier_shipment_events), never a status.
--
-- Data only, no schema change. The enum values 'shipped' and 'failed_delivery' stay in the database,
-- unused by new code. Safe to run twice: the insert is guarded by NOT EXISTS, the update by its WHERE.

-- 1. One "failed attempt" movement entry for every order that is on failed_delivery today.
--    Must run before step 2, which changes the status it reads. delivery_failed_at is kept.
INSERT INTO "carrier_shipment_events" (
    "id",
    "provider_code",
    "event_type",
    "normalized_status",
    "event_timestamp",
    "source_type",
    "is_carrier_event",
    "status",
    "payload_hash",
    "payload",
    "oms_order_id",
    "processed_at"
)
SELECT
    gen_random_uuid(),
    COALESCE(
        (
            SELECT cs."provider_code"
              FROM "carrier_shipments" cs
             WHERE cs."outbound_order_id" = o."outbound_order_id"
             ORDER BY cs."created_at" DESC
             LIMIT 1
        ),
        'manual'
    ),
    'failed_attempt',
    'delivery_failed',
    COALESCE(o."delivery_failed_at", o."updated_at"),
    'migration',
    false,
    'processed',
    md5(o."id"::text || ':m1-01'),
    '{"source":"migration-m1-01"}'::jsonb,
    o."id",
    now()
  FROM "oms_orders" o
 WHERE o."status" = 'failed_delivery'
   AND NOT EXISTS (
       SELECT 1
         FROM "carrier_shipment_events" e
        WHERE e."payload_hash" = md5(o."id"::text || ':m1-01')
   );

-- 2. Shipped and failed delivery orders become Out for delivery. delivery_failed_at is kept.
UPDATE "oms_orders"
   SET "status" = 'out_for_delivery',
       "out_for_delivery_at" = COALESCE("out_for_delivery_at", "updated_at")
 WHERE "status" IN ('shipped', 'failed_delivery');
