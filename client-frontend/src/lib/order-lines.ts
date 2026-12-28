import { liraLineProblem, type FormCurrency } from '../../../shared/lib/order-form-currency';

export type DraftOrderLine = { productId: string; requestedQuantity: string; unitPrice: string };
export type OrderLineInput = { productId: string; requestedQuantity: number; unitPrice?: number | null };

/**
 * The products of the order form, checked and ready to send, or the first problem (English key).
 * D-159: a prepaid order has no amount to collect, so its price may stay empty; it is then not sent (never 0).
 * On an edit it is sent as null, because a missing price means "not changed" there.
 */
export function orderLinesFromDraft(
  draft: DraftOrderLine[],
  paymentMethod: string,
  opts: { edit?: boolean; currency?: FormCurrency } = {},
): { lines: OrderLineInput[]; error?: undefined } | { error: string; lines?: undefined } {
  const lines: OrderLineInput[] = [];
  for (const l of draft) {
    if (!l.productId.trim()) return { error: 'Product is required on every line.' };
    if (!l.requestedQuantity.trim()) return { error: 'Qty is required on every line.' };
    const requestedQuantity = Number(l.requestedQuantity);
    if (!(requestedQuantity > 0) || !Number.isFinite(requestedQuantity)) return { error: 'Qty must be a positive number.' };
    const noPrice = l.unitPrice.trim() === '';
    const price = Number(l.unitPrice);
    if (noPrice ? paymentMethod !== 'PREPAID' : !(price >= 0) || !Number.isFinite(price)) {
      return { error: 'Each product line needs a valid price.' };
    }
    const whole = noPrice ? null : liraLineProblem(opts.currency ?? 'USD', requestedQuantity, price);
    if (whole) return { error: whole.en };
    lines.push({ productId: l.productId, requestedQuantity, ...(!noPrice ? { unitPrice: price } : opts.edit ? { unitPrice: null } : {}) });
  }
  return { lines };
}
