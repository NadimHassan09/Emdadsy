-- Finance redesign, stage 1: plan rates, rate history, default shipping price list,
-- client shipping-fee change history, and who/why on manual carrier-cost corrections.
-- Additive only: no column or table is dropped, so the previous release keeps running.

-- 1) Billing plans: OMS order fee and COD fee percent.
ALTER TABLE "billing_plans"
    ADD COLUMN "oms_order_fee"   DECIMAL(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN "cod_fee_percent" DECIMAL(5, 2)  NOT NULL DEFAULT 0;

ALTER TABLE "billing_plans"
    ADD CONSTRAINT "billing_plans_oms_order_fee_check"   CHECK ("oms_order_fee" >= 0),
    ADD CONSTRAINT "billing_plans_cod_fee_percent_check" CHECK ("cod_fee_percent" >= 0 AND "cod_fee_percent" <= 100);

-- Existing plans: the OMS fee starts at the plan's outbound fee (it already covered OMS orders); COD % starts at 0.
UPDATE "billing_plans"
   SET "oms_order_fee" = ROUND(CASE WHEN "outbound_order_fee" > 0 THEN "outbound_order_fee" ELSE "outbound_base_fee" END, 2);

-- 2) Rate history: the rates in force when an order was created.
CREATE TABLE "billing_plan_rate_revisions" (
    "id"                     UUID           NOT NULL DEFAULT gen_random_uuid(),
    "company_id"             UUID           NOT NULL,
    "billing_plan_id"        UUID           NOT NULL,
    "effective_from"         TIMESTAMPTZ(6) NOT NULL,
    "oms_order_fee"          DECIMAL(12, 2) NOT NULL,
    "cod_fee_percent"        DECIMAL(5, 2)  NOT NULL,
    "inbound_order_fee"      DECIMAL(10, 4) NOT NULL,
    "outbound_order_fee"     DECIMAL(10, 4) NOT NULL,
    "fixed_subscription_fee" DECIMAL(12, 2) NOT NULL,
    "changed_by_user_id"     UUID,
    "created_at"             TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_plan_rate_revisions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "billing_plan_rate_revisions_company_id_fkey"
        FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "billing_plan_rate_revisions_billing_plan_id_fkey"
        FOREIGN KEY ("billing_plan_id") REFERENCES "billing_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "billing_plan_rate_revisions_changed_by_user_id_fkey"
        FOREIGN KEY ("changed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "idx_billing_plan_rate_revisions_company" ON "billing_plan_rate_revisions"("company_id", "effective_from");

-- Every existing plan gets its current rates as the first revision, effective from when the plan was created.
INSERT INTO "billing_plan_rate_revisions"
    ("company_id", "billing_plan_id", "effective_from", "oms_order_fee", "cod_fee_percent",
     "inbound_order_fee", "outbound_order_fee", "fixed_subscription_fee")
SELECT "company_id", "id", "created_at", "oms_order_fee", "cod_fee_percent",
       "inbound_order_fee", "outbound_order_fee", "fixed_subscription_fee"
  FROM "billing_plans";

-- 3) Client shipping-fee changes on an order: old, new, who, when, why. Visible to the client.
CREATE TABLE "oms_order_shipping_fee_changes" (
    "id"              UUID           NOT NULL DEFAULT gen_random_uuid(),
    "oms_order_id"    UUID           NOT NULL,
    "company_id"      UUID           NOT NULL,
    "previous_amount" DECIMAL(15, 4),
    "new_amount"      DECIMAL(15, 4) NOT NULL,
    "reason"          TEXT           NOT NULL,
    "actor_user_id"   UUID,
    "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "oms_order_shipping_fee_changes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "oms_order_shipping_fee_changes_oms_order_id_fkey"
        FOREIGN KEY ("oms_order_id") REFERENCES "oms_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "oms_order_shipping_fee_changes_company_id_fkey"
        FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "oms_order_shipping_fee_changes_actor_user_id_fkey"
        FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "oms_order_shipping_fee_changes_reason_check" CHECK (length(btrim("reason")) > 0)
);
CREATE INDEX "idx_oms_order_shipping_fee_changes_order" ON "oms_order_shipping_fee_changes"("oms_order_id", "created_at");

-- 4) Manual carrier-cost corrections record who and why.
ALTER TABLE "carrier_cost_changes"
    ADD COLUMN "reason"        TEXT,
    ADD COLUMN "actor_user_id" UUID;

-- 5) Mandatory default shipping price list (global, covers all 14 governorates).
ALTER TABLE "shipping_fee_groups" ADD COLUMN "is_default" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "shipping_fee_groups"
    ADD CONSTRAINT "shipping_fee_groups_default_is_global" CHECK (NOT "is_default" OR "company_id" IS NULL);

DO $$
DECLARE
  govs TEXT[] := ARRAY['إدلب', 'الحسكة', 'الرقة', 'السويداء', 'القنيطرة', 'اللاذقية', 'حلب',
                       'حماة', 'حمص', 'درعا', 'دمشق', 'دير الزور', 'ريف دمشق', 'طرطوس'];
  base_price NUMERIC;
  default_id UUID;
BEGIN
  -- Active global groups that already price a governorate keep their price and join the default list.
  UPDATE "shipping_fee_groups" grp
     SET "is_default" = true
   WHERE grp."company_id" IS NULL
     AND grp."active"
     AND EXISTS (SELECT 1 FROM "shipping_fee_group_locations" l
                  WHERE l."group_id" = grp."id" AND l."level" = 'governorate' AND l."governorate" = ANY (govs));

  -- Governorates still without an active global price get one group at the owner's own configured price.
  IF EXISTS (
    SELECT 1 FROM unnest(govs) AS g(name)
     WHERE NOT EXISTS (SELECT 1 FROM "shipping_fee_group_locations" l
                         JOIN "shipping_fee_groups" grp ON grp."id" = l."group_id"
                        WHERE grp."company_id" IS NULL AND grp."active"
                          AND l."level" = 'governorate' AND l."governorate" = g.name)
  ) THEN
    SELECT grp."base_rate" INTO base_price
      FROM "shipping_fee_groups" grp
     WHERE grp."company_id" IS NULL
       AND EXISTS (SELECT 1 FROM "shipping_fee_group_locations" l
                    WHERE l."group_id" = grp."id" AND l."level" = 'governorate')
     ORDER BY grp."active" DESC, grp."updated_at" DESC
     LIMIT 1;

    INSERT INTO "shipping_fee_groups"
        ("company_id", "name_ar", "name_en", "area_category", "base_rate", "active", "sort_order", "is_default", "updated_at")
    VALUES (NULL, 'التسعيرة الافتراضية', 'Default price list', 'region', COALESCE(base_price, 3.50), true, 1000, true, CURRENT_TIMESTAMP)
    RETURNING "id" INTO default_id;

    -- One location belongs to one group per scope: take these governorates from inactive global groups.
    UPDATE "shipping_fee_group_locations" l
       SET "group_id" = default_id
      FROM "shipping_fee_groups" grp
     WHERE grp."id" = l."group_id"
       AND grp."company_id" IS NULL
       AND NOT grp."active"
       AND l."level" = 'governorate'
       AND l."governorate" = ANY (govs);

    -- Keep one row per governorate if two inactive groups held the same one.
    DELETE FROM "shipping_fee_group_locations" a
     USING "shipping_fee_group_locations" b
     WHERE a."group_id" = default_id AND b."group_id" = default_id
       AND a."location_key" = b."location_key" AND a."id" > b."id";

    INSERT INTO "shipping_fee_group_locations" ("group_id", "company_id", "location_key", "level", "governorate")
    SELECT default_id, NULL, g.name, 'governorate', g.name
      FROM unnest(govs) AS g(name)
     WHERE NOT EXISTS (SELECT 1 FROM "shipping_fee_group_locations" l
                         JOIN "shipping_fee_groups" grp ON grp."id" = l."group_id"
                        WHERE grp."company_id" IS NULL
                          AND (grp."active" OR grp."id" = default_id)
                          AND l."level" = 'governorate' AND l."governorate" = g.name);
  END IF;
END $$;
