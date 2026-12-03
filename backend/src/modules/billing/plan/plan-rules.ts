import { Prisma } from '@prisma/client';

import { roundMoney, toDecimal, type MoneyInput } from '../../../common/money/money';

/**
 * Milestone 8 (FIN-0062, FIN-0063, FIN-0070): the billing plan model and its pure fee rules.
 *
 * A plan holds a fixed subscription per configurable cycle, one fulfillment rule per order type
 * (inbound, outbound, OMS) and a COD percentage fee. Volume is never charged (D-022).
 */

export const PLAN_ORDER_TYPES = ['inbound', 'outbound', 'oms'] as const;
export type PlanOrderType = (typeof PLAN_ORDER_TYPES)[number];

/** Order type -> the existing `billing_charge_kind` enum value it is stored under. */
export const ORDER_TYPE_KIND = {
  inbound: 'inbound_order',
  outbound: 'outbound_order',
  oms: 'oms_order',
} as const satisfies Record<PlanOrderType, string>;

export type PlanOrderKind = (typeof ORDER_TYPE_KIND)[PlanOrderType];

export function orderTypeFromKind(kind: string): PlanOrderType | null {
  const hit = PLAN_ORDER_TYPES.find((t) => ORDER_TYPE_KIND[t] === kind);
  return hit ?? null;
}

/**
 * One fulfillment rule (R-022): the base price covers the base weight and the base units; every
 * started weight step and every started unit step beyond them adds its price (D-005).
 */
export type PlanFeeRule = {
  baseWeightKg: MoneyInput;
  baseUnits: MoneyInput;
  basePrice: MoneyInput;
  weightStepKg: MoneyInput;
  weightStepPrice: MoneyInput;
  unitStep: MoneyInput;
  unitStepPrice: MoneyInput;
};

export const ZERO_RULE: PlanFeeRule = {
  baseWeightKg: 0,
  baseUnits: 0,
  basePrice: 0,
  weightStepKg: 0,
  weightStepPrice: 0,
  unitStep: 0,
  unitStepPrice: 0,
};

export type PlanRulesInput = Record<PlanOrderType, PlanFeeRule>;

const ZERO = new Prisma.Decimal(0);

/**
 * Number of started steps of size `step` needed to cover `amount` beyond `base` (D-005: a started
 * step is charged in full). No step size means no steps.
 */
export function startedSteps(amount: MoneyInput, base: MoneyInput, step: MoneyInput): number {
  const over = toDecimal(amount).minus(toDecimal(base));
  const size = toDecimal(step);
  if (over.lte(0) || size.lte(0)) return 0;
  return over.div(size).ceil().toNumber();
}

export type FulfillmentFeeResult = {
  fee: Prisma.Decimal;
  weightSteps: number;
  unitSteps: number;
};

/**
 * FIN-0063: fee = base price + started weight steps x weight step price + started unit steps x unit
 * step price. Weight and unit increments both add (D-005). Rounded half-up to 2 decimals (FIN-0005).
 */
export function computePlanFulfillmentFee(
  rule: PlanFeeRule,
  order: { weightKg: MoneyInput; units: MoneyInput },
): FulfillmentFeeResult {
  const weightSteps = startedSteps(order.weightKg, rule.baseWeightKg, rule.weightStepKg);
  const unitSteps = startedSteps(order.units, rule.baseUnits, rule.unitStep);
  const fee = toDecimal(rule.basePrice)
    .plus(toDecimal(rule.weightStepPrice).times(weightSteps))
    .plus(toDecimal(rule.unitStepPrice).times(unitSteps));
  return { fee: roundMoney(Prisma.Decimal.max(ZERO, fee)), weightSteps, unitSteps };
}

export type OrderLineMetrics = { quantity: MoneyInput; productWeightKg: MoneyInput | null };

/**
 * FIN-0063 (P10): order weight = sum(product weight x quantity); units = sum(quantity).
 * A product without a weight counts as 0 kg and is reported in `unmeasuredLines`.
 */
export function orderMetrics(lines: OrderLineMetrics[]): {
  weightKg: Prisma.Decimal;
  units: Prisma.Decimal;
  unmeasuredLines: number;
} {
  let weightKg = ZERO;
  let units = ZERO;
  let unmeasuredLines = 0;
  for (const line of lines) {
    const qty = toDecimal(line.quantity);
    if (qty.lte(0)) continue;
    units = units.plus(qty);
    const w = line.productWeightKg == null ? null : toDecimal(line.productWeightKg);
    if (w == null || w.lte(0)) {
      unmeasuredLines += 1;
      continue;
    }
    weightKg = weightKg.plus(w.times(qty));
  }
  return { weightKg, units, unmeasuredLines };
}

/**
 * FIN-0070: COD fee = plan % x the COD actually collected (its current amount after partial
 * returns), only when the COD is Available; never on a returned, invalidated or cancelled order.
 */
export function computeCodFee(input: {
  percent: MoneyInput;
  codStatus: string;
  currentAmount: MoneyInput;
  orderStatus?: string | null;
}): Prisma.Decimal {
  if (input.codStatus !== 'available') return ZERO;
  if (input.orderStatus === 'returned' || input.orderStatus === 'cancelled') return ZERO;
  const amount = toDecimal(input.currentAmount);
  if (amount.lte(0)) return ZERO;
  return roundMoney(amount.times(toDecimal(input.percent)).div(100));
}

/** Field limits checked by the API and the admin form (FIN-0062, FIN-0066). */
export const PLAN_LIMITS = {
  maxMoney: 1_000_000,
  maxKg: 100_000,
  maxUnits: 1_000_000,
  minCycleDays: 1,
  maxCycleDays: 366,
  maxPercent: 100,
} as const;

export type PlanInput = {
  cycleLengthDays: number;
  fixedSubscriptionFee: MoneyInput;
  codFeePercent: MoneyInput;
  rules: PlanRulesInput;
};

const RULE_FIELDS: { key: keyof PlanFeeRule; label: string; max: number; integer?: boolean }[] = [
  { key: 'baseWeightKg', label: 'base weight (kg)', max: PLAN_LIMITS.maxKg },
  { key: 'baseUnits', label: 'base units', max: PLAN_LIMITS.maxUnits, integer: true },
  { key: 'basePrice', label: 'base price', max: PLAN_LIMITS.maxMoney },
  { key: 'weightStepKg', label: 'weight step (kg)', max: PLAN_LIMITS.maxKg },
  { key: 'weightStepPrice', label: 'weight step price', max: PLAN_LIMITS.maxMoney },
  { key: 'unitStep', label: 'unit step', max: PLAN_LIMITS.maxUnits, integer: true },
  { key: 'unitStepPrice', label: 'unit step price', max: PLAN_LIMITS.maxMoney },
];

const TYPE_LABEL: Record<PlanOrderType, string> = { inbound: 'Inbound', outbound: 'Outbound', oms: 'OMS' };

function asDecimal(v: unknown): Prisma.Decimal | null {
  if (v === null || v === undefined || v === '') return null;
  try {
    const d = new Prisma.Decimal(typeof v === 'number' ? String(v) : (v as string));
    return d.isFinite() ? d : null;
  } catch {
    return null;
  }
}

/**
 * FIN-0062: every field of a plan is checked; returns one message per problem (empty when valid).
 * A step price without a step size is refused (it could never be charged).
 */
export function validatePlanInput(input: Partial<PlanInput> | null | undefined): string[] {
  const errors: string[] = [];
  if (!input) return ['A billing plan is required.'];
  const days = Number(input.cycleLengthDays);
  if (!Number.isInteger(days) || days < PLAN_LIMITS.minCycleDays || days > PLAN_LIMITS.maxCycleDays) {
    errors.push(`Cycle length must be a whole number of days from ${PLAN_LIMITS.minCycleDays} to ${PLAN_LIMITS.maxCycleDays}.`);
  }
  const sub = asDecimal(input.fixedSubscriptionFee ?? 0);
  if (!sub || sub.lt(0) || sub.gt(PLAN_LIMITS.maxMoney) || sub.decimalPlaces() > 2) {
    errors.push('Subscription must be an amount from 0, with at most 2 decimals.');
  }
  const pct = asDecimal(input.codFeePercent ?? 0);
  if (!pct || pct.lt(0) || pct.gt(PLAN_LIMITS.maxPercent) || pct.decimalPlaces() > 2) {
    errors.push('COD fee must be a percentage from 0 to 100, with at most 2 decimals.');
  }
  for (const type of PLAN_ORDER_TYPES) {
    const rule = input.rules?.[type];
    if (!rule) {
      errors.push(`${TYPE_LABEL[type]} fee rule is required.`);
      continue;
    }
    for (const f of RULE_FIELDS) {
      const d = asDecimal((rule as Record<string, unknown>)[f.key] ?? 0);
      const moneyField = f.key.endsWith('Price');
      if (
        !d ||
        d.lt(0) ||
        d.gt(f.max) ||
        (f.integer && !d.isInteger()) ||
        (moneyField && d.decimalPlaces() > 2) ||
        (!moneyField && d.decimalPlaces() > 3)
      ) {
        errors.push(`${TYPE_LABEL[type]} ${f.label} must be ${f.integer ? 'a whole number' : 'a number'} from 0.`);
      }
    }
    const wStep = asDecimal(rule.weightStepKg ?? 0);
    const wPrice = asDecimal(rule.weightStepPrice ?? 0);
    if (wStep && wPrice && wPrice.gt(0) && wStep.lte(0)) {
      errors.push(`${TYPE_LABEL[type]} weight step price needs a weight step above 0.`);
    }
    const uStep = asDecimal(rule.unitStep ?? 0);
    const uPrice = asDecimal(rule.unitStepPrice ?? 0);
    if (uStep && uPrice && uPrice.gt(0) && uStep.lte(0)) {
      errors.push(`${TYPE_LABEL[type]} unit step price needs a unit step above 0.`);
    }
  }
  return errors;
}

/** Canonical, comparable form of a plan's prices (stored in snapshots and plan-change records). */
export function normalizePlanPrices(input: PlanInput) {
  const rules = {} as Record<PlanOrderType, Record<keyof PlanFeeRule, string>>;
  for (const type of PLAN_ORDER_TYPES) {
    const r = input.rules[type];
    rules[type] = {
      baseWeightKg: toDecimal(r.baseWeightKg).toString(),
      baseUnits: toDecimal(r.baseUnits).toString(),
      basePrice: roundMoney(r.basePrice).toFixed(2),
      weightStepKg: toDecimal(r.weightStepKg).toString(),
      weightStepPrice: roundMoney(r.weightStepPrice).toFixed(2),
      unitStep: toDecimal(r.unitStep).toString(),
      unitStepPrice: roundMoney(r.unitStepPrice).toFixed(2),
    };
  }
  return {
    cycleLengthDays: Number(input.cycleLengthDays),
    fixedSubscriptionFee: roundMoney(input.fixedSubscriptionFee).toFixed(2),
    codFeePercent: toDecimal(input.codFeePercent).toDecimalPlaces(2).toString(),
    rules,
  };
}

export type NormalizedPlanPrices = ReturnType<typeof normalizePlanPrices>;

export function planPricesEqual(a: NormalizedPlanPrices, b: NormalizedPlanPrices): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** FIN-0068: the warning shown before (and returned after) a plan change. */
export const PLAN_CHANGE_WARNING =
  'Changing the plan now creates a settlement with the items already eligible under the old plan. ' +
  'Orders that already left the warehouse keep the old price; orders still in progress follow the new plan ' +
  'and are settled in the next settlement. The current cycle keeps its subscription; the new subscription ' +
  'starts with the next cycle.';
