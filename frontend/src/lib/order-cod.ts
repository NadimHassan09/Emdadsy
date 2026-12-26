/**
 * The COD that goes with a shipping price request (D-147, D-159): the order's COD and nothing else.
 * A prepaid order has none, so its products total is never sent as money to collect.
 */
export function orderCodForQuote(order: { codAmount?: string | number | null } | null | undefined): number | null {
  const raw = order?.codAmount;
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}
