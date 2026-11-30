/**
 * What a client may see of a settlement. Built field by field from an allow-list, so carrier
 * costs, exchange rates, margins, internal flags, notes and who-did-what never reach the client.
 */

const CLIENT_STATUSES = new Set(['issued', 'settled', 'cancelled']);

/** Drafts are internal work in progress. */
export function isVisibleToClient(status: string): boolean {
  return CLIENT_STATUSES.has(status);
}

const SUMMARY_FIELDS = [
  'totalCod',
  'totalCodFees',
  'omsFees',
  'inboundFees',
  'outboundFees',
  'shippingFees',
  'subscriptionFees',
  'customAmounts',
  'carriedForward',
  'totalFees',
  'net',
  'lineCount',
] as const;

const LINE_FIELDS = [
  'id',
  'kind',
  'orderNumber',
  'title',
  'description',
  'cod',
  'codFee',
  'codFeePercent',
  'fulfillmentFee',
  'shippingFee',
  'amount',
  'net',
  'referenceSettlementNumber',
] as const;

type AnyRecord = Record<string, unknown>;

function pick(source: AnyRecord | null | undefined, fields: readonly string[]): AnyRecord {
  const out: AnyRecord = {};
  if (!source) return out;
  for (const f of fields) if (source[f] !== undefined) out[f] = source[f];
  return out;
}

function clientLine(line: AnyRecord): AnyRecord {
  const out = pick(line, LINE_FIELDS);
  // A correction tells the client why its amounts changed; other reasons are internal notes.
  if (line.kind === 'correction' && typeof line.reason === 'string') out.reason = line.reason;
  const adj = line.shippingFeeAdjustment as AnyRecord | null | undefined;
  if (adj) out.shippingFeeAdjustment = { from: adj.from ?? null, to: adj.to ?? null, reason: adj.reason ?? null };
  return out;
}

export function toClientSettlement(detail: AnyRecord) {
  return {
    ...pick(detail, ['id', 'number', 'status', 'issuedAt', 'settledAt', 'cancelledAt', 'reference', 'currency']),
    summary: pick(detail.summary as AnyRecord, SUMMARY_FIELDS),
    lines: ((detail.lines as AnyRecord[]) ?? []).map(clientLine),
  };
}

export function toClientSettlementListItem(row: AnyRecord) {
  return {
    ...pick(row, ['id', 'number', 'status', 'issuedAt', 'settledAt', 'cancelledAt', 'reference', 'currency']),
    summary: pick(row.summary as AnyRecord, SUMMARY_FIELDS),
  };
}
