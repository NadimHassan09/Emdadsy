/**
 * FIN-0003: client finance responses are built from explicit allow-lists.
 * A field reaches the client only if it is named here, so a new internal column (carrier cost,
 * margin, rate snapshot, notes) never leaks by accident. Draft invoices are never shown.
 */

type Row = Record<string, unknown>;

function pick<T extends readonly string[]>(row: Row, keys: T): { [K in T[number]]: unknown } {
  const out: Row = {};
  for (const k of keys) if (k in row) out[k] = row[k];
  return out as { [K in T[number]]: unknown };
}

export const CLIENT_INVOICE_FIELDS = [
  'id',
  'companyId',
  'billingCycleId',
  'invoiceSource',
  'invoiceNumber',
  'status',
  'subtotalAmount',
  'discountAmount',
  'vatAmount',
  'vatPercentage',
  'grandTotal',
  'totalAmount',
  'dueDate',
  'issuedAt',
  'createdAt',
  'updatedAt',
] as const;

export const CLIENT_CYCLE_FIELDS = ['id', 'startsAt', 'endsAt', 'status'] as const;

export const CLIENT_INVOICE_LINE_FIELDS = [
  'id',
  'type',
  'lineSource',
  'description',
  'quantity',
  'unitPrice',
  'totalPrice',
] as const;

export const CLIENT_PLAN_FIELDS = [
  'id',
  'companyId',
  'active',
  'cycleLengthDays',
  'fixedSubscriptionFee',
  'inboundOrderFee',
  'outboundOrderFee',
  'outboundBaseFee',
  'outboundIncludedItems',
  'outboundAdditionalItemFee',
  'packagingFee',
  'qualityCheckFee',
  'excessVolumeFeePerDay',
  'excessWeightFeePerDay',
  'reservedVolume',
  'reservedWeight',
  'createdAt',
  'updatedAt',
] as const;

export const CLIENT_BREAKDOWN_FIELDS = ['invoiceId', 'invoiceNumber', 'status', 'period', 'total', 'statement'] as const;
export const CLIENT_BREAKDOWN_SECTION_FIELDS = [
  'kind',
  'orderCount',
  'statusCounts',
  'billed',
  'fulfillmentTotal',
  'shippingTotal',
] as const;
export const CLIENT_BREAKDOWN_ORDER_FIELDS = [
  'orderItemId',
  'orderId',
  'orderNumber',
  'status',
  'linesCount',
  'weightKg',
  'charged',
  'fulfillmentFee',
  'shippingFee',
  'shippingFeeAlreadySettled',
] as const;

/** Invoice statuses a client may see (drafts are internal work in progress). */
export const CLIENT_VISIBLE_INVOICE_STATUSES = ['unpaid', 'paid', 'cancelled', 'open', 'overdue'] as const;

export function isClientVisibleInvoice(status: unknown): boolean {
  return (CLIENT_VISIBLE_INVOICE_STATUSES as readonly string[]).includes(String(status));
}

export function toClientInvoice(invoice: Row) {
  const out: Row = pick(invoice, CLIENT_INVOICE_FIELDS);
  if ('billingCycle' in invoice) {
    const cycle = invoice.billingCycle as Row | null;
    out.billingCycle = cycle ? pick(cycle, CLIENT_CYCLE_FIELDS) : null;
  }
  if (Array.isArray(invoice.lines)) {
    out.lines = (invoice.lines as Row[]).map((l) => pick(l, CLIENT_INVOICE_LINE_FIELDS));
  }
  return out;
}

export function toClientPlan(plan: Row | null | undefined) {
  return plan ? pick(plan, CLIENT_PLAN_FIELDS) : null;
}

export function toClientCycle(cycle: Row | null | undefined) {
  return cycle ? pick(cycle, CLIENT_CYCLE_FIELDS) : null;
}

export function toClientBreakdown(breakdown: Row) {
  const out: Row = pick(breakdown, CLIENT_BREAKDOWN_FIELDS);
  out.sections = ((breakdown.sections as Row[]) ?? []).map((s) => ({
    ...pick(s, CLIENT_BREAKDOWN_SECTION_FIELDS),
    orders: ((s.orders as Row[]) ?? []).map((o) => pick(o, CLIENT_BREAKDOWN_ORDER_FIELDS)),
  }));
  return out;
}
