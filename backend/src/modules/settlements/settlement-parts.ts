/**
 * D-171: one settlement can hold orders in lira and orders in dollars. Each currency is a part with its own
 * lines, totals and payment, and nothing ever adds the two.
 */
import type { Prisma, Settlement, SettlementLine } from '@prisma/client';

import { totalText } from '../../common/money/currency-totals';
import { storedCurrency, type OrderCurrency } from '../../common/money/order-currency';
import { presentNet, settlementTotals, whoOwes } from './settlement-rules';

export type SettlementPart = {
  currency: OrderCurrency;
  lines: number;
  codTotal: Prisma.Decimal;
  chargesTotal: Prisma.Decimal;
  adjustmentsTotal: Prisma.Decimal;
  net: Prisma.Decimal;
  payment: { reference: string; paidAt: Date } | null;
};

type DollarTotals = 'codTotal' | 'chargesTotal' | 'adjustmentsTotal' | 'net';
type LiraTotals = 'codTotalSyp' | 'chargesTotalSyp' | 'adjustmentsTotalSyp' | 'netSyp';
type Payments = 'status' | 'paymentReference' | 'settledAt' | 'sypPaymentReference' | 'sypPaidAt' | 'usdPaymentReference' | 'usdPaidAt';

export type LineCount = Record<OrderCurrency, number>;

/** The currency of a line. The database allows only the two. */
export function lineCurrency(line: { currency: string }): OrderCurrency {
  const currency = storedCurrency(line.currency);
  if (!currency) throw new Error(`Unknown currency on a settlement line: ${line.currency}`);
  return currency;
}

export function countLines(lines: Pick<SettlementLine, 'currency' | 'removedAt'>[]): LineCount {
  const count: LineCount = { USD: 0, SYP_NEW: 0 };
  for (const l of lines) if (!l.removedAt) count[lineCurrency(l)] += 1;
  return count;
}

/** What to save: the dollar lines in the old total columns, the lira lines in the Syp columns. */
export function settlementTotalsByCurrency(lines: SettlementLine[]): Pick<Settlement, DollarTotals | LiraTotals> {
  const of = (currency: OrderCurrency) => settlementTotals(lines.filter((l) => lineCurrency(l) === currency));
  const lira = of('SYP_NEW');
  return {
    ...of('USD'),
    codTotalSyp: lira.codTotal,
    chargesTotalSyp: lira.chargesTotal,
    adjustmentsTotalSyp: lira.adjustmentsTotal,
    netSyp: lira.net,
  };
}

const payment = (reference: string | null, paidAt: Date | null) => (reference && paidAt ? { reference, paidAt } : null);

/** Lira first, then dollars. A part exists when it has at least one line that is not removed. */
export function settlementParts(s: Pick<Settlement, DollarTotals | LiraTotals | Payments>, lineCount: LineCount): SettlementPart[] {
  const parts: SettlementPart[] = [
    {
      currency: 'SYP_NEW',
      lines: lineCount.SYP_NEW,
      codTotal: s.codTotalSyp,
      chargesTotal: s.chargesTotalSyp,
      adjustmentsTotal: s.adjustmentsTotalSyp,
      net: s.netSyp,
      payment: payment(s.sypPaymentReference, s.sypPaidAt),
    },
    {
      currency: 'USD',
      lines: lineCount.USD,
      codTotal: s.codTotal,
      chargesTotal: s.chargesTotal,
      adjustmentsTotal: s.adjustmentsTotal,
      net: s.net,
      // Paid before D-171: the settlement had one payment, and it was in dollars.
      payment: payment(s.usdPaymentReference, s.usdPaidAt) ?? (s.status === 'settled' ? payment(s.paymentReference, s.settledAt) : null),
    },
  ];
  return parts.filter((p) => p.lines > 0);
}

/** A part as staff read it: whole lira, dollars with 2 decimals, and the admin sign (+ = the client owes Emdad). */
export function settlementPartViews(parts: SettlementPart[]) {
  return parts.map((p) => {
    const text = (amount: Prisma.Decimal) => totalText(amount, p.currency);
    return {
      currency: p.currency,
      lines: p.lines,
      codTotal: text(p.codTotal),
      chargesTotal: text(p.chargesTotal),
      adjustmentsTotal: text(p.adjustmentsTotal),
      net: text(p.net),
      adminAmount: text(presentNet(p.net, 'admin')),
      whoOwes: whoOwes(p.net),
      payment: p.payment,
    };
  });
}
