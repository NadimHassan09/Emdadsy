import { Prisma } from '@prisma/client';

import { estimatedFee, storedCurrency } from './order-currency';

export type ShippingFeeState = 'estimate' | 'final' | 'at_settlement';
/** `amount` in new lira, without decimals. State null: there is nothing to pay and nothing to expect. */
export type ShippingFeeView = { amount: string | null; state: ShippingFeeState | null };
type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;
type Row = { id: string; status: string; fee: unknown; rate: unknown; charged: unknown };

const NOTHING: ShippingFeeView = { amount: null, state: null };

/**
 * D-181: the shipping fee of lira orders as people see it, by the id of the online or of the warehouse order. One query
 * for a whole page. Charged on an issued or paid settlement: that amount with its issued corrections. Before that: the
 * dollar fee at the rate of the creation day. Orders in dollars, and ids nobody knows, are not in the answer.
 */
export async function shippingFeeViews(db: Db, orderIds: readonly string[]): Promise<Map<string, ShippingFeeView>> {
  const ids = [...new Set(orderIds)];
  if (!ids.length) return new Map();
  const rows = await db.$queryRaw<Row[]>`
    SELECT o.id, o.status, o.fee, o.rate, c.charged
    FROM (
      SELECT m.id, m.id AS source_id, 'oms_order' AS source_type, m.status::text AS status, m.shipping_fee AS fee, m.fee_estimate_rate AS rate
        FROM oms_orders m WHERE m.id = ANY(${ids}::uuid[]) AND m.currency = 'SYP_NEW'
      UNION ALL
      SELECT w.id, COALESCE(m.id, w.id), CASE WHEN m.id IS NULL THEN 'outbound_order' ELSE 'oms_order' END,
             COALESCE(m.status::text, w.status::text), COALESCE(m.shipping_fee, w.shipping_fee), m.fee_estimate_rate
        FROM outbound_orders w LEFT JOIN oms_orders m ON m.outbound_order_id = w.id
       WHERE w.id = ANY(${ids}::uuid[]) AND COALESCE(m.currency, w.currency) = 'SYP_NEW'
    ) o
    LEFT JOIN LATERAL (
      SELECT SUM(l.shipping_fee) - COALESCE((
               SELECT SUM(k.correction_amount) FROM settlement_lines k JOIN settlements t ON t.id = k.settlement_id
                WHERE k.correction_source_id = o.source_id AND k.correction_kind = 'shipping_fee' AND k.removed_at IS NULL
                  AND t.status IN ('issued', 'settled')), 0) AS charged
        FROM settlement_lines l JOIN settlements s ON s.id = l.settlement_id
       WHERE l.source_type = o.source_type AND l.source_id = o.source_id AND l.removed_at IS NULL AND s.status IN ('issued', 'settled')
    ) c ON TRUE`;
  return new Map(rows.map((r) => [r.id, viewOf(r)]));
}

function viewOf(r: Row): ShippingFeeView {
  if (r.charged != null) return { amount: new Prisma.Decimal(String(r.charged)).toFixed(0), state: 'final' };
  if (r.status === 'cancelled' || r.status === 'rejected') return NOTHING;
  const estimate = estimatedFee(r.fee == null ? null : String(r.fee), r.rate == null ? null : String(r.rate));
  return estimate?.gt(0) ? { amount: estimate.toFixed(0), state: 'estimate' } : { amount: null, state: 'at_settlement' };
}

/** An order row with its stored currency and a dollar fee nobody replaced yet. */
type OrderRow = { id?: unknown; currency?: unknown; shippingFee?: unknown };
const isDollarOrder = (o: OrderRow) => storedCurrency(o.currency as string | null | undefined) === 'USD';

/**
 * The same orders as a shop may read them: a lira order has its fee in lira and `shippingFeeState`. A dollar order is
 * the same object as before. Without an answer for an order (or without a database) the fee is empty, never dollars.
 */
export async function withShopFees<T extends object>(db: Db | undefined, orders: readonly T[]): Promise<T[]> {
  const ids = orders.filter((o) => (o as OrderRow).currency === 'SYP_NEW').map((o) => (o as OrderRow).id);
  const views = db ? await shippingFeeViews(db, ids.filter((id): id is string => typeof id === 'string')) : new Map<string, ShippingFeeView>();
  return orders.map((o) => {
    if (isDollarOrder(o)) return o;
    const view = views.get(String((o as OrderRow).id)) ?? NOTHING;
    return { ...o, shippingFee: view.amount, shippingFeeState: view.state };
  });
}
