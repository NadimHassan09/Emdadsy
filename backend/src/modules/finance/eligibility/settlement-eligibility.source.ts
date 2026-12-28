import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { orderCarrierCost } from '../../../common/finance/carrier-cost';
import { totalText } from '../../../common/money/currency-totals';
import { roundMoney, toDecimal } from '../../../common/money/money';
import { codFeeInLira, type OrderCurrency } from '../../../common/money/order-currency';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { subscriptionItems } from '../../billing/plan/plan-store';
import type {
  EligibilityPeriod as SettlementPeriod,
  EligibilitySource,
  EligibleItem as SettlementItem,
  EligibleItemRef,
  EligibleSourceType,
  LeftOutItem,
} from '../../settlements/eligibility-source';
import { withLateCod } from '../../settlements/late-cod';
import { SHIPMENT_COST_SELECT } from '../../shipping/carrier-cost.store';
import { EXCLUSION_REASON_TEXT, feeRuleMissingText, inPeriod, SYP_NOT_READY_TEXT, type EligibleKind } from './eligibility-rules';
import { EligibilityService, type EligibleItem } from './eligibility.service';

type Db = Prisma.TransactionClient | PrismaService;

const SOURCE_TYPE: Record<EligibleKind, Exclude<EligibleSourceType, 'billing_cycle'>> = {
  inbound: 'inbound_order',
  outbound: 'outbound_order',
  oms: 'oms_order',
};

const DESCRIPTION: Record<EligibleKind, string> = { inbound: 'Inbound', outbound: 'Outbound', oms: 'Order' };

/** D-171: no settlement takes a lira order until its fees can be turned into lira (B2). */
const notReady = (i: EligibleItem): boolean => i.flags.includes('syp_not_ready');

/**
 * Milestone 9 eligibility behind the Milestone 10 `EligibilitySource` contract
 * (`backend/src/modules/settlements/eligibility-source.ts`). Part B wires it with
 * `{ provide: SETTLEMENT_ELIGIBILITY_SOURCE, useExisting: Milestone9EligibilitySource }` after
 * importing `FinanceModule`.
 *
 * - `list`: eligible order items (the Milestone 9 rule) plus subscription cycles that started, without
 *   the items already on a settlement line that is not removed; `period` on the eligibility moment
 *   (cycle start for subscriptions).
 * - `resolve`: the current state of one item whether or not it is on a line (refresh and review), or
 *   null when it is no longer eligible.
 * - Amounts are the fixed amounts (D-004): the fee snapshot of Milestone 8, the shipping fee stored on
 *   the order, the COD fee = current Available COD x the COD % fixed in the snapshot (half-up, 2
 *   decimals, D-030 (3)); the carrier cost (internal) is the USD cost of the active carrier shipment.
 * - An item without a fixed fee has no `fulfillmentFee` and `ruleSnapshot.flags` names why; nothing is
 *   guessed. D-170: an order that was paid as a returned order and delivered later is its COD and COD fee
 *   only (`lateCod`), until a line carries that COD. An item without a known moment uses the moment it left the warehouse or its fee was
 *   fixed, and is flagged `date_missing`.
 */
@Injectable()
export class Milestone9EligibilitySource implements EligibilitySource {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eligibility: EligibilityService,
  ) {}

  async list(companyId: string, period?: SettlementPeriod | null, db: Db = this.prisma): Promise<SettlementItem[]> {
    const all = await this.all(companyId, period ?? {}, db);
    if (!all.length) return all;
    const onLines = await db.settlementLine.findMany({
      where: {
        companyId,
        removedAt: null,
        OR: [{ sourceId: { in: all.map((i) => i.sourceId) } }, { codRecordId: { in: all.flatMap((i) => i.codRecordId ?? []) } }],
      },
      select: { sourceType: true, sourceId: true, codRecordId: true },
    });
    const taken = new Set(onLines.map((l) => `${l.sourceType}:${l.sourceId}`));
    const codsOnLines = new Set(onLines.map((l) => l.codRecordId));
    return all.filter((i) => (i.lateCod ? !codsOnLines.has(i.codRecordId!) : !taken.has(`${i.sourceType}:${i.sourceId}`)));
  }

  /** Orders left out, not on a line yet: no plan rule for their type (D-111), lira, or an unknown currency (D-171). */
  async listLeftOut(companyId: string, period?: SettlementPeriod | null, db: Db = this.prisma) {
    const { items, feeRuleMissing, oldCurrency } = await this.eligibility.splitByPrice(companyId, period?.from ?? null, period?.to ?? null, db);
    type Left = Pick<EligibleItem, 'kind' | 'sourceId' | 'orderNumber'>;
    const leftOut = (i: Left, code: LeftOutItem['code'], reason: LeftOutItem['reason']): LeftOutItem => ({
      sourceType: SOURCE_TYPE[i.kind],
      sourceId: i.sourceId,
      code,
      description: `${DESCRIPTION[i.kind]} ${i.orderNumber}`,
      reason,
    });
    const out = [
      ...oldCurrency.map((i) => leftOut(i, 'old_currency', EXCLUSION_REASON_TEXT.old_currency)),
      ...feeRuleMissing.map((i) => leftOut(i, 'fee_rule_missing', feeRuleMissingText(i.kind))),
      ...items.filter(notReady).map((i) => leftOut(i, 'syp_not_ready', SYP_NOT_READY_TEXT)),
    ];
    if (!out.length) return out;
    const onLines = await db.settlementLine.findMany({
      where: { companyId, removedAt: null, sourceId: { in: out.map((i) => i.sourceId) } },
      select: { sourceId: true },
    });
    const taken = new Set(onLines.map((l) => l.sourceId));
    return out.filter((i) => !taken.has(i.sourceId));
  }

  async resolve(companyId: string, ref: EligibleItemRef, db: Db = this.prisma): Promise<SettlementItem | null> {
    const all = await this.all(companyId, {}, db);
    return all.find((i) => i.sourceType === ref.sourceType && i.sourceId === ref.sourceId) ?? null;
  }

  /** Milestone 10 part B (D-107): one eligibility read for many items (add, refresh, issue, settle). */
  async resolveMany(companyId: string, refs: EligibleItemRef[], db: Db = this.prisma): Promise<Map<string, SettlementItem | null>> {
    const out = new Map<string, SettlementItem | null>();
    if (!refs.length) return out;
    const all = await this.all(companyId, {}, db);
    const byKey = new Map(all.map((i) => [`${i.sourceType}:${i.sourceId}`, i]));
    for (const r of refs) out.set(`${r.sourceType}:${r.sourceId}`, byKey.get(`${r.sourceType}:${r.sourceId}`) ?? null);
    return out;
  }

  private async all(companyId: string, period: SettlementPeriod, db: Db): Promise<SettlementItem[]> {
    const items = (await this.eligibility.listEligibleItems(companyId, period.from ?? null, period.to ?? null, db)).filter((i) => !notReady(i));
    const carrierCosts = await this.carrierCosts(db, items);
    const out = await withLateCod(db, companyId, items.map((i) => settlementItem(i, carrierCosts.get(i.sourceId) ?? null)));

    for (const c of await subscriptionItems(db as Prisma.TransactionClient, companyId)) {
      if (!inPeriod(c.startsAt, period.from ?? null, period.to ?? null)) continue;
      out.push({
        sourceType: 'billing_cycle',
        sourceId: c.cycleId,
        lineType: 'subscription_cycle',
        companyId,
        currency: 'USD',
        description: `Subscription ${c.startsAt.toISOString().slice(0, 10)} to ${c.endsAt.toISOString().slice(0, 10)}`,
        occurredAt: c.startsAt,
        subscriptionFee: c.subscriptionFee,
        ruleSnapshot: { eligibility: 'subscription_cycle', cycleStatus: c.status, subscriptionFee: c.subscriptionFee },
      });
    }
    return out;
  }

  /** USD carrier cost (all shipments, D-138) of each OMS / outbound item's outbound order. */
  private async carrierCosts(db: Db, items: EligibleItem[]): Promise<Map<string, string | null>> {
    const outboundOf = new Map<string, string>();
    for (const i of items) {
      const outboundId = i.kind === 'oms' ? i.outboundOrderId : i.kind === 'outbound' ? i.sourceId : null;
      if (outboundId) outboundOf.set(outboundId, i.sourceId);
    }
    const out = new Map<string, string | null>();
    if (!outboundOf.size) return out;
    const shipments = await db.carrierShipment.findMany({
      where: { outboundOrderId: { in: [...outboundOf.keys()] } },
      select: SHIPMENT_COST_SELECT,
    });
    for (const [outboundId, sourceId] of outboundOf) {
      // D-138 (A2.1): every shipment of the order counts, active and superseded (a re-shipped order
      // paid each carrier). Each is converted at its own rate; USD and SYP are never added raw.
      const all = shipments.filter((s) => s.outboundOrderId === outboundId);
      out.set(sourceId, all.length ? orderCarrierCost(all).usd : null);
    }
    return out;
  }
}

/** The COD fee in the currency of the COD: whole lira, or dollars with 2 decimals (half-up, D-030 (3)). */
const codFeeOf = (currency: OrderCurrency, cod: string, percent: string): string =>
  totalText(currency === 'SYP_NEW' ? codFeeInLira(cod, percent) : roundMoney(toDecimal(cod).mul(percent).div(100)), currency);

/** The settlement item of an eligible order, at its fixed amounts. */
export function settlementItem(i: EligibleItem, carrierCost: string | null): SettlementItem {
  const codFee = i.cod && i.price ? codFeeOf(i.currency, i.cod.currentAmount, i.price.codFeePercent) : undefined;
  const occurredAt = i.eligibleAt ?? i.leftWarehouseAt ?? i.price?.fixedAt ?? new Date(0);
  return {
    sourceType: SOURCE_TYPE[i.kind],
    sourceId: i.sourceId,
    lineType: SOURCE_TYPE[i.kind],
    companyId: i.companyId,
    currency: i.currency,
    description: `${DESCRIPTION[i.kind]} ${i.orderNumber}`,
    occurredAt,
    codRecordId: i.cod?.codRecordId ?? null,
    ...(i.cod ? { codAmount: i.cod.currentAmount } : {}),
    ...(i.price ? { fulfillmentFee: i.price.fulfillmentFee } : {}),
    ...(i.kind !== 'inbound' && i.shippingFee !== null ? { shippingFee: i.shippingFee } : {}),
    ...(codFee !== undefined ? { codFee } : {}),
    carrierCost: i.kind === 'inbound' ? null : carrierCost,
    ruleSnapshot: {
      eligibility: i.basis,
      eligibleAt: i.eligibleAt?.toISOString() ?? null,
      leftWarehouseAt: i.leftWarehouseAt?.toISOString() ?? null,
      flags: i.flags,
      feeSnapshot: i.price
        ? {
            snapshotId: i.price.snapshotId,
            billingPlanId: i.price.billingPlanId,
            fixedAt: i.price.fixedAt.toISOString(),
            weightKg: i.price.weightKg,
            units: i.price.units,
            weightSteps: i.price.weightSteps,
            unitSteps: i.price.unitSteps,
            fulfillmentFee: i.price.fulfillmentFee,
            codFeePercent: i.price.codFeePercent,
            rule: i.price.rule,
          }
        : null,
    },
  };
}
