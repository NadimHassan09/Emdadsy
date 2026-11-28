-- Financial Management System MVP Migration
-- Creates client_financial_accounts, financial_transactions, client_payout_requests, financial_policies
-- Adds COD collection & remittance tracking fields and carrier cost payment tracking fields

DO $$ BEGIN
  CREATE TYPE "financial_account_status" AS ENUM ('active', 'restricted', 'frozen');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "financial_transaction_type" AS ENUM ('credit', 'debit');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "financial_transaction_category" AS ENUM ('cod_credit', 'shipping_fee', 'manual_adjustment', 'payout_disbursement', 'return_fee', 'subscription_fee', 'other');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "financial_transaction_status" AS ENUM ('posted', 'reversed');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "client_payout_status" AS ENUM ('requested', 'approved', 'rejected', 'paid', 'failed');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- 1. Extend cod_records
ALTER TABLE "cod_records"
  ADD COLUMN IF NOT EXISTS "carrier_collected_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "carrier_remitted_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "collection_confirmed_by" UUID,
  ADD COLUMN IF NOT EXISTS "remittance_confirmed_by" UUID,
  ADD COLUMN IF NOT EXISTS "remittance_reference" TEXT,
  ADD COLUMN IF NOT EXISTS "credited_to_account_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "financial_transaction_id" UUID;

-- 2. Extend carrier_shipments
ALTER TABLE "carrier_shipments"
  ADD COLUMN IF NOT EXISTS "cost_paid_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "cost_paid_reference" TEXT;

-- 3. Create client_financial_accounts
CREATE TABLE IF NOT EXISTS "client_financial_accounts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "current_balance" NUMERIC(15, 4) NOT NULL DEFAULT 0,
  "available_balance" NUMERIC(15, 4) NOT NULL DEFAULT 0,
  "pending_balance" NUMERIC(15, 4) NOT NULL DEFAULT 0,
  "payout_locked" NUMERIC(15, 4) NOT NULL DEFAULT 0,
  "total_credits" NUMERIC(15, 4) NOT NULL DEFAULT 0,
  "total_debits" NUMERIC(15, 4) NOT NULL DEFAULT 0,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "status" "financial_account_status" NOT NULL DEFAULT 'active',
  "last_transaction_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "client_financial_accounts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "client_financial_accounts_company_id_key" UNIQUE ("company_id"),
  CONSTRAINT "client_financial_accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "idx_financial_accounts_status" ON "client_financial_accounts"("status");

-- 4. Create financial_transactions
CREATE TABLE IF NOT EXISTS "financial_transactions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "transaction_number" VARCHAR(64) NOT NULL,
  "type" "financial_transaction_type" NOT NULL,
  "category" "financial_transaction_category" NOT NULL,
  "amount" NUMERIC(15, 4) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "description" TEXT NOT NULL,
  "reference_type" VARCHAR(64),
  "reference_id" VARCHAR(128),
  "status" "financial_transaction_status" NOT NULL DEFAULT 'posted',
  "idempotency_key" VARCHAR(128),
  "metadata" JSONB,
  "created_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "financial_transactions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "financial_transactions_transaction_number_key" UNIQUE ("transaction_number"),
  CONSTRAINT "financial_transactions_idempotency_key_key" UNIQUE ("idempotency_key"),
  CONSTRAINT "financial_transactions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "idx_financial_txns_company_created" ON "financial_transactions"("company_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_financial_txns_reference" ON "financial_transactions"("reference_type", "reference_id");
CREATE INDEX IF NOT EXISTS "idx_financial_txns_category" ON "financial_transactions"("category");

-- 5. Create client_payout_requests
CREATE TABLE IF NOT EXISTS "client_payout_requests" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "payout_number" VARCHAR(64) NOT NULL,
  "company_id" UUID NOT NULL,
  "amount" NUMERIC(15, 4) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "status" "client_payout_status" NOT NULL DEFAULT 'requested',
  "bank_name" TEXT,
  "account_holder" TEXT,
  "account_number" TEXT,
  "iban" TEXT,
  "notes" TEXT,
  "rejection_reason" TEXT,
  "payout_reference" TEXT,
  "requested_by" UUID,
  "reviewed_by" UUID,
  "reviewed_at" TIMESTAMPTZ(6),
  "paid_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "client_payout_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "client_payout_requests_payout_number_key" UNIQUE ("payout_number"),
  CONSTRAINT "client_payout_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "idx_client_payouts_company_status" ON "client_payout_requests"("company_id", "status");
CREATE INDEX IF NOT EXISTS "idx_client_payouts_status_created" ON "client_payout_requests"("status", "created_at" DESC);

-- 6. Create financial_policies
CREATE TABLE IF NOT EXISTS "financial_policies" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "key" VARCHAR(64) NOT NULL,
  "value" TEXT NOT NULL,
  "description" TEXT,
  "updated_by" UUID,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "financial_policies_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "financial_policies_key_key" UNIQUE ("key")
);

-- Seed baseline initial policies
INSERT INTO "financial_policies" ("id", "key", "value", "description")
VALUES 
  (gen_random_uuid(), 'cutover_active', 'true', 'Whether Financial Management is the active financial system'),
  (gen_random_uuid(), 'cod_eligibility', 'on_remittance', 'When COD is credited to available balance: on_remittance, on_collection, on_delivered'),
  (gen_random_uuid(), 'cod_holding_days', '0', 'Holding days after delivery before COD is eligible'),
  (gen_random_uuid(), 'shipping_fee_timing', 'at_dispatch', 'When shipping fee is debited to client account: at_dispatch or on_delivered'),
  (gen_random_uuid(), 'minimum_payout_amount', '10.00', 'Minimum allowed client payout request in USD')
ON CONFLICT ("key") DO NOTHING;
