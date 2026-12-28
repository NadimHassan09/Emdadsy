-- D-169: the daily check of the new Syrian lira. It only reads, and it prints counts, never names or amounts.
-- Every line must say 0 (lines 7, 8 and 10 may be explained row by row). How to run it: ops/server/README.md.
--
--   psql <database> -f lira-check.sql                      the ten daily checks
--   psql <database> -v before=<copy> -f lira-check.sql     also check 11, against the copy taken before a release;
--                                                          only right after the release, before people work again
\set QUIET on
\pset footer off
\set ON_ERROR_STOP on
-- An answer with hidden rows would look like 0: fail instead.
SET row_security = off;

\if :{?before}
  \set live :DBNAME
  \c :before
  SET row_security = off;
  \copy (SELECT 'oms_orders', id, concat_ws('|', currency, cod_amount, subtotal, shipping_fee) FROM oms_orders WHERE currency IS DISTINCT FROM 'SYP_NEW' UNION ALL SELECT 'cod_records', id, concat_ws('|', currency, original_amount, status) FROM cod_records WHERE currency <> 'SYP_NEW' UNION ALL SELECT 'settlements', id, concat_ws('|', status, cod_total, charges_total, adjustments_total, net) FROM settlements) TO PROGRAM 'cat > /tmp/lira-check-before.tsv'
  \c :live
  SET row_security = off;
  CREATE TEMP TABLE lira_check_before (t text, id uuid, was text);
  \copy lira_check_before FROM PROGRAM 'cat /tmp/lira-check-before.tsv; rm -f /tmp/lira-check-before.tsv'
  SELECT count(*) AS changed FROM lira_check_before b LEFT JOIN (
      SELECT 'oms_orders' AS t, id, concat_ws('|', currency, cod_amount, subtotal, shipping_fee) AS now FROM oms_orders
      UNION ALL SELECT 'cod_records', id, concat_ws('|', currency, original_amount, status) FROM cod_records
      UNION ALL SELECT 'settlements', id, concat_ws('|', status, cod_total, charges_total, adjustments_total, net) FROM settlements
    ) n ON n.t = b.t AND n.id = b.id WHERE n.now IS DISTINCT FROM b.was
  \gset
\else
  \set changed 'not compared'
\endif

WITH
line AS ( -- the lines that count: not removed, and not on a cancelled settlement
  SELECT l.*, s.status AS s_status, s.new_syp_per_usd AS rate, l.currency = 'SYP_NEW' AS lira,
         s.status = 'settled' OR CASE WHEN l.currency = 'SYP_NEW' THEN s.syp_paid_at ELSE s.usd_paid_at END IS NOT NULL AS paid
    FROM settlement_lines l JOIN settlements s ON s.id = l.settlement_id
   WHERE l.removed_at IS NULL AND s.status <> 'cancelled'
),
origin AS ( -- the currency of what each line is for
  SELECT l.id, l.lira, o.currency FROM line l JOIN oms_orders o ON l.source_type = 'oms_order' AND o.id = l.source_id
  UNION ALL SELECT l.id, l.lira, o.currency FROM line l JOIN outbound_orders o ON l.source_type = 'outbound_order' AND o.id = l.source_id
  UNION ALL SELECT l.id, l.lira, o.currency FROM line l JOIN inbound_orders o ON l.source_type = 'inbound_order' AND o.id = l.source_id
  UNION ALL SELECT l.id, l.lira, o.currency FROM line l JOIN billing_cycles o ON l.source_type = 'billing_cycle' AND o.id = l.source_id
  UNION ALL SELECT l.id, l.lira, o.currency FROM line l JOIN cod_records o ON o.id = l.cod_record_id
  UNION ALL SELECT l.id, l.lira, o.currency FROM line l JOIN settlement_lines o ON o.id = l.corrects_line_id
),
fee AS ( -- a dollar price in lira: rounded to 10, and never 0 for a price above 0 (feeInLira in order-currency.ts)
  SELECT l.id, f.lira, CASE WHEN f.usd * l.rate > 0 THEN greatest(10, round(f.usd * l.rate / 10) * 10) ELSE 0 END AS should_be
    FROM line l CROSS JOIN LATERAL (VALUES
      (l.shipping_fee, l.shipping_fee_usd, l.shipping_fee_edited),
      (l.fulfillment_fee, l.fulfillment_fee_usd, coalesce(l.amount_overrides, '{}') ? 'fulfillmentFee'),
      (l.subscription_fee, l.subscription_fee_usd, coalesce(l.amount_overrides, '{}') ? 'subscriptionFee')
    ) f(lira, usd, typed)
   WHERE l.lira AND l.rate IS NOT NULL AND f.usd IS NOT NULL AND NOT f.typed
),
total AS (
  SELECT settlement_id AS id, lira, sum(cod_amount) AS cod, sum(fulfillment_fee + shipping_fee + cod_fee + subscription_fee) AS charges,
         sum(adjustment) AS adjustments, sum(net) AS net
    FROM line GROUP BY 1, 2
),
lira_order AS (
  SELECT * FROM oms_orders WHERE currency = 'SYP_NEW' AND deleted_at IS NULL AND status::text NOT IN ('cancelled', 'rejected')
)
SELECT "check", "must be 0", what FROM (
  SELECT 1 AS "check", (SELECT count(DISTINCT id) FROM origin WHERE lira <> coalesce(currency = 'SYP_NEW', false))::text AS "must be 0",
         'settlement lines in another currency than their order, inbound order, cycle, COD or corrected line' AS what
  UNION ALL SELECT 2, (SELECT count(*) FROM settlements s WHERE s.status IN ('issued', 'settled') AND (s.rate_fixed_at IS NULL OR s.new_syp_per_usd IS NULL)
      AND EXISTS (SELECT 1 FROM line l WHERE l.settlement_id = s.id AND l.lira))::text,
         'issued or settled settlements with lira lines and no fixed rate'
  UNION ALL SELECT 3, (SELECT count(*) FROM settlements WHERE status = 'draft' AND own_syp_per_usd IS NOT NULL AND new_syp_per_usd IS DISTINCT FROM own_syp_per_usd)::text,
         'drafts with their own rate that use another one'
  UNION ALL SELECT 4, ((SELECT count(*) FROM line l JOIN cod_records c ON c.id = l.cod_record_id WHERE l.paid AND c.status <> 'settled')
      + (SELECT count(*) FROM cod_records c WHERE c.status = 'settled' AND NOT EXISTS (
           SELECT 1 FROM settlements s WHERE s.id = c.settlement_id
              AND (s.status = 'settled' OR CASE WHEN c.currency = 'SYP_NEW' THEN s.syp_paid_at ELSE s.usd_paid_at END IS NOT NULL))))::text,
         'CODs of a paid part that are not settled, or settled ones of an open part'
  UNION ALL SELECT 5, (SELECT count(DISTINCT id) FROM fee WHERE lira <> should_be)::text,
         'lira lines with a fee that is not its dollar price at the settlement''s rate, and nobody typed it'
  UNION ALL SELECT 6, (SELECT count(*) FROM settlements s LEFT JOIN total u ON u.id = s.id AND NOT u.lira LEFT JOIN total p ON p.id = s.id AND p.lira
      WHERE s.status <> 'cancelled' AND (
        (s.cod_total, s.charges_total, s.adjustments_total, s.net)
          IS DISTINCT FROM (coalesce(u.cod, 0), coalesce(u.charges, 0), coalesce(u.adjustments, 0), coalesce(u.net, 0))
        OR (s.cod_total_syp, s.charges_total_syp, s.adjustments_total_syp, s.net_syp)
          IS DISTINCT FROM (coalesce(p.cod, 0), coalesce(p.charges, 0), coalesce(p.adjustments, 0), coalesce(p.net, 0))))::text,
         'settlements whose total is not the sum of their lines, lira and dollars each on its own'
  UNION ALL SELECT 7, (SELECT count(*) FROM lira_order o WHERE coalesce(o.shipping_fee, 0) = 0
      AND NOT coalesce(o.client_shipping_rate_breakdown ?| array['manualOverride', 'groupId'], false)
      AND NOT EXISTS (SELECT 1 FROM finance_missing_values m WHERE m.entity_type = 'oms_order' AND m.entity_id = o.id AND m.field = 'shipping_fee'))::text,
         'lira orders with a shipping fee of 0 that nobody chose and that is not on Needs attention'
  UNION ALL SELECT 8, (SELECT count(*) FROM lira_order WHERE shipping_fee > 100)::text,
         'lira orders with a shipping fee above 100 dollars (lira written in a dollar field?)'
  UNION ALL SELECT 9, (SELECT count(*) FROM cod_records WHERE currency = 'SYP_NEW'
      AND (account_amount IS NOT NULL OR account_fx_rate IS NOT NULL OR original_amount <> trunc(original_amount)))::text,
         'lira CODs with a dollar value or with decimals'
  UNION ALL SELECT 10, (SELECT count(*) FROM lira_order WHERE fee_estimate_rate IS NULL)::text,
         'lira orders without the rate of their day (or there was no rate that day)'
  UNION ALL SELECT 11, :'changed',
         'dollar orders, CODs and settlements that differ from the copy taken before the release'
) report ORDER BY 1;
