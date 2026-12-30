/**
 * Milestone 11 (FIN-0125, FIN-0126, FIN-0127, FIN-0142, D-100): one statement model for both portals.
 *
 * Every view is built from the same active lines, so Overview, COD, Fees, Summary and the per-type
 * tables all reconcile to the same net (R-131, I-06). Amounts are kept as stored (COD and charges
 * positive, adjustments signed in the client's view); only the net is presented in the audience's sign
 * (client: + = Emdad owes the client; admin: + = the client owes Emdad, R-080).
 * The client statement never carries the carrier cost, the margin or the rule snapshot.
 */
import { lineProfitUsd } from '../../common/finance/carrier-cost';
import { Prisma, type Settlement } from '@prisma/client';

import { totalText } from '../../common/money/currency-totals';
import { roundMoney, sumMoney } from '../../common/money/money';
import type { OrderCurrency } from '../../common/money/order-currency';
import { isLateCodLine } from './late-cod';
import type { LineDetails } from './settlement-line-details';
import { feesInDollarsView } from './settlement-lira';
import { isLinePaid, partOfLine, type PaidDates } from './settlement-parts';
import { presentNet, whoOwes } from './settlement-rules';

type D = Prisma.Decimal;

export type Audience = 'admin' | 'client';

export type StatementLineInput = {
  id: string;
  lineType: string;
  sourceType: string | null;
  sourceId: string | null;
  codRecordId?: string | null;
  description: string;
  occurredAt: Date | null;
  codAmount: D;
  fulfillmentFee: D;
  shippingFee: D;
  codFee: D;
  subscriptionFee: D;
  adjustment: D;
  carrierCost: D | null;
  net: D;
  reason: string | null;
  correctsLineId: string | null;
  /** The exact dollar price behind a lira fee; null when the fee was typed in lira. */
  shippingFeeUsd?: D | null;
  fulfillmentFeeUsd?: D | null;
  subscriptionFeeUsd?: D | null;
  shippingFeeEdited?: boolean;
  sourceChangedAt?: Date | null;
  removedAt: Date | null;
  /** D-160: USD or SYP_NEW. */
  currency?: string;
};

/** FIN-0127: what an admin should look at on a line (never shown to the client). */
export type LineFlag = 'zero_fee' | 'missing_carrier_cost' | 'negative_margin' | 'source_changed';

/** The four tables of R-130 plus subscription and other lines; each table has only its own columns. */
export type TableKey = 'oms' | 'inbound' | 'outbound' | 'subscription' | 'other';

export const TABLE_COLUMNS: Record<TableKey, string[]> = {
  // Owner request (2026-12-07): the columns of the client's invoice sheet. Recipient on OMS orders only;
  // inbound and outbound have no recipient and no COD. Inbound keeps no shipping column (R-130: an
  // inbound order carries the fulfillment fee only). The amount columns are unchanged.
  oms: ['recipient', 'products', 'codAmount', 'codFee', 'shippingFee', 'fulfillmentFee', 'orderStatus', 'net'],
  inbound: ['products', 'fulfillmentFee', 'orderStatus', 'net'],
  outbound: ['products', 'shippingFee', 'fulfillmentFee', 'orderStatus', 'net'],
  subscription: ['subscriptionFee', 'net'],
  other: ['adjustment', 'net'],
};

export function tableOf(lineType: string): TableKey {
  if (lineType === 'oms_order') return 'oms';
  if (lineType === 'inbound_order') return 'inbound';
  if (lineType === 'outbound_order') return 'outbound';
  if (lineType === 'subscription_cycle') return 'subscription';
  return 'other';
}

/** D-170: the COD of a later delivery stands with the online orders, not under "other". */
const tableOfLine = (l: StatementLineInput): TableKey => (isLateCodLine(l) ? 'oms' : tableOf(l.lineType));

/**
 * `dollarsAt` here and below (D-183): the settlement's rate when this person may read dollars behind lira, else null.
 * Without it a lira line has no margin and no loss warning, which would tell the same.
 */
export function lineFlags(l: StatementLineInput, dollarsAt: D | null = null): LineFlag[] {
  const flags: LineFlag[] = [];
  // D-170: its other fees and its carrier cost are on the settlement that paid the returned order.
  if (isLateCodLine(l)) return l.sourceChangedAt ? ['source_changed'] : [];
  const t = tableOf(l.lineType);
  // K section 3: a 0 fee is highlighted so the admin changes it by hand.
  if ((t === 'oms' || t === 'inbound' || t === 'outbound') && l.fulfillmentFee.isZero()) flags.push('zero_fee');
  else if ((t === 'oms' || t === 'outbound') && l.shippingFee.isZero()) flags.push('zero_fee');
  else if (t === 'subscription' && l.subscriptionFee.isZero()) flags.push('zero_fee');
  if ((t === 'oms' || t === 'outbound') && l.carrierCost == null) flags.push('missing_carrier_cost');
  if (Number(lineProfitUsd(l, dollarsAt)?.marginUsd) < 0) flags.push('negative_margin');
  if (l.sourceChangedAt) flags.push('source_changed');
  return flags;
}

/** `currency`: of the statement it stands in (D-188: a free dollar line can stand with the lira). */
export function statementLine(l: StatementLineInput, audience: Audience, details?: LineDetails | null, dollarsAt: D | null = null, currency: string = l.currency ?? 'USD') {
  const m = (d: D) => totalText(d, currency);
  const base = {
    id: l.id,
    lineType: l.lineType,
    table: tableOfLine(l),
    sourceType: l.sourceType,
    sourceId: l.sourceId,
    description: l.description,
    occurredAt: l.occurredAt,
    codAmount: m(l.codAmount),
    fulfillmentFee: m(l.fulfillmentFee),
    shippingFee: m(l.shippingFee),
    codFee: m(l.codFee),
    subscriptionFee: m(l.subscriptionFee),
    adjustment: m(l.adjustment),
    /** The line's net in the audience's sign. */
    net: m(presentNet(l.net, audience)),
    reason: l.reason,
    correctsLineId: l.correctsLineId,
    /** Display only (owner 2026-12-07): read from the source order; never part of an amount. */
    recipient: details?.recipient ?? null,
    products: details?.products ?? null,
    orderStatus: details?.orderStatus ?? null,
    city: details?.city ?? null,
    doneAt: details?.doneAt ?? null,
    orderCreatedAt: details?.createdAt ?? null,
    shippedAt: details?.shippedAt ?? null,
  };
  if (audience === 'client') return base;
  return {
    ...base,
    carrierCost: l.carrierCost == null ? null : l.carrierCost.toFixed(2),
    /** In dollars, on a lira line too. */
    margin: lineProfitUsd(l, dollarsAt)?.marginUsd ?? null,
    flags: lineFlags(l, dollarsAt),
  };
}

export type StatementLine = ReturnType<typeof statementLine>;

export function buildStatement(
  lines: StatementLineInput[],
  audience: Audience,
  /** Recipient, products and order status per source id, or per COD of a later delivery (loadLineDetails); display only. */
  details?: Map<string, LineDetails>,
  /** D-171: the one currency of these lines. A settlement with two currencies has two statements. */
  currency: OrderCurrency = 'USD',
  dollarsAt: D | null = null,
) {
  const m = (d: D) => totalText(d, currency);
  const active = lines.filter((l) => !l.removedAt);
  const sum = (pick: (l: StatementLineInput) => D, of = active) => sumMoney(of.map((l) => roundMoney(pick(l))));

  const codCollected = sum((l) => l.codAmount);
  const fees = {
    fulfillment: sum((l) => l.fulfillmentFee),
    shipping: sum((l) => l.shippingFee),
    codFee: sum((l) => l.codFee),
    subscription: sum((l) => l.subscriptionFee),
  };
  const charges = sumMoney([fees.fulfillment, fees.shipping, fees.codFee, fees.subscription]);
  const adjustments = sum((l) => l.adjustment);
  const net = sum((l) => l.net);

  const tables = (Object.keys(TABLE_COLUMNS) as TableKey[]).map((key) => {
    const rows = active.filter((l) => tableOfLine(l) === key);
    return {
      key,
      columns: audience === 'admin' && (key === 'oms' || key === 'outbound') ? [...TABLE_COLUMNS[key], 'carrierCost', 'margin'] : TABLE_COLUMNS[key],
      rows: rows.map((l) => statementLine(l, audience, details?.get(l.sourceId ?? l.codRecordId ?? ''), dollarsAt, currency)),
      net: m(presentNet(sum((l) => l.net, rows), audience)),
    };
  });

  // Each view computes the net its own way; all must agree (I-06).
  const views = {
    summary: codCollected.minus(charges).plus(adjustments),
    overview: sumMoney(tables.map((t) => sum((l) => l.net, active.filter((l) => tableOfLine(l) === t.key)))),
    lines: net,
  };
  const reconciles = views.summary.equals(views.overview) && views.overview.equals(views.lines);

  const codRows = active.filter((l) => !l.codAmount.isZero());
  return {
    audience,
    summary: {
      codCollected: m(codCollected),
      charges: m(charges),
      adjustments: m(adjustments),
      /** In the audience's sign. */
      net: m(presentNet(net, audience)),
      whoOwes: whoOwes(net),
    },
    overview: {
      lineCount: active.length,
      byTable: tables.map((t) => ({ key: t.key, count: t.rows.length, net: t.net })),
      net: m(presentNet(views.overview, audience)),
    },
    cod: {
      rows: codRows.map((l) => ({ id: l.id, description: l.description, sourceType: l.sourceType, sourceId: l.sourceId, codAmount: m(l.codAmount), codFee: m(l.codFee) })),
      total: m(codCollected),
      codFeeTotal: m(fees.codFee),
    },
    fees: {
      fulfillment: m(fees.fulfillment),
      shipping: m(fees.shipping),
      codFee: m(fees.codFee),
      subscription: m(fees.subscription),
      total: m(charges),
    },
    tables,
    reconciles,
  };
}

export type Statement = ReturnType<typeof buildStatement>;

export type PaperSettlement = Pick<Settlement, 'paymentReference'> & { status: string } &
  Partial<Pick<Settlement, 'sypPaymentReference' | 'usdPaymentReference' | 'rateFixedAt'>> &
  Partial<Omit<PaidDates, 'status'>>;

/** D-180: when a cancelled settlement has no lines left, the fixed rate still tells that it was in lira. */
export const emptyCurrency = (s: Pick<PaperSettlement, 'rateFixedAt'>): OrderCurrency => (s.rateFixedAt ? 'SYP_NEW' : 'USD');

/** D-180: the payment of one currency. A settlement in dollars alone may only have the reference of the whole. */
export function partPayment(s: PaperSettlement, currency: OrderCurrency): { paid: boolean; paymentReference: string | null } {
  const paid = isLinePaid({ currency }, { status: s.status as PaidDates['status'], sypPaidAt: s.sypPaidAt ?? null, usdPaidAt: s.usdPaidAt ?? null });
  const own = currency === 'SYP_NEW' ? s.sypPaymentReference : s.usdPaymentReference;
  return { paid, paymentReference: own ?? (currency === 'USD' && s.status === 'settled' ? s.paymentReference : null) };
}

/** D-188: the dollars of each lira line, for a person who may read them. A line typed in lira is counted at the rate. */
export const dollarsOfLine = (l: StatementLineInput, newSypPerUsd: D) =>
  feesInDollarsView(
    [{ ...l, shippingFeeUsd: l.shippingFeeUsd ?? null, fulfillmentFeeUsd: l.fulfillmentFeeUsd ?? null, subscriptionFeeUsd: l.subscriptionFeeUsd ?? null }],
    newSypPerUsd,
  );

/** D-180: one settlement on paper: a statement per currency, lira first, each with its own payment. Nothing adds the two. */
export function statementParts(s: PaperSettlement, lines: StatementLineInput[], audience: Audience, details?: Map<string, LineDetails>, dollarsAt: D | null = null) {
  const of = partOfLine(lines);
  const found = (['SYP_NEW', 'USD'] as const).filter((currency) => lines.some((l) => !l.removedAt && of(l) === currency));
  return (found.length ? found : [emptyCurrency(s)]).map((currency) => ({
    currency,
    ...partPayment(s, currency),
    statement: buildStatement(lines.filter((l) => of(l) === currency), audience, details, currency, dollarsAt),
    ...(audience === 'admin' && dollarsAt && currency === 'SYP_NEW'
      ? { feesUsd: new Map(lines.filter((l) => !l.removedAt && of(l) === currency).map((l) => [l.id, dollarsOfLine(l, dollarsAt)])) }
      : {}),
  }));
}

/**
 * D-183: what shipping earned on a whole settlement, in dollars: the one total that joins both currencies. An order whose
 * carrier cost is not known is not in it; `ordersWithoutCost` says how many. Null when no cost is known.
 */
export function settlementProfit(lines: StatementLineInput[], newSypPerUsd: D) {
  const shipped = lines.filter((l) => !l.removedAt && (l.lineType === 'oms_order' || l.lineType === 'outbound_order'));
  const known = shipped.flatMap((l) => lineProfitUsd(l, newSypPerUsd) ?? []);
  if (!known.length) return null;
  const total = (key: 'feeUsd' | 'costUsd' | 'marginUsd') => sumMoney(known.map((p) => p[key])).toFixed(2);
  return { feeUsd: total('feeUsd'), costUsd: total('costUsd'), profitUsd: total('marginUsd'), ordersWithoutCost: shipped.length - known.length };
}

export type StatementPart = ReturnType<typeof statementParts>[number];
