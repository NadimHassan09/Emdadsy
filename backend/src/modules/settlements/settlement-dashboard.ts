/**
 * Milestone 11: the finance dashboard figures (FIN-0121, D-102) and the client notification on Issued
 * and Settled (Q-36, D-104).
 */
import { Prisma, Settlement } from '@prisma/client';

import { totalText } from '../../common/money/currency-totals';
import type { OrderCurrency } from '../../common/money/order-currency';
import { presentNet } from './settlement-rules';
import { settlementPartViews, settlementParts } from './settlement-parts';

type Dec = Prisma.Decimal | null;

export type CodBucketRow = { bucket: string; currency: string; n: bigint; amount: Dec };
/** One row per status and currency, and one per status with currency null: only its counts are read (each settlement once). */
export type OpenRow = { status: string; currency: string | null; n: bigint; n_client: bigint; n_emdad: bigint; owes_client: Dec; owes_emdad: Dec; subscription: Dec; adjustments: Dec };

/** D-179: lira first, then dollars, then the rows saved with the old code SYP. */
const ORDER = ['SYP_NEW', 'USD'];
const rank = (currency: string) => (ORDER.includes(currency) ? ORDER.indexOf(currency) : ORDER.length);

type Amount = { currency: string; amount: Prisma.Decimal; count: number };

/** One amount per currency, never a sum of two. Nothing at all is 0 dollars. */
function byCurrency(rows: Amount[]): Array<{ currency: string; amount: string; count: number }> {
  const sums = new Map<string, Amount>();
  for (const r of rows) {
    const sum = sums.get(r.currency);
    sums.set(r.currency, { ...r, amount: r.amount.plus(sum?.amount ?? 0), count: r.count + (sum?.count ?? 0) });
  }
  if (!sums.size) sums.set('USD', { currency: 'USD', amount: new Prisma.Decimal(0), count: 0 });
  return [...sums.values()]
    .sort((a, b) => rank(a.currency) - rank(b.currency))
    .map((r) => ({ ...r, amount: totalText(r.amount, r.currency) }));
}

/**
 * Each figure is one bucket, so nothing is counted twice:
 *  - availableUnsettledCod: Available COD on no open settlement;
 *  - codOnOpenSettlements: Available COD already on a Draft or Issued line (counted with it);
 *  - pendingCod: never added to Available (R-110).
 * "Emdad owes clients" / "clients owe Emdad" are the Issued settlements by the sign of their net.
 * No carried-forward amounts exist (Q-19, FIN-0103).
 * D-179: every figure has one amount per currency; `count` counts a settlement with both currencies once.
 */
export function buildDashboard(
  cod: CodBucketRow[],
  open: OpenRow[],
  rows: Array<Settlement & { company: { id: string; name: string } }>,
  /** D-188: Emdad's charges on the lira orders of a settlement in dollars; not given to a person who may not read them. */
  chargesUsd?: (settlementId: string) => string | undefined,
) {
  const once = (status: string) => open.find((r) => r.status === status && r.currency === null);
  const codFigure = (bucket: string) => {
    const amounts = byCurrency(cod.filter((r) => r.bucket === bucket).map((r) => ({ currency: r.currency, amount: r.amount ?? new Prisma.Decimal(0), count: Number(r.n) })));
    return { count: amounts.reduce((n, a) => n + a.count, 0), byCurrency: amounts };
  };
  const owed = (count: 'n_client' | 'n_emdad', amount: 'owes_client' | 'owes_emdad') => ({
    count: Number(once('issued')?.[count] ?? 0),
    byCurrency: byCurrency(
      open.flatMap((r) => (r.status === 'issued' && r.currency && r[count] ? [{ currency: r.currency, amount: r[amount] ?? new Prisma.Decimal(0), count: Number(r[count]) }] : [])),
    ),
  });
  const onOpen = (amount: 'subscription' | 'adjustments') => ({
    byCurrency: byCurrency(open.flatMap((r) => (r.currency && r[amount] && !r[amount].isZero() ? [{ currency: r.currency, amount: r[amount], count: 0 }] : []))).map(
      ({ currency, amount: text }) => ({ currency, amount: text }),
    ),
  });
  return {
    emdadOwesClients: owed('n_client', 'owes_client'),
    clientsOweEmdad: owed('n_emdad', 'owes_emdad'),
    availableUnsettledCod: codFigure('available'),
    codOnOpenSettlements: codFigure('on_open'),
    pendingCod: codFigure('pending'),
    /** Subscription charges on Draft and Issued settlements, not settled yet. */
    unsettledSubscriptions: onOpen('subscription'),
    /** Custom and correction lines on Draft and Issued settlements (client view sign). */
    openAdjustments: onOpen('adjustments'),
    carriedForward: null,
    drafts: Number(once('draft')?.n ?? 0),
    issued: Number(once('issued')?.n ?? 0),
    open: rows.map((s) => ({
      id: s.id,
      number: s.number,
      status: s.status,
      company: s.company,
      parts: settlementPartViews(settlementParts(s, currenciesWithMoney(s))).map((p) => ({
        currency: p.currency,
        codTotal: p.codTotal,
        chargesTotal: p.chargesTotal,
        ...(chargesUsd && p.currency === 'SYP_NEW' ? { chargesUsd: chargesUsd(s.id) } : {}),
        adjustmentsTotal: p.adjustmentsTotal,
        adminAmount: p.adminAmount,
        paid: !!p.payment,
      })),
    })),
  };
}

type Money = Prisma.Decimal | null;
type Totals = { codTotal: Money; chargesTotal: Money; adjustmentsTotal: Money; net: Money; codTotalSyp: Money; chargesTotalSyp: Money; adjustmentsTotalSyp: Money; netSyp: Money };

/** Which currencies the saved totals have, without reading the lines. Nothing at all reads as dollars. */
function currenciesWithMoney(s: Totals) {
  const any = (...amounts: Money[]) => (amounts.some((a) => a && !a.isZero()) ? 1 : 0);
  const SYP_NEW = any(s.codTotalSyp, s.chargesTotalSyp, s.adjustmentsTotalSyp);
  return { SYP_NEW, USD: any(s.codTotal, s.chargesTotal, s.adjustmentsTotal) || 1 - SYP_NEW };
}

/** FIN-0123, D-179: the totals of the list in the admin sign. The single amounts are for dollars alone, as on one settlement (D-171). */
export function listTotals(count: number, sum: Totals, chargesUsd?: string) {
  const has = currenciesWithMoney(sum);
  const of = (currency: 'SYP_NEW' | 'USD', cod: Money, charges: Money, adjustments: Money, net: Money) => {
    const text = (d: Money) => totalText(new Prisma.Decimal(d ?? 0), currency);
    return { currency, codTotal: text(cod), chargesTotal: text(charges), adjustmentsTotal: text(adjustments), net: text(presentNet(new Prisma.Decimal(net ?? 0), 'admin')) };
  };
  const { currency: _, ...dollars } = of('USD', sum.codTotal, sum.chargesTotal, sum.adjustmentsTotal, sum.net);
  return {
    count,
    ...(has.SYP_NEW ? { codTotal: null, chargesTotal: null, adjustmentsTotal: null, net: null } : dollars),
    parts: [
      ...(has.SYP_NEW ? [{ ...of('SYP_NEW', sum.codTotalSyp, sum.chargesTotalSyp, sum.adjustmentsTotalSyp, sum.netSyp), ...(chargesUsd === undefined ? {} : { chargesUsd }) }] : []),
      ...(has.USD ? [{ currency: 'USD' as const, ...dollars }] : []),
    ],
  };
}

export const SETTLEMENT_NOTIFICATION_TYPES = { issued: 'settlement_issued', settled: 'settlement_settled' } as const;

export type PartNet = { currency: OrderCurrency; net: Prisma.Decimal };

const messageAmount = (currency: OrderCurrency, v: Prisma.Decimal) =>
  currency === 'SYP_NEW' ? `${v.abs().toNumber().toLocaleString('en-US', { maximumFractionDigits: 0 })} SYP` : `$${v.abs().toFixed(2)}`;

/** "Emdad owes you 2,480 SYP and $85.00", or a sentence for each direction. Two currencies are never one amount. */
function resultText(nets: PartNet[], emdad: string, client: string, none: string): string {
  const owed = nets.map((n) => ({ currency: n.currency, v: presentNet(n.net, 'client') })).filter((n) => !n.v.isZero());
  if (!owed.length) return none;
  const say = (positive: boolean) => {
    const amounts = owed.filter((n) => n.v.isPositive() === positive).map((n) => messageAmount(n.currency, n.v));
    return amounts.length ? `${positive ? emdad : client} ${amounts.join(' and ')}` : null;
  };
  const first = owed[0].v.isPositive();
  const second = say(!first);
  return `${say(first)}${second ? `. ${second[0].toUpperCase()}${second.slice(1)}` : ''}`;
}

/**
 * What the client is told, in English; the portal says it in Arabic (notification-text-client.ts), so a change of the
 * words belongs in both. `half`: one currency was paid of a settlement that has two, so only that one is named.
 */
export function settlementMessage(
  s: { number: string },
  kind: 'issued' | 'settled',
  nets: PartNet[],
  paymentReference?: string,
  half = false,
): { title: string; body: string } {
  const reference = `payment reference ${paymentReference ?? '—'}`;
  if (half) {
    const lira = nets[0].currency === 'SYP_NEW';
    return {
      title: `Settlement ${s.number}: ${lira ? 'SYP' : 'dollars'} paid`,
      body: `The ${lira ? 'SYP' : 'dollar'} part of settlement ${s.number} is paid (${reference}): ${resultText(nets, 'Emdad paid you', 'you paid Emdad', 'nothing was owed')}.`,
    };
  }
  const result = resultText(nets, 'Emdad owes you', 'you owe Emdad', 'nothing is owed');
  return kind === 'issued'
    ? { title: `Settlement ${s.number} issued`, body: `Settlement ${s.number} is ready to review: ${result}.` }
    : { title: `Settlement ${s.number} settled`, body: `Settlement ${s.number} is settled (${reference}): ${result}.` };
}

/** Q-36: one in-app notification to the client company, written with the status change. */
export async function notifyClient(
  tx: Prisma.TransactionClient,
  s: { id: string; companyId: string; number: string },
  kind: 'issued' | 'settled',
  /** One amount is dollars alone. */
  net: Prisma.Decimal | PartNet[],
  paymentReference?: string,
  half = false,
) {
  await tx.notification.create({
    data: {
      companyId: s.companyId,
      type: SETTLEMENT_NOTIFICATION_TYPES[kind],
      ...settlementMessage(s, kind, Array.isArray(net) ? net : [{ currency: 'USD', net }], paymentReference, half),
      referenceType: 'settlement',
      referenceId: s.id,
    },
  });
}
