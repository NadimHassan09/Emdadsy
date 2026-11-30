-- Finance redesign, stage 2: client settlements (Draft -> Issued -> Settled, or Cancelled).
-- Additive only.

CREATE TYPE "settlement_status" AS ENUM ('draft', 'issued', 'settled', 'cancelled');

CREATE SEQUENCE "settlement_number_seq";

CREATE TABLE "settlements" (
    "id"                UUID              NOT NULL DEFAULT gen_random_uuid(),
    "number"            TEXT              NOT NULL DEFAULT ('STL-' || lpad(nextval('settlement_number_seq')::text, 6, '0')),
    "company_id"        UUID              NOT NULL,
    "status"            "settlement_status" NOT NULL DEFAULT 'draft',
    "idempotency_key"   TEXT,
    -- Totals of the lines, kept in step with them (USD).
    "summary"           JSONB             NOT NULL DEFAULT '{}',
    "net"               DECIMAL(14, 2)    NOT NULL DEFAULT 0,
    -- Orders that need a person to decide, found when the draft was built.
    "attention"         JSONB             NOT NULL DEFAULT '[]',
    "negative_handling" VARCHAR(16),
    "reference"         TEXT,
    "settle_reason"     TEXT,
    "cancel_reason"     TEXT,
    "created_by_id"     UUID,
    "issued_by_id"      UUID,
    "issued_at"         TIMESTAMPTZ(6),
    "settled_by_id"     UUID,
    "settled_at"        TIMESTAMPTZ(6),
    "cancelled_by_id"   UUID,
    "cancelled_at"      TIMESTAMPTZ(6),
    "created_at"        TIMESTAMPTZ(6)    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at"        TIMESTAMPTZ(6)    NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "settlements_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "settlements_number_key" UNIQUE ("number"),
    CONSTRAINT "settlements_company_idempotency_key" UNIQUE ("company_id", "idempotency_key"),
    CONSTRAINT "settlements_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "settlements_negative_handling_check" CHECK ("negative_handling" IS NULL OR "negative_handling" IN ('collected', 'carry_forward'))
);
CREATE INDEX "idx_settlements_company_status" ON "settlements"("company_id", "status");

CREATE TABLE "settlement_lines" (
    "id"                      UUID           NOT NULL DEFAULT gen_random_uuid(),
    "settlement_id"           UUID           NOT NULL,
    "company_id"              UUID           NOT NULL,
    -- oms | inbound | outbound | subscription | custom | correction | carry_forward
    "kind"                    VARCHAR(16)    NOT NULL,
    -- False once the settlement is cancelled: the item is free for a later settlement.
    "holds"                   BOOLEAN        NOT NULL DEFAULT true,
    "oms_order_id"            UUID,
    "inbound_order_id"        UUID,
    "outbound_order_id"       UUID,
    "invoice_id"              UUID,
    "reference_settlement_id" UUID,
    "order_number"            TEXT,
    "title"                   TEXT,
    "description"             TEXT,
    -- cod | returned | prepaid (OMS and correction lines)
    "basis"                   VARCHAR(16),
    "pre_cutover"             BOOLEAN        NOT NULL DEFAULT false,
    "cod"                     DECIMAL(14, 2),
    "cod_fee"                 DECIMAL(14, 2),
    "cod_fee_percent"         DECIMAL(5, 2),
    "fulfillment_fee"         DECIMAL(14, 2),
    "shipping_fee"            DECIMAL(14, 2),
    "amount"                  DECIMAL(14, 2),
    "net"                     DECIMAL(14, 2) NOT NULL DEFAULT 0,
    "flags"                   TEXT[]         NOT NULL DEFAULT '{}',
    "notes"                   TEXT[]         NOT NULL DEFAULT '{}',
    -- Manual changes on a draft line: { field: amount }.
    "overrides"               JSONB          NOT NULL DEFAULT '{}',
    "reason"                  TEXT,
    -- State of the source when the line was built; a different state means it changed since.
    "source_fingerprint"      TEXT,
    -- Invoice status before settling, restored when a settlement is reversed.
    "invoice_status_before"   TEXT,
    "created_at"              TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "settlement_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "settlement_lines_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "settlements"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "settlement_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "settlement_lines_kind_check" CHECK ("kind" IN ('oms', 'inbound', 'outbound', 'subscription', 'custom', 'correction', 'carry_forward'))
);
CREATE INDEX "idx_settlement_lines_settlement" ON "settlement_lines"("settlement_id");
CREATE INDEX "idx_settlement_lines_oms_order" ON "settlement_lines"("oms_order_id");

-- One active settlement per item, enforced by the database (also under concurrent drafts).
CREATE UNIQUE INDEX "uq_settlement_lines_oms_holding" ON "settlement_lines"("oms_order_id") WHERE "holds" AND "kind" = 'oms';
CREATE UNIQUE INDEX "uq_settlement_lines_inbound_holding" ON "settlement_lines"("inbound_order_id") WHERE "holds" AND "kind" = 'inbound';
CREATE UNIQUE INDEX "uq_settlement_lines_outbound_holding" ON "settlement_lines"("outbound_order_id") WHERE "holds" AND "kind" = 'outbound';
CREATE UNIQUE INDEX "uq_settlement_lines_invoice_holding" ON "settlement_lines"("invoice_id") WHERE "holds" AND "kind" = 'subscription';
CREATE UNIQUE INDEX "uq_settlement_lines_carry_holding" ON "settlement_lines"("reference_settlement_id") WHERE "holds" AND "kind" = 'carry_forward';

-- Audit trail: every settlement action with who, when and why. Kept when a draft is deleted.
CREATE TABLE "settlement_events" (
    "id"            UUID           NOT NULL DEFAULT gen_random_uuid(),
    "settlement_id" UUID,
    "company_id"    UUID           NOT NULL,
    "action"        VARCHAR(32)    NOT NULL,
    "reason"        TEXT,
    "actor_id"      UUID,
    "payload"       JSONB          NOT NULL DEFAULT '{}',
    "created_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "settlement_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "idx_settlement_events_settlement" ON "settlement_events"("settlement_id", "created_at");
CREATE INDEX "idx_settlement_events_company" ON "settlement_events"("company_id", "created_at");
