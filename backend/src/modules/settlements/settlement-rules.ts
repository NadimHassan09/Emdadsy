import { Prisma } from '@prisma/client';

/**
 * Settlement rules (pure, no database). All client money is USD with 2 decimals.
 * Positive net: Imdad pays the client. Negative net: the client owes Imdad.
 */

export type Decision = 'include' | 'exclude' | 'attention';
export type Basis = 'cod' | 'returned' | 'prepaid';
export type LineKind = 'oms' | 'inbound' | 'outbound' | 'subscription' | 'custom' | 'correction' | 'carry_forward';

export type Classification = {
  decision: Decision;
  basis?: Basis;
  preCutover: boolean;
  reason: string;
};

type Held = { activeSettlementId?: string | null; settledInSettlementId?: string | null };

export type OmsOrderFacts = Held & {
  status: string;
  paymentMethod: string | null;
  codStatus: string | null;
  hasCodRecord: boolean;
  cancelledFromStatus: string | null;
  dispatchedAt: Date | null;
  createdAt: Date;
};

/** Statuses after which the parcel has left the warehouse. */
const DISPATCHED = new Set([
  'shipped',
  'out_for_delivery',
  'delivered',
  'failed_delivery',
  'return_pending_receipt',
  'returned',
]);

/** Before the cutover, fees were billed in the legacy cycle invoices; dispatch time decides. */
export function isPreCutover(at: { dispatchedAt?: Date | null; createdAt: Date }, cutoverAt: Date): boolean {
  return (at.dispatchedAt ?? at.createdAt).getTime() < cutoverAt.getTime();
}

function heldReason(o: Held): string | null {
  if (o.settledInSettlementId) return 'already_settled';
  if (o.activeSettlementId) return 'held_by_another_settlement';
  return null;
}

/** Which OMS orders a new settlement takes, and on what basis. Unclear cases go to a person. */
export function classifyOmsOrder(o: OmsOrderFacts, opts: { cutoverAt: Date }): Classification {
  const preCutover = isPreCutover(o, opts.cutoverAt);
  const held = heldReason(o);
  if (held) return { decision: 'exclude', preCutover, reason: held };
  const isCod = (o.paymentMethod ?? 'COD').toUpperCase() === 'COD';
  const cod = o.hasCodRecord ? o.codStatus : null;

  if (o.status === 'cancelled') {
    if (cod === 'pending' || cod === 'available') {
      return { decision: 'attention', preCutover, reason: 'cancelled_with_open_cod' };
    }
    if (!preCutover && o.cancelledFromStatus && DISPATCHED.has(o.cancelledFromStatus)) {
      return { decision: 'attention', preCutover, reason: 'cancelled_after_dispatch' };
    }
    return { decision: 'exclude', preCutover, reason: 'cancelled' };
  }

  if (o.status === 'delivered') {
    if (!isCod) {
      if (preCutover) return { decision: 'exclude', preCutover, reason: 'pre_cutover_fees_in_legacy_invoices' };
      return { decision: 'include', basis: 'prepaid', preCutover, reason: 'delivered_prepaid' };
    }
    if (cod === 'available') return { decision: 'include', basis: 'cod', preCutover, reason: 'cod_available' };
    if (cod === 'pending') return { decision: 'exclude', preCutover, reason: 'cod_pending' };
    if (cod === 'paid_out') {
      if (preCutover) return { decision: 'exclude', preCutover, reason: 'paid_out_before_cutover' };
      return { decision: 'attention', preCutover, reason: 'paid_out_outside_settlement' };
    }
    if (cod === 'returned') return { decision: 'attention', preCutover, reason: 'delivered_with_returned_cod' };
    return { decision: 'attention', preCutover, reason: 'cod_record_missing' };
  }

  if (o.status === 'returned') {
    if (preCutover) return { decision: 'exclude', preCutover, reason: 'pre_cutover_return' };
    if (cod === 'available' || cod === 'paid_out') {
      return { decision: 'attention', preCutover, reason: 'returned_with_collected_cod' };
    }
    return { decision: 'include', basis: 'returned', preCutover, reason: 'returned' };
  }

  return { decision: 'exclude', preCutover, reason: 'not_finished' };
}

export function classifyInboundOrder(o: Held & { status: string }): Classification {
  const held = heldReason(o);
  if (held) return { decision: 'exclude', preCutover: false, reason: held };
  if (o.status === 'completed') return { decision: 'include', preCutover: false, reason: 'completed' };
  return { decision: 'exclude', preCutover: false, reason: 'not_finished' };
}

const OUTBOUND_DISPATCHED = new Set(['shipped', 'out_for_delivery', 'delivered', 'externally_fulfilled', 'returned']);

/** Outbound orders that belong to an OMS order are charged through the OMS line, never twice. */
export function classifyStandaloneOutbound(o: Held & { status: string; linkedOmsOrderId: string | null }): Classification {
  const held = heldReason(o);
  if (held) return { decision: 'exclude', preCutover: false, reason: held };
  if (o.linkedOmsOrderId) return { decision: 'exclude', preCutover: false, reason: 'charged_with_oms_order' };
  if (OUTBOUND_DISPATCHED.has(o.status)) return { decision: 'include', preCutover: false, reason: 'dispatched' };
  return { decision: 'exclude', preCutover: false, reason: 'not_dispatched' };
}

// ---------------------------------------------------------------------------------------------
// Amounts

const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v == null || v === '' ? 0 : v);
/** Half-up to cents: every line is rounded on its own and totals add the rounded lines. */
export const cents = (v: Prisma.Decimal.Value) => D(v).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
const fmt = (v: Prisma.Decimal.Value) => cents(v).toFixed(2);

export type LineAmounts = {
  cod: string;
  codFee: string;
  fulfillmentFee: string;
  shippingFee: string | null;
  net: string;
  flags: string[];
  notes: string[];
};

export const NOTE_PRE_CUTOVER = 'pre_cutover_fees_in_legacy_invoices';
export const FLAG_MISSING_SHIPPING_FEE = 'missing_shipping_fee';
export const FLAG_CHANGED_SINCE_DRAFT = 'changed_since_draft';

export function computeOmsLineAmounts(input: {
  basis: Basis;
  preCutover: boolean;
  cod: Prisma.Decimal.Value | null;
  codFeePercent: Prisma.Decimal.Value;
  omsFee: Prisma.Decimal.Value;
  shippingFee: Prisma.Decimal.Value | null;
}): LineAmounts {
  const flags: string[] = [];
  const notes: string[] = [];
  const cod = input.basis === 'cod' ? cents(input.cod ?? 0) : cents(0);
  let codFee = input.basis === 'cod' ? cents(cod.times(D(input.codFeePercent)).div(100)) : cents(0);
  let fulfillment = cents(input.omsFee);
  let shipping: Prisma.Decimal | null = input.shippingFee == null ? null : cents(input.shippingFee);
  if (input.preCutover) {
    // Fees for these orders were billed in the legacy cycle invoices: COD only.
    codFee = cents(0);
    fulfillment = cents(0);
    shipping = cents(0);
    notes.push(NOTE_PRE_CUTOVER);
  } else if (shipping == null) {
    flags.push(FLAG_MISSING_SHIPPING_FEE);
  }
  const net = cod.minus(codFee).minus(fulfillment).minus(shipping ?? 0);
  return {
    cod: fmt(cod),
    codFee: fmt(codFee),
    fulfillmentFee: fmt(fulfillment),
    shippingFee: shipping == null ? null : fmt(shipping),
    net: fmt(net),
    flags,
    notes,
  };
}

/** Net of a line from its parts (OMS, inbound, outbound and correction lines). */
export function netOf(parts: { cod?: Prisma.Decimal.Value | null; codFee?: Prisma.Decimal.Value | null; fulfillmentFee?: Prisma.Decimal.Value | null; shippingFee?: Prisma.Decimal.Value | null }): string {
  return fmt(D(parts.cod).minus(D(parts.codFee)).minus(D(parts.fulfillmentFee)).minus(D(parts.shippingFee)));
}

export type SummaryLine = {
  kind: string;
  cod?: string | null;
  codFee?: string | null;
  fulfillmentFee?: string | null;
  shippingFee?: string | null;
  amount?: string | null;
  net?: string | null;
};

export type SettlementSummary = {
  totalCod: string;
  totalCodFees: string;
  omsFees: string;
  inboundFees: string;
  outboundFees: string;
  shippingFees: string;
  subscriptionFees: string;
  customAmounts: string;
  carriedForward: string;
  totalFees: string;
  net: string;
  lineCount: number;
};

export function summarize(lines: SummaryLine[]): SettlementSummary {
  let totalCod = D(0);
  let codFees = D(0);
  let oms = D(0);
  let inbound = D(0);
  let outbound = D(0);
  let shipping = D(0);
  let subscription = D(0);
  let custom = D(0);
  let carried = D(0);
  let net = D(0);
  for (const l of lines) {
    totalCod = totalCod.plus(D(l.cod));
    codFees = codFees.plus(D(l.codFee));
    shipping = shipping.plus(D(l.shippingFee));
    if (l.kind === 'inbound') inbound = inbound.plus(D(l.fulfillmentFee));
    else if (l.kind === 'outbound') outbound = outbound.plus(D(l.fulfillmentFee));
    else oms = oms.plus(D(l.fulfillmentFee));
    if (l.kind === 'subscription') subscription = subscription.minus(D(l.amount));
    if (l.kind === 'custom') custom = custom.plus(D(l.amount));
    if (l.kind === 'carry_forward') carried = carried.plus(D(l.amount));
    net = net.plus(D(l.net));
  }
  return {
    totalCod: fmt(totalCod),
    totalCodFees: fmt(codFees),
    omsFees: fmt(oms),
    inboundFees: fmt(inbound),
    outboundFees: fmt(outbound),
    shippingFees: fmt(shipping),
    subscriptionFees: fmt(subscription),
    customAmounts: fmt(custom),
    carriedForward: fmt(carried),
    totalFees: fmt(codFees.plus(oms).plus(inbound).plus(outbound).plus(shipping).plus(subscription)),
    net: fmt(net),
    lineCount: lines.length,
  };
}

/** An ended cycle's subscription fee as a line; nothing for a $0 subscription. Reserved volume never charges. */
export function subscriptionLineFor(input: { fixedSubscriptionFee: Prisma.Decimal.Value; reservedVolume?: Prisma.Decimal.Value }) {
  const fee = cents(input.fixedSubscriptionFee);
  if (fee.lte(0)) return null;
  return { kind: 'subscription' as const, amount: fmt(fee.negated()), net: fmt(fee.negated()) };
}

type Parts = { cod: Prisma.Decimal.Value; codFee: Prisma.Decimal.Value; fulfillmentFee: Prisma.Decimal.Value; shippingFee: Prisma.Decimal.Value | null; net: Prisma.Decimal.Value };

/** The difference between what was settled and what is true now; null when nothing changed. */
export function correctionFor(prev: Parts, now: Parts) {
  const cod = D(now.cod).minus(D(prev.cod));
  const codFee = D(now.codFee).minus(D(prev.codFee));
  const fulfillmentFee = D(now.fulfillmentFee).minus(D(prev.fulfillmentFee));
  const shippingFee = D(now.shippingFee).minus(D(prev.shippingFee));
  if (cod.isZero() && codFee.isZero() && fulfillmentFee.isZero() && shippingFee.isZero()) return null;
  return {
    cod: fmt(cod),
    codFee: fmt(codFee),
    fulfillmentFee: fmt(fulfillmentFee),
    shippingFee: fmt(shippingFee),
    net: fmt(cod.minus(codFee).minus(fulfillmentFee).minus(shippingFee)),
  };
}

export type NegativeHandling = 'collected' | 'carry_forward';

/** A negative net must be either collected from the client or carried into the next settlement. */
export function resolveNegativeHandling(net: Prisma.Decimal.Value, choice: string | null | undefined): NegativeHandling | 'none' {
  const negative = D(net).lt(0);
  if (!negative) {
    if (choice) throw new Error('Negative-net handling only applies when the net is negative.');
    return 'none';
  }
  if (choice === 'collected' || choice === 'carry_forward') return choice;
  throw new Error('The net is negative: choose whether it is collected from the client or carried forward to the next settlement.');
}

/** Admin-only: Imdad's shipping fee against the carrier's cost. A missing cost is unknown, never profit. */
export function shippingMarginStatus(input: { imdadFeeUsd: Prisma.Decimal.Value | null; carrierCostUsd: Prisma.Decimal.Value | null }) {
  if (input.carrierCostUsd == null || input.imdadFeeUsd == null) return { status: 'missing' as const, margin: null };
  const margin = D(input.imdadFeeUsd).minus(D(input.carrierCostUsd));
  return { status: margin.lt(0) ? ('loss' as const) : ('ok' as const), margin: fmt(margin) };
}

const BLOCKING_FLAGS = [FLAG_MISSING_SHIPPING_FEE, FLAG_CHANGED_SINCE_DRAFT];

/** Flags that must be resolved before a draft can be issued. */
export function issueBlockers(lines: Array<{ flags?: string[] | null }>): string[] {
  const found = new Set<string>();
  for (const l of lines) for (const f of l.flags ?? []) if (BLOCKING_FLAGS.includes(f)) found.add(f);
  return BLOCKING_FLAGS.filter((f) => found.has(f));
}
