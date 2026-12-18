-- D-146 (owner 2026-12-18): an order's subtotal is the products total only. It used to add the
-- shipping fee, so a $15 COD with a $3 fee showed a $18 "total". COD and the shipping fee are
-- different things and are never added together.
-- Data only: fixes the orders whose stored subtotal is exactly "products + shipping fee". Every other
-- order (no fee, a typed subtotal, lines without a price) is left as it is. Re-running changes nothing.
WITH products AS (
    SELECT l.oms_order_id,
           SUM(COALESCE(l.line_total, l.unit_price * l.requested_quantity)) AS total
    FROM oms_order_lines l
    GROUP BY l.oms_order_id
    HAVING bool_and(l.line_total IS NOT NULL OR l.unit_price IS NOT NULL)
)
UPDATE oms_orders o
SET subtotal = p.total
FROM products p
WHERE p.oms_order_id = o.id
  AND o.shipping_fee > 0
  AND o.subtotal = p.total + o.shipping_fee;
