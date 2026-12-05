-- M1-05 (D-129, D-134): partial return receipt.
-- "Confirm return receipt" records, per OMS return line, how many units came back good and how many
-- were damaged, and where the damaged remainder went (quarantine or scrap). The client portal shows the
-- two quantities only. Existing returns keep NULL (received before this change: nothing is guessed).
-- Additive and safe to run twice. The money (COD, returned fee) still reads the line `quantity` only.
ALTER TABLE "oms_return_lines"
    ADD COLUMN IF NOT EXISTS "good_quantity" DECIMAL(15,4),
    ADD COLUMN IF NOT EXISTS "damaged_quantity" DECIMAL(15,4),
    ADD COLUMN IF NOT EXISTS "damaged_disposition" VARCHAR(16);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_oms_return_lines_receipt'
    ) THEN
        ALTER TABLE "oms_return_lines"
            ADD CONSTRAINT "chk_oms_return_lines_receipt" CHECK (
                ("good_quantity" IS NULL OR "good_quantity" >= 0)
                AND ("damaged_quantity" IS NULL OR "damaged_quantity" >= 0)
                AND ("damaged_disposition" IS NULL OR "damaged_disposition" IN ('quarantine', 'scrap'))
            );
    END IF;
END $$;
