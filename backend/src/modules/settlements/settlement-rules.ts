/**
 * Milestone 10 part A: the pure settlement rules (no database).
 *
 * FIN-0097 (D-071): one calculation, in the client's view.
 *   line net       = COD - (fulfillment + shipping + COD fee + subscription) + adjustment
 *   settlement net = sum of the nets of its lines that are not removed
 * Every amount is rounded half-up to 2 decimals per line; totals are sums of rounded lines (FIN-0005).
 * Positive net = Emdad owes the client. The admin sees the reverse (-net), the client sees net.
 */
import { Prisma, SettlementLineType, SettlementStatus } from '@prisma/client';

import { MoneyInput, roundMoney, sumMoney } from '../../common/money/money';

export type LineAmountsInput = {
  codAmount?: MoneyInput | null;
  fulfillmentFee?: MoneyInput | null;
  shippingFee?: MoneyInput | null;
  codFee?: MoneyInput | null;
  subscriptionFee?: MoneyInput | null;
  /** Custom and correction lines: + = Emdad owes the client, - = the client owes Emdad. */
  adjustment?: MoneyInput | null;
};

export type LineAmounts = {
  codAmount: Prisma.Decimal;
  fulfillmentFee: Prisma.Decimal;
  shippingFee: Prisma.Decimal;
  codFee: Prisma.Decimal;
  subscriptionFee: Prisma.Decimal;
  adjustment: Prisma.Decimal;
  charges: Prisma.Decimal;
  net: Prisma.Decimal;
};

export function lineAmounts(input: LineAmountsInput): LineAmounts {
  const codAmount = roundMoney(input.codAmount);
  const fulfillmentFee = roundMoney(input.fulfillmentFee);
  const shippingFee = roundMoney(input.shippingFee);
  const codFee = roundMoney(input.codFee);
  const subscriptionFee = roundMoney(input.subscriptionFee);
  const adjustment = roundMoney(input.adjustment);
  const charges = sumMoney([fulfillmentFee, shippingFee, codFee, subscriptionFee]);
  const net = codAmount.minus(charges).plus(adjustment);
  return { codAmount, fulfillmentFee, shippingFee, codFee, subscriptionFee, adjustment, charges, net };
}

export type SettlementTotals = {
  codTotal: Prisma.Decimal;
  chargesTotal: Prisma.Decimal;
  adjustmentsTotal: Prisma.Decimal;
  net: Prisma.Decimal;
};

/** Totals of the lines that are not removed. */
export function settlementTotals(lines: (LineAmountsInput & { removedAt?: Date | null })[]): SettlementTotals {
  const active = lines.filter((l) => !l.removedAt).map(lineAmounts);
  return {
    codTotal: sumMoney(active.map((l) => l.codAmount)),
    chargesTotal: sumMoney(active.map((l) => l.charges)),
    adjustmentsTotal: sumMoney(active.map((l) => l.adjustment)),
    net: sumMoney(active.map((l) => l.net)),
  };
}

/** R-080: the client sees net (+ = Emdad owes the client); the admin sees -net (+ = the client owes Emdad). */
export function presentNet(net: MoneyInput, audience: 'client' | 'admin'): Prisma.Decimal {
  const v = roundMoney(net);
  return audience === 'client' ? v : v.negated().plus(0);
}

/** Who owes whom, in words, for both audiences. */
export function whoOwes(net: MoneyInput): 'emdad_owes_client' | 'client_owes_emdad' | 'even' {
  const v = roundMoney(net);
  if (v.isZero()) return 'even';
  return v.isPositive() ? 'emdad_owes_client' : 'client_owes_emdad';
}

/** FIN-0098: the only moves. */
const MOVES: Record<SettlementStatus, SettlementStatus[]> = {
  draft: ['issued', 'cancelled'],
  issued: ['settled', 'cancelled'],
  settled: [],
  cancelled: [],
};

export function canMove(from: SettlementStatus, to: SettlementStatus): boolean {
  return MOVES[from].includes(to);
}

/** Lines may change only on a Draft or an Issued settlement (FIN-0098, FIN-0102). */
export function isEditable(status: SettlementStatus): boolean {
  return status === 'draft' || status === 'issued';
}

/** The client sees a settlement only once Issued (R-070, I-04). Cancelled after issue stays visible. */
export function isClientVisible(s: { status: SettlementStatus; issuedAt?: Date | null }): boolean {
  return s.status === 'issued' || s.status === 'settled' || (s.status === 'cancelled' && !!s.issuedAt);
}

export const REASON_MIN = 3;

export function validReason(reason: string | null | undefined): string | null {
  const r = (reason ?? '').trim();
  return r.length >= REASON_MIN ? r : null;
}

/** Edits to an Issued settlement need a reason, because the client sees them (FIN-0102). */
export function reasonRequired(status: SettlementStatus): boolean {
  return status === 'issued';
}

export const SOURCED_LINE_TYPES: SettlementLineType[] = [
  'oms_order',
  'inbound_order',
  'outbound_order',
  'subscription_cycle',
];

export function settlementNumber(year: number, seq: number | bigint): string {
  return `STL-${year}-${String(seq).padStart(5, '0')}`;
}
