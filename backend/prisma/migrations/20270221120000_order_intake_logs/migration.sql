-- D-149 (owner 2026-12-18): a full log of every attempt to create an OMS order (public API, client
-- form, client import, admin form, admin import): what arrived exactly as it arrived (raw body or the
-- uploaded file), what the system processed, who sent it and from where (IP chain, user agent), the
-- transport facts (Content-Length vs bytes received, client disconnects, body-parser errors) and the
-- answer. Staff only; kept 180 days by a daily job. New table only: nothing existing changes.
CREATE TABLE "order_intake_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "received_at" TIMESTAMPTZ(6) NOT NULL,
    "duration_ms" INTEGER,
    "channel" VARCHAR(24) NOT NULL,
    "outcome" VARCHAR(16) NOT NULL,
    "method" VARCHAR(8) NOT NULL,
    "path" TEXT NOT NULL,
    "request_id" VARCHAR(100),
    "status_code" INTEGER,
    "company_id" UUID,
    "actor_id" UUID,
    "actor_role" VARCHAR(40),
    "api_credential_id" UUID,
    "client_ip" VARCHAR(64),
    "forwarded_for" TEXT,
    "proxy_ip" VARCHAR(64),
    "user_agent" TEXT,
    "request_headers" JSONB,
    "content_type" TEXT,
    "content_length_header" BIGINT,
    "bytes_received" BIGINT,
    "content_encoding" TEXT,
    "raw_body" TEXT,
    "raw_body_truncated" BOOLEAN NOT NULL DEFAULT false,
    "parsed_body" JSONB,
    "processed_body" JSONB,
    "file_name" TEXT,
    "file_mime" TEXT,
    "file_size" INTEGER,
    "file_sha256" VARCHAR(64),
    "file_content" BYTEA,
    "error_code" VARCHAR(64),
    "error_message" TEXT,
    "error_fields" JSONB,
    "response_body" TEXT,
    "oms_order_id" UUID,
    "order_number" VARCHAR(40),
    "external_order_id" VARCHAR(200),
    "recipient_name" TEXT,
    "recipient_phone" VARCHAR(80),
    "cod_amount" VARCHAR(40),
    "transport" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "order_intake_logs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_order_intake_logs_channel" CHECK ("channel" IN ('api', 'client_form', 'client_import', 'admin_form', 'admin_import')),
    CONSTRAINT "chk_order_intake_logs_outcome" CHECK ("outcome" IN ('created', 'duplicate', 'refused', 'failed', 'aborted'))
);

CREATE INDEX "idx_order_intake_logs_received" ON "order_intake_logs"("received_at" DESC);
CREATE INDEX "idx_order_intake_logs_company" ON "order_intake_logs"("company_id", "received_at" DESC);
CREATE INDEX "idx_order_intake_logs_request" ON "order_intake_logs"("request_id");
CREATE INDEX "idx_order_intake_logs_external" ON "order_intake_logs"("external_order_id");
CREATE INDEX "idx_order_intake_logs_order_number" ON "order_intake_logs"("order_number");
