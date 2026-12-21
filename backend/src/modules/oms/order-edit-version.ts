import { createHash } from 'node:crypto';

/**
 * D-151: a short fingerprint of the fields people edit on an order. The edit window sends back the one it
 * was opened with, so a save never overwrites a colleague's edit. Status, tracking and other carrier
 * updates are not part of it: they keep arriving while the window is open and never make a save fail.
 */
function norm(v: unknown): string {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const text = String(v).trim();
  return /^-?\d+(\.\d+)?$/.test(text) ? String(Number(text)) : text;
}

const fingerprint = (fields: unknown[], lines: unknown[][]): string =>
  createHash('sha1')
    .update(JSON.stringify([fields.map(norm), lines.map((l) => l.map(norm).join('|')).sort()]))
    .digest('hex')
    .slice(0, 16);

export const ORDER_CHANGED_MESSAGE =
  'Someone else edited this order while you had it open. Open it again to see the latest details, then make your change. / قام شخص آخر بتعديل هذا الطلب أثناء فتحه لديك. افتحه من جديد ثم أجرِ التعديل.';

export function orderEditVersion(
  order: Record<string, unknown> & { lines?: Array<Record<string, unknown>> | null },
): string {
  const fields = [
    'recipientName', 'recipientPhone', 'city', 'district', 'addressLine1', 'addressLine2',
    'deliveryInstructions', 'requiredShipDate', 'notes', 'clientReference', 'paymentMethod', 'codAmount', 'shippingFee',
  ].map((k) => order[k]);
  return fingerprint(
    fields,
    (order.lines ?? []).map((l) => [l.productId, l.requestedQuantity, l.unitPrice, l.discountAmount, l.specificLotId]),
  );
}

/** The same fingerprint for an inbound or outbound order. */
export function warehouseOrderEditVersion(order: {
  date: Date;
  notes: string | null;
  destinationAddress?: string | null;
  lines: Array<{ productId: string; quantity: unknown }>;
}): string {
  return fingerprint(
    [order.date, order.notes, order.destinationAddress],
    order.lines.map((l) => [l.productId, l.quantity]),
  );
}
