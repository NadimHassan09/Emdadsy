/**
 * Carrier performance on the admin dashboard. Pure calculations only.
 *
 * An order belongs to a carrier exactly as the OMS list "Carrier" filter decides it
 * (shipping-carrier-filter.ts), so a figure matches the list it opens.
 */
import { Prisma } from '@prisma/client';

import { CarrierCostRow, effectiveCarrierCost } from '../../common/finance/carrier-cost';
import { omsNavStatusBucket } from '../oms/oms-operational-stage';
import { MANUAL_SHIPPING_CODE, SILA_SY_CODE } from '../shipping/shipping.constants';
import { isActiveCarrierShipment } from '../shipping/shipping-lifecycle.util';
import { percent } from './business-dashboard';

/** Insights compare only carriers with at least this many finished (delivered + returned) orders. */
export const MIN_FINISHED_FOR_INSIGHTS = 5;

const IN_PROGRESS = new Set(['processing', 'ready_to_ship', 'shipped', 'return_pending_receipt']);
const NOT_EXTERNAL = new Set([MANUAL_SHIPPING_CODE, 'MOCK_CARRIER']);

export type CarrierShipmentRow = CarrierCostRow & {
  providerCode: string;
  status: string;
  supersededAt: Date | null;
};

export type CarrierOrderRow = {
  status: string;
  shippingFee: Prisma.Decimal | string | number | null;
  providerCode: string | null;
  serviceId: string | null;
  outboundProviderCode: string | null;
  outboundServiceId: string | null;
  shipments: CarrierShipmentRow[];
};

const upper = (v: string | null | undefined) => (v ?? '').toUpperCase();

/** The OMS carrier filter values this order matches (`provider:CODE`, plus `sila:<courierId>`). */
export function carrierKeys(order: CarrierOrderRow): string[] {
  const live = order.shipments.filter((s) => isActiveCarrierShipment(s));
  const codes = live.length
    ? [...new Set(live.map((s) => upper(s.providerCode)))]
    : [upper(order.providerCode || order.outboundProviderCode)];
  const keys: string[] = [];
  for (const code of codes) {
    if (!code || NOT_EXTERNAL.has(code)) continue;
    keys.push(`provider:${code}`);
    if (code !== SILA_SY_CODE) continue;
    const [provider, courier] = (order.serviceId || order.outboundServiceId || '').split(':');
    if (upper(provider) === SILA_SY_CODE && courier) keys.push(`sila:${courier.toLowerCase()}`);
  }
  return keys;
}

export type CurrencyAverage = { currency: string; average: string; count: number };

export type CarrierPerformanceRow = {
  key: string;
  name: string;
  delivered: number;
  returned: number;
  inProgress: number;
  successRate: number | null;
  returnRate: number | null;
  /** Money, only for finance readers. USD first; a cost without a stored rate keeps its own currency. */
  carrierCost?: { averages: CurrencyAverage[]; withoutCost: number };
  shippingFee?: { average: string | null; count: number };
};

export type CarrierInsight = { kind: 'best_success' | 'worst_success' | 'most_expensive' | 'best_value'; key: string };

type Sum = { total: Prisma.Decimal; count: number };
const add = (s: Sum, v: Prisma.Decimal.Value) => {
  s.total = s.total.plus(v);
  s.count += 1;
};
const zero = (): Sum => ({ total: new Prisma.Decimal(0), count: 0 });
const average = (s: Sum) => s.total.div(s.count).toFixed(2);

export function carrierPerformance<T extends CarrierOrderRow>(
  orders: T[],
  nameOf: (key: string) => string,
  money: boolean,
  /** Orders whose fee and cost this person may read (D-184); the others still count as orders. */
  moneyOf: (order: T) => boolean = () => true,
): { rows: CarrierPerformanceRow[]; insights: CarrierInsight[]; minFinished: number } {
  type Acc = {
    delivered: number;
    returned: number;
    inProgress: number;
    costs: Map<string, Sum>;
    withoutCost: number;
    fee: Sum;
  };
  const carriers = new Map<string, Acc>();

  for (const order of orders) {
    const bucket = omsNavStatusBucket(order.status);
    const delivered = bucket === 'delivered';
    const returned = bucket === 'returned';
    if (!delivered && !returned && !IN_PROGRESS.has(bucket)) continue;
    for (const key of carrierKeys(order)) {
      const acc =
        carriers.get(key) ??
        { delivered: 0, returned: 0, inProgress: 0, costs: new Map<string, Sum>(), withoutCost: 0, fee: zero() };
      carriers.set(key, acc);
      if (delivered) acc.delivered += 1;
      else if (returned) acc.returned += 1;
      else acc.inProgress += 1;
      if (!money || !moneyOf(order)) continue;
      // A fee of 0 is the "not computed yet" default, so it would pull the average down.
      const fee = new Prisma.Decimal(order.shippingFee ?? 0);
      if (fee.gt(0)) add(acc.fee, fee);
      const code = key.startsWith('provider:') ? key.slice('provider:'.length) : SILA_SY_CODE;
      for (const shipment of order.shipments) {
        if (!isActiveCarrierShipment(shipment) || upper(shipment.providerCode) !== code) continue;
        const cost = effectiveCarrierCost(shipment);
        const currency = cost.usd != null ? 'USD' : cost.originalCurrency;
        const amount = cost.usd ?? cost.originalAmount;
        if (currency == null || amount == null) {
          acc.withoutCost += 1;
          continue;
        }
        const sum = acc.costs.get(currency) ?? zero();
        add(sum, amount);
        acc.costs.set(currency, sum);
      }
    }
  }

  const rows = [...carriers.entries()]
    .map(([key, a]): CarrierPerformanceRow => {
      const finished = a.delivered + a.returned;
      return {
        key,
        name: nameOf(key),
        delivered: a.delivered,
        returned: a.returned,
        inProgress: a.inProgress,
        successRate: percent(a.delivered, finished),
        returnRate: percent(a.returned, finished),
        ...(money
          ? {
              carrierCost: {
                averages: [...a.costs.entries()]
                  .sort(([x], [y]) => (x === 'USD' ? -1 : y === 'USD' ? 1 : x.localeCompare(y)))
                  .map(([currency, s]) => ({ currency, average: average(s), count: s.count })),
                withoutCost: a.withoutCost,
              },
              shippingFee: { average: a.fee.count ? average(a.fee) : null, count: a.fee.count },
            }
          : {}),
      };
    })
    .sort((a, b) => b.delivered + b.returned + b.inProgress - (a.delivered + a.returned + a.inProgress) || a.name.localeCompare(b.name));

  return { rows, insights: carrierInsights(rows), minFinished: MIN_FINISHED_FOR_INSIGHTS };
}

const usdCost = (row: CarrierPerformanceRow): number | null => {
  const usd = row.carrierCost?.averages.find((a) => a.currency === 'USD');
  // A USD average over only part of the costed shipments would not be comparable.
  return usd && row.carrierCost?.averages.length === 1 ? Number(usd.average) : null;
};

/**
 * Best value = lowest average USD cost per successful delivery (average cost / success rate).
 * Sila as a whole is left out when its couriers have their own rows.
 */
export function carrierInsights(rows: CarrierPerformanceRow[]): CarrierInsight[] {
  const hasCouriers = rows.some((r) => r.key.startsWith('sila:'));
  const eligible = rows.filter(
    (r) =>
      r.delivered + r.returned >= MIN_FINISHED_FOR_INSIGHTS &&
      !(hasCouriers && r.key === `provider:${SILA_SY_CODE}`),
  );
  const out: CarrierInsight[] = [];
  const pick = (
    kind: CarrierInsight['kind'],
    list: CarrierPerformanceRow[],
    score: (r: CarrierPerformanceRow) => number,
  ) => {
    // Nothing to compare with one carrier or when they are all equal.
    if (list.length < 2 || new Set(list.map(score)).size < 2) return;
    const best = list.reduce((a, b) => (score(b) > score(a) ? b : a));
    out.push({ kind, key: best.key });
  };
  pick('best_success', eligible, (r) => r.successRate ?? 0);
  pick('worst_success', eligible, (r) => -(r.successRate ?? 0));
  const costed = eligible.filter((r) => usdCost(r) != null);
  pick('most_expensive', costed, (r) => usdCost(r) as number);
  pick('best_value', costed.filter((r) => (r.successRate ?? 0) > 0), (r) => -((usdCost(r) as number) / (r.successRate as number)));
  return out;
}
