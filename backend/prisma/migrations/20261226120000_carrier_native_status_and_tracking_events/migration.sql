-- AlterTable
ALTER TABLE "carrier_shipments" 
ADD COLUMN IF NOT EXISTS "original_carrier_status" TEXT,
ADD COLUMN IF NOT EXISTS "original_carrier_description" TEXT;

-- AlterTable
ALTER TABLE "carrier_shipment_events" 
ADD COLUMN IF NOT EXISTS "original_carrier_status" TEXT,
ADD COLUMN IF NOT EXISTS "event_description" TEXT,
ADD COLUMN IF NOT EXISTS "event_timestamp" TIMESTAMPTZ(6),
ADD COLUMN IF NOT EXISTS "source_type" VARCHAR(32),
ADD COLUMN IF NOT EXISTS "is_carrier_event" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN IF NOT EXISTS "location_text" TEXT,
ADD COLUMN IF NOT EXISTS "notes" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_carrier_events_shipment_time" ON "carrier_shipment_events"("carrier_shipment_id", "event_timestamp" DESC);

-- Backfill event_timestamp and source_type for existing records
UPDATE "carrier_shipment_events"
SET "event_timestamp" = COALESCE("processed_at", "created_at"),
    "original_carrier_status" = COALESCE("original_carrier_status", "event_type"),
    "source_type" = COALESCE("source_type", 'webhook')
WHERE "event_timestamp" IS NULL;
