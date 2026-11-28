CREATE TABLE "client_webhook_endpoints" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "url" TEXT NOT NULL,
  "secret_enc" TEXT NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
  "last_success_at" TIMESTAMPTZ(6),
  "last_failure_at" TIMESTAMPTZ(6),
  "last_error" TEXT,
  "cursor_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "created_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "client_webhook_endpoints_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "client_webhook_endpoints_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "idx_client_webhook_endpoints_company" ON "client_webhook_endpoints"("company_id");

CREATE TABLE "client_webhook_order_state" (
  "endpoint_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "last_status" VARCHAR(40) NOT NULL,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "client_webhook_order_state_pkey" PRIMARY KEY ("endpoint_id","order_id"),
  CONSTRAINT "client_webhook_order_state_endpoint_id_fkey" FOREIGN KEY ("endpoint_id") REFERENCES "client_webhook_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "client_webhook_deliveries" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "endpoint_id" UUID NOT NULL,
  "event" VARCHAR(40) NOT NULL,
  "order_number" TEXT,
  "payload" JSONB NOT NULL,
  "status" VARCHAR(16) NOT NULL DEFAULT 'pending',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "last_http_status" INTEGER,
  "last_error" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "delivered_at" TIMESTAMPTZ(6),
  CONSTRAINT "client_webhook_deliveries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "client_webhook_deliveries_endpoint_id_fkey" FOREIGN KEY ("endpoint_id") REFERENCES "client_webhook_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "idx_client_webhook_deliveries_due" ON "client_webhook_deliveries"("status","next_attempt_at");
CREATE INDEX "idx_client_webhook_deliveries_endpoint" ON "client_webhook_deliveries"("endpoint_id","created_at" DESC);
