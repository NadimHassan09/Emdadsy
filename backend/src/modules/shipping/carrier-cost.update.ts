import { carrierPriceCurrency } from './carrier-currency';
import {
  BABEL_EXPRESS_CODE,
  DELIVERY_JOUD_CODE,
  FATIH_CARGO_CODE,
  MOCK_CARRIER_CODE,
  SENA_EXPRESS_CODE,
  SILA_SY_CODE,
} from './shipping.constants';

export type VerifiedCarrierCost = {
  amount: number;
  /** Null when the carrier states no currency (Joud). Never assume USD: see resolveFeeCurrency. */
  currency: string | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function finiteAmount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
}

function currencyText(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  return raw.trim().toUpperCase();
}

function currencyOf(record: Record<string, unknown> | null): string | null {
  return currencyText(record?.currency);
}

/** The objects a carrier may wrap its shipment in: the body, data, shipment, cargo, data.shipment... */
function candidates(body: Record<string, unknown>): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const push = (v: unknown) => {
    const r = asRecord(v);
    if (r && !out.includes(r)) out.push(r);
  };
  push(body);
  const data = asRecord(body.data);
  push(data);
  for (const holder of [body, data]) {
    if (!holder) continue;
    push(holder.shipment);
    push(holder.cargo);
    push(holder.order);
    if (Array.isArray(holder.shipments)) push(holder.shipments[0]);
  }
  push(body.details);
  return out;
}

/**
 * A money field that is either a plain number (with a sibling currency field) or an object
 * `{ amount, currency }` (Sena `delivery_price`, Fatih `shipping_fee`, 2026-12-12 live replies).
 */
function moneyField(
  records: Array<Record<string, unknown>>,
  keys: string[],
  currencyKeys: string[],
): VerifiedCarrierCost | null {
  for (const record of records) {
    for (const key of keys) {
      const value = record[key];
      const obj = asRecord(value);
      if (obj) {
        if (obj.pending_manual_pricing === true) continue;
        const amount = finiteAmount(obj.amount ?? obj.value);
        if (amount != null) return { amount, currency: currencyText(obj.currency) };
        continue;
      }
      const amount = finiteAmount(value);
      if (amount == null) continue;
      let currency: string | null = null;
      for (const ck of currencyKeys) {
        currency = currencyText(record[ck]);
        if (currency) break;
      }
      return { amount, currency };
    }
  }
  return null;
}

/**
 * Actual carrier fee, read only from fields the carrier uses for its own shipping price, with the
 * currency the carrier states. Quote totals, COD and the client shipping rate are ignored.
 *
 * Live shapes (2026-12-12, create reply / tracking / webhook):
 * - Sena: `delivery_price: { amount, currency }` (older: plain number + `currency`).
 * - Sila (and its couriers, e.g. Tarabut): `delivery_fee` + `delivery_fee_currency`. On a cargo record
 *   `currency` is the COD currency, so it is used only when `delivery_fee_currency` is absent
 *   (quote couriers carry the fee currency there).
 * - Fatih: `shipping_fee: { amount, currency, pending_manual_pricing }`.
 * - Joud: `delivery_cost` (GET order) / `"Delivery cost"` (create); no currency; 0 or "" = not priced yet.
 * - Babel: no fee in create or tracking replies; `details.shipping` / `shipping_cost` only if ever sent.
 */
export function extractVerifiedCarrierCost(
  providerCode: string,
  raw: unknown,
): VerifiedCarrierCost | null {
  const body = asRecord(raw);
  if (!body) return null;
  const records = candidates(body);
  const code = providerCode.trim().toUpperCase();

  if (code === BABEL_EXPRESS_CODE) {
    const details = asRecord(body.details);
    const found = moneyField([details, body].filter((r): r is Record<string, unknown> => Boolean(r)), ['shipping', 'shipping_cost', 'shippingCost'], ['currency']);
    if (!found) return null;
    return { amount: found.amount, currency: found.currency ?? currencyOf(body) ?? currencyOf(details) };
  }

  if (code === SILA_SY_CODE) {
    return moneyField(records, ['delivery_fee', 'deliveryFee'], ['delivery_fee_currency', 'deliveryFeeCurrency', 'currency']);
  }

  if (code === SENA_EXPRESS_CODE) {
    return moneyField(records, ['delivery_price', 'shipping_cost', 'shippingCost'], ['delivery_price_currency', 'currency']);
  }

  if (code === FATIH_CARGO_CODE) {
    return moneyField(records, ['shipping_fee', 'shippingFee', 'shipping_cost'], ['shipping_fee_currency', 'currency']);
  }

  if (code === DELIVERY_JOUD_CODE) {
    const found = moneyField(records, ['delivery_cost', 'Delivery cost', 'delivery_fee'], ['currency']);
    // Joud returns 0 / "" until the order is priced.
    return found && found.amount > 0 ? found : null;
  }

  if (code === MOCK_CARRIER_CODE) {
    return moneyField([body], ['shipping_cost', 'shippingCost'], ['currency']);
  }

  return moneyField(records, ['shipping_cost', 'shippingCost'], ['currency']);
}

/**
 * The currency to store with a carrier fee (owner 2026-12-12: never guess USD). The carrier's own
 * currency wins; else the quote currency of the same shipment; else the fee currency already stored;
 * else null (shown as missing, never counted as dollars). D-183: SYP is saved as SYP_NEW, the same lira.
 */
export function resolveFeeCurrency(
  carrierCurrency: string | null | undefined,
  context: { quoteCurrency?: string | null; storedCurrency?: string | null },
): string | null {
  const code = currencyText(carrierCurrency) ?? currencyText(context.quoteCurrency) ?? currencyText(context.storedCurrency);
  return code && carrierPriceCurrency(null, code);
}

export type StoredCarrierCost = {
  amount: number | null;
  currency: string | null;
  /** The shipment's first quote currency: used when the carrier states no currency (Joud). */
  quoteCurrency?: string | null;
  eventAt: Date | null;
  appliedEventIds: string[];
};

export type CarrierCostDecision =
  | { action: 'ignored_no_cost' }
  | { action: 'skipped_duplicate' }
  | { action: 'skipped_stale' }
  | { action: 'unchanged' }
  | {
      action: 'applied';
      amount: number;
      currency: string | null;
      previousAmount: number | null;
      previousCurrency: string | null;
    };

export function decideCarrierCostUpdate(input: {
  providerCode: string;
  raw: unknown;
  externalEventId?: string | null;
  eventAt?: Date | null;
  stored: StoredCarrierCost;
}): CarrierCostDecision {
  const eventId = input.externalEventId?.trim() || null;
  if (eventId && input.stored.appliedEventIds.includes(eventId)) {
    return { action: 'skipped_duplicate' };
  }

  const extracted = extractVerifiedCarrierCost(input.providerCode, input.raw);
  if (!extracted) return { action: 'ignored_no_cost' };
  const verified: VerifiedCarrierCost = {
    amount: extracted.amount,
    currency: resolveFeeCurrency(extracted.currency, {
      quoteCurrency: input.stored.quoteCurrency,
      storedCurrency: input.stored.currency,
    }),
  };

  const incomingAt = input.eventAt ?? null;
  if (input.stored.eventAt && incomingAt && incomingAt.getTime() < input.stored.eventAt.getTime()) {
    return { action: 'skipped_stale' };
  }
  if (
    input.stored.eventAt &&
    incomingAt &&
    incomingAt.getTime() === input.stored.eventAt.getTime() &&
    input.stored.amount != null
  ) {
    return { action: 'skipped_stale' };
  }

  if (
    input.stored.amount != null &&
    input.stored.amount === verified.amount &&
    resolveFeeCurrency(input.stored.currency, {}) === verified.currency
  ) {
    return { action: 'unchanged' };
  }

  return {
    action: 'applied',
    amount: verified.amount,
    currency: verified.currency,
    previousAmount: input.stored.amount,
    previousCurrency: input.stored.currency,
  };
}

export type CarrierMoney = { amount: number; currency: string | null };

export type InitialCarrierFeePlan = {
  /** The shipment's first quote (never changed later); null when nobody knows the price (Joud). */
  quoted: CarrierMoney | null;
  /** The actual carrier fee right after sending: the quote, or the carrier's own booking price. */
  actual: CarrierMoney | null;
  /** History rows to record, oldest first: quote, then booking when the carrier said a different price. */
  changes: Array<{ source: 'quote' | 'booking'; previous: CarrierMoney | null; next: CarrierMoney }>;
};

/**
 * Owner 2026-12-12, when a shipment is sent:
 * - carrier quote = the quote we fetched and picked (value + currency); when none was saved, the price
 *   the carrier states in its create reply;
 * - actual carrier fee starts equal to the quote;
 * - if the create reply states a different price, that is the carrier's first update of the actual fee.
 */
export function planInitialCarrierFee(input: {
  providerCode: string;
  quote: { amount: number | null | undefined; currency: string | null | undefined } | null;
  bookingRaw: unknown;
}): InitialCarrierFeePlan {
  const q = input.quote;
  // A 0 quote is "no real price" (Joud returns 0 before pricing), never free shipping.
  const quoteAmount = q && q.amount != null && Number.isFinite(Number(q.amount)) && Number(q.amount) > 0 ? Number(q.amount) : null;
  let quoted: CarrierMoney | null =
    quoteAmount != null ? { amount: quoteAmount, currency: resolveFeeCurrency(q?.currency, {}) } : null;
  const bookingExtracted = extractVerifiedCarrierCost(input.providerCode, input.bookingRaw);
  const booking: CarrierMoney | null = bookingExtracted
    ? { amount: bookingExtracted.amount, currency: resolveFeeCurrency(bookingExtracted.currency, { quoteCurrency: quoted?.currency }) }
    : null;
  if (!quoted && booking) quoted = booking;
  if (!quoted) return { quoted: null, actual: null, changes: [] };

  const changes: InitialCarrierFeePlan['changes'] = [{ source: 'quote', previous: null, next: quoted }];
  let actual = quoted;
  if (booking && (booking.amount !== quoted.amount || booking.currency !== quoted.currency) && booking !== quoted) {
    changes.push({ source: 'booking', previous: quoted, next: booking });
    actual = booking;
  }
  return { quoted, actual, changes };
}
