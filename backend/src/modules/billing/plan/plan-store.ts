import { BillingChargeKind, OutboundOrderStatus, Prisma } from '@prisma/client';

import { currentOrderCurrency } from '../../../common/money/money-settings';
import type { OrderCurrency } from '../../../common/money/order-currency';
import { FINANCE_AUDIT_ACTIONS, recordFinanceAudit } from '../../../common/finance/finance-audit';

import {
  PLAN_RATES_ENTITY,
  PLAN_RATES_FIELD,
  flagPlansWithoutRates,
  resolveOpenMissingValue,
} from '../../finance/missing-values/missing-values.service';
import { OUTBOUND_LEFT_STATUSES } from '../../finance/eligibility/eligibility-rules';
import { PAID_LINE } from '../../settlements/settlement-parts';
import { buildRateSnapshotFromPlan } from '../billing-rate-snapshot.util';
import {
  ORDER_TYPE_KIND,
  PLAN_CHANGE_WARNING,
  PLAN_ORDER_TYPES,
  ZERO_RULE,
  computePlanFulfillmentFee,
  normalizePlanPrices,
  orderMetrics,
  planPricesEqual,
  type NormalizedPlanPrices,
  type PlanFeeRule,
  type PlanInput,
  type PlanOrderKind,
  type PlanRulesInput,
} from './plan-rules';

/**
 * Milestone 8 database helpers for the billing plan. Every function runs inside the caller's
 * transaction so a plan, its rules, its first cycle and its change record are saved together.
 */
type Tx = Prisma.TransactionClient;

const RULE_SELECT = {
  kind: true,
  baseWeightKg: true,
  baseUnits: true,
  basePrice: true,
  weightStepKg: true,
  weightStepPrice: true,
  unitStep: true,
  unitStepPrice: true,
} satisfies Prisma.BillingPlanFeeRuleSelect;

type RuleRow = Prisma.BillingPlanFeeRuleGetPayload<{ select: typeof RULE_SELECT }>;

function rowToRule(row: RuleRow | undefined): PlanFeeRule {
  if (!row) return { ...ZERO_RULE };
  return {
    baseWeightKg: row.baseWeightKg,
    baseUnits: row.baseUnits,
    basePrice: row.basePrice,
    weightStepKg: row.weightStepKg,
    weightStepPrice: row.weightStepPrice,
    unitStep: row.unitStep,
    unitStepPrice: row.unitStepPrice,
  };
}

export function rulesFromRows(rows: RuleRow[]): PlanRulesInput {
  const out = {} as PlanRulesInput;
  for (const type of PLAN_ORDER_TYPES) {
    out[type] = rowToRule(rows.find((r) => r.kind === ORDER_TYPE_KIND[type]));
  }
  return out;
}

export function zeroRules(): PlanRulesInput {
  return { inbound: { ...ZERO_RULE }, outbound: { ...ZERO_RULE }, oms: { ...ZERO_RULE } };
}

/** The plan's prices in the Milestone 8 model (missing rule rows read as zero rules). */
export async function readPlanInput(tx: Tx, planId: string): Promise<PlanInput & { hasRules: boolean }> {
  const plan = await tx.billingPlan.findUniqueOrThrow({
    where: { id: planId },
    select: {
      cycleLengthDays: true,
      fixedSubscriptionFee: true,
      codFeePercent: true,
      feeRules: { select: RULE_SELECT },
    },
  });
  return {
    cycleLengthDays: plan.cycleLengthDays,
    fixedSubscriptionFee: plan.fixedSubscriptionFee,
    codFeePercent: plan.codFeePercent,
    rules: rulesFromRows(plan.feeRules),
    hasRules: plan.feeRules.length > 0,
  };
}

function ruleData(rule: PlanFeeRule) {
  return {
    baseWeightKg: new Prisma.Decimal(String(rule.baseWeightKg)),
    baseUnits: Number(rule.baseUnits),
    basePrice: new Prisma.Decimal(String(rule.basePrice)),
    weightStepKg: new Prisma.Decimal(String(rule.weightStepKg)),
    weightStepPrice: new Prisma.Decimal(String(rule.weightStepPrice)),
    unitStep: Number(rule.unitStep),
    unitStepPrice: new Prisma.Decimal(String(rule.unitStepPrice)),
  };
}

export async function writePlanRules(
  tx: Tx,
  plan: { id: string; companyId: string },
  rules: PlanRulesInput,
  userId: string | null = null,
): Promise<void> {
  for (const type of PLAN_ORDER_TYPES) {
    const kind = ORDER_TYPE_KIND[type] as BillingChargeKind;
    const data = ruleData(rules[type]);
    await tx.billingPlanFeeRule.upsert({
      where: { billingPlanId_kind: { billingPlanId: plan.id, kind } },
      create: { companyId: plan.companyId, billingPlanId: plan.id, kind, ...data },
      update: data,
    });
  }
  await fixSnapshotsWithoutRule(tx, plan, rules, userId);
  // D-030: a plan from before Milestone 8 listed in Needs attention is closed once its rates are saved.
  await resolveOpenMissingValue(tx, {
    entityType: PLAN_RATES_ENTITY,
    entityId: plan.id,
    field: PLAN_RATES_FIELD,
    value: 'rates saved',
    userId,
  });
}

/**
 * D-111: once the client's active plan has rules, every fee that was fixed without one (so at 0,
 * `missingRule` / `missingPlan`) is fixed now from the stored weight and units, with an audit row.
 * A snapshot that had a rule is never changed (D-004), nor is an order whose settlement line is already paid (D-175).
 */
async function fixSnapshotsWithoutRule(
  tx: Tx,
  plan: { id: string; companyId: string },
  rules: PlanRulesInput,
  userId: string | null,
): Promise<number> {
  const current = await tx.billingPlan.findUniqueOrThrow({
    where: { id: plan.id },
    select: { active: true, codFeePercent: true, updatedAt: true },
  });
  if (!current.active) return 0;
  const snapshots = await tx.orderFeeSnapshot.findMany({
    where: {
      companyId: plan.companyId,
      OR: [{ rule: { path: ['missingRule'], equals: true } }, { rule: { path: ['missingPlan'], equals: true } }],
    },
  });
  if (!snapshots.length) return 0;
  const settled = new Set(
    (
      await tx.settlementLine.findMany({
        where: { companyId: plan.companyId, removedAt: null, sourceId: { in: snapshots.map((s) => s.orderId) }, ...PAID_LINE },
        select: { sourceId: true },
      })
    ).map((l) => l.sourceId),
  );
  let fixed = 0;
  for (const s of snapshots) {
    if (settled.has(s.orderId)) continue;
    const type = PLAN_ORDER_TYPES.find((t) => ORDER_TYPE_KIND[t] === s.orderKind)!;
    const result = computePlanFulfillmentFee(rules[type], {
      weightKg: s.weightKg,
      units: s.units,
    });
    const normalized = normalizePlanPrices({ cycleLengthDays: 1, fixedSubscriptionFee: 0, codFeePercent: current.codFeePercent, rules }).rules[type];
    await tx.orderFeeSnapshot.update({
      where: { id: s.id },
      data: {
        billingPlanId: plan.id,
        rule: {
          ...normalized,
          planUpdatedAt: current.updatedAt.toISOString(),
          missingPlan: false,
          missingRule: false,
          unmeasuredLines: Number((s.rule as { unmeasuredLines?: unknown }).unmeasuredLines ?? 0),
          fixedAfterRuleAdded: new Date().toISOString(),
        },
        weightSteps: result.weightSteps,
        unitSteps: result.unitSteps,
        fulfillmentFee: result.fee,
        codFeePercent: current.codFeePercent,
      },
    });
    await recordFinanceAudit(tx, { system: 'billing-plan-rates' }, {
      action: FINANCE_AUDIT_ACTIONS.FEE_FIXED_AFTER_RULE,
      companyId: plan.companyId,
      resourceType: 'order_fee_snapshot',
      resourceId: s.id,
      reason: 'The plan had no rule for this order type; the rates were saved.',
      before: { fulfillmentFee: s.fulfillmentFee.toFixed(2), missingRule: true },
      after: { fulfillmentFee: result.fee.toFixed(2), orderKind: s.orderKind, orderId: s.orderId, ratesSavedBy: userId },
    });
    fixed += 1;
  }
  return fixed;
}

export type CreatePlanOptions = {
  autoRenew?: boolean;
  active?: boolean;
  cycleStartsAt?: Date;
  /** Legacy fields still accepted by `POST /billing/plans` (kept for the old invoice engine). */
  legacy?: Partial<Prisma.BillingPlanUncheckedCreateInput>;
};

/**
 * FIN-0061 / FIN-0062: create a plan with its three fulfillment rules and its first cycle.
 * The cycle's rate snapshot fixes its subscription (FIN-0082).
 */
export async function createPlanWithFirstCycle(
  tx: Tx,
  companyId: string,
  input: PlanInput,
  opts: CreatePlanOptions = {},
) {
  const plan = await tx.billingPlan.create({
    data: {
      ...(opts.legacy ?? {}),
      companyId,
      active: opts.active ?? true,
      autoRenew: opts.autoRenew ?? true,
      cycleLengthDays: Number(input.cycleLengthDays),
      fixedSubscriptionFee: new Prisma.Decimal(String(input.fixedSubscriptionFee)),
      codFeePercent: new Prisma.Decimal(String(input.codFeePercent)),
    },
  });
  await writePlanRules(tx, { id: plan.id, companyId }, input.rules);

  const startsAt = opts.cycleStartsAt ?? new Date();
  const endsAt = new Date(startsAt);
  endsAt.setUTCDate(endsAt.getUTCDate() + plan.cycleLengthDays);
  await tx.billingCycle.create({
    data: {
      companyId,
      billingPlanId: plan.id,
      currency: await currentOrderCurrency(tx),
      startsAt,
      endsAt,
      status: 'active',
      rateSnapshot: cycleRateSnapshot(plan, input),
    },
  });
  return plan;
}

/** Legacy snapshot plus the Milestone 8 prices (subscription, rules, COD %) of the cycle. */
export function cycleRateSnapshot(
  plan: Parameters<typeof buildRateSnapshotFromPlan>[0],
  input: PlanInput,
): Prisma.InputJsonValue {
  return {
    ...buildRateSnapshotFromPlan(plan),
    planPrices: normalizePlanPrices(input),
  } as unknown as Prisma.InputJsonValue;
}

/**
 * FIN-0068: when a plan's prices change, record the change: it asks the settlement builder
 * (Milestone 10) for a settlement Draft with the items already eligible under the old plan.
 * Returns null when nothing price-related changed.
 */
export async function recordPlanChangeIfPricesChanged(
  tx: Tx,
  args: {
    companyId: string;
    planId: string;
    changedBy: string | null;
    previous: NormalizedPlanPrices;
    next: NormalizedPlanPrices;
  },
) {
  if (planPricesEqual(args.previous, args.next)) return null;
  return tx.billingPlanChange.create({
    data: {
      companyId: args.companyId,
      billingPlanId: args.planId,
      changedBy: args.changedBy,
      previousPrices: args.previous as unknown as Prisma.InputJsonValue,
      newPrices: args.next as unknown as Prisma.InputJsonValue,
      warning: PLAN_CHANGE_WARNING,
      settlementStatus: 'pending',
    },
    select: { id: true, warning: true, settlementStatus: true, createdAt: true },
  });
}

/** FIN-0076: one definition of "left the warehouse", shared with the eligibility rules (Milestone 9). */
const LEFT_OUTBOUND_STATUSES: readonly OutboundOrderStatus[] = OUTBOUND_LEFT_STATUSES;

/**
 * FIN-0064 (D-004): fix the fulfillment fee and the rule that produced it, once. An existing
 * snapshot is never changed, so a later plan edit never changes the price of this order.
 */
async function fixSnapshot(
  tx: Tx,
  args: {
    companyId: string;
    kind: PlanOrderKind;
    orderId: string;
    lines: { quantity: Prisma.Decimal.Value; productWeightKg: Prisma.Decimal.Value | null }[];
  },
) {
  const existing = await tx.orderFeeSnapshot.findUnique({
    where: { orderKind_orderId: { orderKind: args.kind as BillingChargeKind, orderId: args.orderId } },
  });
  if (existing) return existing;

  // In-progress orders follow the plan in force when they leave (Q-06); the last active plan.
  const plan = await tx.billingPlan.findFirst({
    where: { companyId: args.companyId, active: true },
    orderBy: { createdAt: 'desc' },
    select: { id: true, codFeePercent: true, updatedAt: true, feeRules: { select: RULE_SELECT } },
  });
  const type = PLAN_ORDER_TYPES.find((t) => ORDER_TYPE_KIND[t] === args.kind)!;
  const rule = plan ? rowToRule(plan.feeRules.find((r) => r.kind === args.kind)) : { ...ZERO_RULE };
  const metrics = orderMetrics(args.lines);
  const result = computePlanFulfillmentFee(rule, metrics);
  const normalizedRule = normalizePlanPrices({
    cycleLengthDays: 1,
    fixedSubscriptionFee: 0,
    codFeePercent: plan?.codFeePercent ?? 0,
    rules: { ...zeroRules(), [type]: rule },
  }).rules[type];

  // ON CONFLICT DO NOTHING: when a concurrent path fixed it first, that one is kept (never twice).
  await tx.orderFeeSnapshot.createMany({
    skipDuplicates: true,
    data: [
      {
        companyId: args.companyId,
        orderKind: args.kind as BillingChargeKind,
        orderId: args.orderId,
        billingPlanId: plan?.id ?? null,
        rule: {
          ...normalizedRule,
          planUpdatedAt: plan?.updatedAt.toISOString() ?? null,
          missingPlan: !plan,
          missingRule: !!plan && !plan.feeRules.some((r) => r.kind === args.kind),
          unmeasuredLines: metrics.unmeasuredLines,
        },
        weightKg: metrics.weightKg.toDecimalPlaces(3),
        units: metrics.units,
        weightSteps: result.weightSteps,
        unitSteps: result.unitSteps,
        fulfillmentFee: result.fee,
        codFeePercent: plan?.codFeePercent ?? new Prisma.Decimal(0),
      },
    ],
  });
  // D-111: a fee fixed without a rule is listed in Needs attention (the plan's missing rates).
  if (plan && !plan.feeRules.some((r) => r.kind === args.kind)) await flagPlansWithoutRates(tx, { planId: plan.id });
  return tx.orderFeeSnapshot.findUniqueOrThrow({
    where: { orderKind_orderId: { orderKind: args.kind as BillingChargeKind, orderId: args.orderId } },
  });
}

/**
 * FIN-0064: an outbound order left the warehouse (shipped). An outbound made from an OMS order is
 * charged once, as OMS (Q-21). Does nothing before the order has left.
 */
export async function fixFeeWhenOutboundLeft(tx: Tx, outboundOrderId: string) {
  const outbound = await tx.outboundOrder.findUnique({
    where: { id: outboundOrderId },
    select: {
      id: true,
      companyId: true,
      status: true,
      lines: {
        select: {
          requestedQuantity: true,
          pickedQuantity: true,
          product: { select: { weightKg: true } },
        },
      },
    },
  });
  if (!outbound || !LEFT_OUTBOUND_STATUSES.includes(outbound.status)) return null;
  const oms = await tx.omsOrder.findFirst({ where: { outboundOrderId }, select: { id: true } });
  return fixSnapshot(tx, {
    companyId: outbound.companyId,
    kind: oms ? 'oms_order' : 'outbound_order',
    orderId: oms?.id ?? outbound.id,
    lines: (outbound.lines ?? []).map((l) => ({
      quantity: l.pickedQuantity.gt(0) ? l.pickedQuantity : l.requestedQuantity,
      productWeightKg: l.product.weightKg,
    })),
  });
}

/** FIN-0064: an inbound order is completed (received); its fee is fixed on the received units. */
export async function fixFeeWhenInboundCompleted(tx: Tx, inboundOrderId: string) {
  const inbound = await tx.inboundOrder.findUnique({
    where: { id: inboundOrderId },
    select: {
      id: true,
      companyId: true,
      status: true,
      lines: { select: { receivedQuantity: true, product: { select: { weightKg: true } } } },
    },
  });
  if (!inbound || inbound.status !== 'completed') return null;
  return fixSnapshot(tx, {
    companyId: inbound.companyId,
    kind: 'inbound_order',
    orderId: inbound.id,
    lines: (inbound.lines ?? []).map((l) => ({ quantity: l.receivedQuantity, productWeightKg: l.product.weightKg })),
  });
}

/**
 * FIN-0082: every cycle is one subscription item with the subscription fixed at its start. Unpaid
 * cycles accumulate (the settlement builder, Milestone 10, links each to at most one line).
 */
export async function subscriptionItems(tx: Tx, companyId: string, asOf = new Date()) {
  const cycles = await tx.billingCycle.findMany({
    where: { companyId, startsAt: { lte: asOf } },
    orderBy: { startsAt: 'asc' },
    select: { id: true, startsAt: true, endsAt: true, status: true, currency: true, rateSnapshot: true },
  });
  return cycles.map((c) => {
    const snap = (c.rateSnapshot ?? {}) as Record<string, unknown>;
    const fee = typeof snap.fixedSubscriptionFee === 'string' ? snap.fixedSubscriptionFee : '0';
    return {
      cycleId: c.id,
      startsAt: c.startsAt,
      endsAt: c.endsAt,
      status: c.status,
      /** Of the settlement part it goes in (the database allows only these two). The fee itself is a dollar price. */
      currency: c.currency as OrderCurrency,
      subscriptionFee: new Prisma.Decimal(fee).toFixed(2),
    };
  });
}
