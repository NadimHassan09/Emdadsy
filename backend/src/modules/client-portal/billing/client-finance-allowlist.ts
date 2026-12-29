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
  'codFeePercent',
  'createdAt',
  'updatedAt',
] as const;

/** FIN-0144: the plan's fulfillment rule per order type (prices only). */
export const CLIENT_PLAN_RULE_FIELDS = [
  'baseWeightKg',
  'baseUnits',
  'basePrice',
  'weightStepKg',
  'weightStepPrice',
  'unitStep',
  'unitStepPrice',
] as const;

/** FIN-0144: usage in the current cycle per order type (fees fixed when the orders left). */
export const CLIENT_USAGE_FIELDS = ['type', 'orders', 'units', 'weightKg', 'fulfillmentFees'] as const;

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

/** D-181: with new orders in SYP the shop sees no dollar price: the plan's dates and space, and how much it used. */
export function withoutPrices(plan: Row | null, usage: Row[]) {
  const { id, companyId, active, cycleLengthDays, reservedVolume, reservedWeight, createdAt, updatedAt } = plan ?? {};
  return {
    plan: plan && { id, companyId, active, cycleLengthDays, reservedVolume, reservedWeight, createdAt, updatedAt },
    usage: usage.map(({ fulfillmentFees: _fees, ...used }) => used),
    // An invoice is from the old money system, in dollars; the shop still finds it on the invoices page.
    currentInvoice: null,
  };
}

export function toClientPlan(plan: Row | null | undefined) {
  if (!plan) return null;
  const out: Row = pick(plan, CLIENT_PLAN_FIELDS);
  if (plan.rules && typeof plan.rules === 'object') {
    const rules: Row = {};
    for (const type of ['inbound', 'outbound', 'oms'] as const) {
      const r = (plan.rules as Row)[type];
      if (r && typeof r === 'object') rules[type] = pick(r as Row, CLIENT_PLAN_RULE_FIELDS);
    }
    out.rules = rules;
  }
  return out;
}

export function toClientUsage(rows: Row[]) {
  return rows.map((r) => pick(r, CLIENT_USAGE_FIELDS));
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
