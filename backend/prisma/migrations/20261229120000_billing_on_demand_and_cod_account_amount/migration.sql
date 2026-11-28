-- On-demand billing (optional charge rules, per-order items, settlement against the COD balance)
-- and USD account amount on COD records. Additive only.

ALTER TYPE "billing_invoice_line_type" ADD VALUE IF NOT EXISTS 'fulfillment_inbound';
ALTER TYPE "billing_invoice_line_type" ADD VALUE IF NOT EXISTS 'fulfillment_outbound';
ALTER TYPE "billing_invoice_line_type" ADD VALUE IF NOT EXISTS 'fulfillment_oms';
ALTER TYPE "billing_invoice_line_type" ADD VALUE IF NOT EXISTS 'emdad_shipping';
ALTER TYPE "billing_invoice_line_type" ADD VALUE IF NOT EXISTS 'storage_fee';
ALTER TYPE "financial_transaction_category" ADD VALUE IF NOT EXISTS 'fulfillment_fee';

CREATE TYPE "billing_charge_kind" AS ENUM ('inbound_order', 'outbound_order', 'oms_order', 'storage', 'shipping_fee');

ALTER TABLE "invoices"
  ADD COLUMN "period_start" DATE,
  ADD COLUMN "period_end" DATE,
  ADD COLUMN "settled_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "settled_at" TIMESTAMPTZ(6),
  ADD COLUMN "settled_balance_before" DECIMAL(15,4),
  ADD COLUMN "settled_balance_after" DECIMAL(15,4),
  ADD COLUMN "settlement_transaction_id" UUID;

ALTER TABLE "cod_records"
  ADD COLUMN "account_amount" DECIMAL(15,4),
  ADD COLUMN "account_fx_rate" DECIMAL(18,8),
  ADD COLUMN "account_fx_source" TEXT;

CREATE TABLE "billing_charge_rules" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "kind" "billing_charge_kind" NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "base_fee" DECIMAL(12,4) NOT NULL DEFAULT 0,
  "included_lines" INTEGER NOT NULL DEFAULT 1,
  "extra_line_fee" DECIMAL(12,4) NOT NULL DEFAULT 0,
  "included_weight_kg" DECIMAL(12,4) NOT NULL DEFAULT 0,
  "extra_kg_fee" DECIMAL(12,4) NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "billing_charge_rules_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "billing_charge_rules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "uq_billing_charge_rules_company_kind" ON "billing_charge_rules"("company_id", "kind");

CREATE TABLE "invoice_order_items" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "invoice_id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "order_kind" VARCHAR(16) NOT NULL,
  "order_id" UUID NOT NULL,
  "order_number" TEXT NOT NULL,
  "order_status" TEXT NOT NULL,
  "lines_count" INTEGER NOT NULL DEFAULT 0,
  "weight_kg" DECIMAL(14,4) NOT NULL DEFAULT 0,
  "charged" BOOLEAN NOT NULL DEFAULT true,
  "fulfillment_fee" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "shipping_fee" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "shipping_fee_already_settled" BOOLEAN NOT NULL DEFAULT false,
  "carrier_cost_usd" DECIMAL(14,4),
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "invoice_order_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "invoice_order_items_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "idx_invoice_order_items_invoice" ON "invoice_order_items"("invoice_id");
CREATE INDEX "idx_invoice_order_items_order" ON "invoice_order_items"("order_kind", "order_id", "active");
-- An order can be charged on one active invoice only.
CREATE UNIQUE INDEX "uq_invoice_order_items_active_charge" ON "invoice_order_items"("order_kind", "order_id") WHERE "active" AND "charged";
