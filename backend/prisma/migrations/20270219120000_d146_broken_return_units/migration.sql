-- D-146 (owner 2026-12-18): returned units staff mark as broken are recorded on the return line with
-- damaged_disposition = 'broken' and are never put back into stock. The receipt check (M1-05) only
-- allowed 'quarantine' and 'scrap'; it now also allows 'broken'. No data changes; widening only.
ALTER TABLE "oms_return_lines" DROP CONSTRAINT IF EXISTS "chk_oms_return_lines_receipt";
ALTER TABLE "oms_return_lines"
    ADD CONSTRAINT "chk_oms_return_lines_receipt" CHECK (
        ("good_quantity" IS NULL OR "good_quantity" >= 0)
        AND ("damaged_quantity" IS NULL OR "damaged_quantity" >= 0)
        AND ("damaged_disposition" IS NULL OR "damaged_disposition" IN ('broken', 'quarantine', 'scrap'))
    );
