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

const MONEY = ['codAmount', 'fulfillmentFee', 'shippingFee', 'codFee', 'subscriptionFee', 'adjustment', 'net'] as const;
export type MoneyLine = Pick<SettlementLine, (typeof MONEY)[number]> & { currency?: string; removedAt: Date | null };

const own = (l: Pick<MoneyLine, 'currency'>) => lineCurrency({ currency: l.currency ?? 'USD' });
const hasMoney = (l: MoneyLine) => MONEY.some((f) => !l[f].isZero());

/** Only what `partOfLine` needs of a line, to ask the database for. */
export const MONEY_OF_LINE = {
  currency: true, removedAt: true, codAmount: true, fulfillmentFee: true, shippingFee: true, codFee: true, subscriptionFee: true, adjustment: true, net: true,
} satisfies Prisma.SettlementLineSelect;

/** `hasMoney` for a database question. */
const WITH_MONEY = { OR: MONEY.map((f) => ({ [f]: { not: 0 } })) } satisfies Prisma.SettlementLineWhereInput;

/**
 * D-188: which part each line of a settlement is read in. A dollar line without any money (a stock delivery that was free
 * before the switch) is not worth a dollar part: with lira on the settlement, and no dollar line that has money, it
 * stands with the lira as 0. In the database it stays a dollar line. Never by the total: +5 and -5 are money.
 */
export function partOfLine(lines: MoneyLine[]): (line: MoneyLine) => OrderCurrency {
  const active = lines.filter((l) => !l.removedAt);
  const dollars = active.some((l) => own(l) === 'USD' && hasMoney(l));
  if (dollars || !active.some((l) => own(l) === 'SYP_NEW')) return own;
  return (l) => (hasMoney(l) ? own(l) : 'SYP_NEW');
}

export function countLines(lines: MoneyLine[]): LineCount {
  const part = partOfLine(lines);
  const count: LineCount = { USD: 0, SYP_NEW: 0 };
  for (const l of lines) if (!l.removedAt) count[part(l)] += 1;
  return count;
}

/** `countLines` for lines that the database counted. */
export function withoutFreeDollars(count: LineCount, dollarsHaveMoney: boolean): LineCount {
  return dollarsHaveMoney || !count.SYP_NEW ? count : { SYP_NEW: count.SYP_NEW + count.USD, USD: 0 };
}

/** D-179: which settlements have a part in this currency. An empty draft reads as dollars. */
export function withCurrency(currency: 'SYP' | 'USD'): Prisma.SettlementWhereInput {
  const lira = { removedAt: null, currency: 'SYP_NEW' };
  if (currency === 'SYP') return { lines: { some: lira } };
  return { OR: [{ lines: { some: { removedAt: null, currency: 'USD', ...WITH_MONEY } } }, { lines: { none: lira } }] };
}

export type PaidDates = Pick<Settlement, 'status' | 'sypPaidAt' | 'usdPaidAt'>;

/** D-175: a line can never change again once its currency was paid, also while the other currency is still open. */
export function isLinePaid(line: { currency: string }, s: PaidDates): boolean {
  return s.status === 'settled' || !!(lineCurrency(line) === 'SYP_NEW' ? s.sypPaidAt : s.usdPaidAt);
}

/** `isLinePaid` for a database question. */
export const PAID_LINE = {
  OR: [
    { settlement: { status: 'settled' } },
    { currency: 'SYP_NEW', settlement: { sypPaidAt: { not: null } } },
    { currency: 'USD', settlement: { usdPaidAt: { not: null } } },
  ],
} satisfies Prisma.SettlementLineWhereInput;

/** The currency as people read it. */
export const currencyLabel = (currency: OrderCurrency) => (currency === 'SYP_NEW' ? 'SYP' : 'USD');

/** The one payment reference of a settlement that is closed: `R-1`, or `SYP: R-1 / USD: R-2`. */
export function joinedReference(parts: Array<Pick<SettlementPart, 'currency' | 'payment'>>): string {
  const paid = parts.flatMap((p) => (p.payment ? [{ currency: p.currency, reference: p.payment.reference }] : []));
  return paid.length === 1 ? paid[0].reference : paid.map((p) => `${currencyLabel(p.currency)}: ${p.reference}`).join(' / ');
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

export const payment = (reference: string | null, paidAt: Date | null) => (reference && paidAt ? { reference, paidAt } : null);

/** Lira first, then dollars. A part exists when `lineCount` (D-188: `countLines`) has a line for it. */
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
