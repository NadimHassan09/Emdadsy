import {
  PLAN_ORDER_TYPES,
  ZERO_RULE,
  computeCodFee,
  computePlanFulfillmentFee,
  normalizePlanPrices,
  orderMetrics,
  planPricesEqual,
  startedSteps,
  validatePlanInput,
  type PlanInput,
} from './plan-rules';

// P2 illustration: base 5 kg / 3 units for $2; +$1 per started 5 kg; +$1 per started 3 units.
const rule = {
  baseWeightKg: 5,
  baseUnits: 3,
  basePrice: 2,
  weightStepKg: 5,
  weightStepPrice: 1,
  unitStep: 3,
  unitStepPrice: 1,
};

function plan(over: Partial<PlanInput> = {}): PlanInput {
  return {
    cycleLengthDays: 30,
    fixedSubscriptionFee: 10,
    codFeePercent: 10,
    rules: { inbound: { ...rule }, outbound: { ...rule }, oms: { ...rule } },
    ...over,
  };
}

describe('FIN-0063 fulfillment fee formula', () => {
  it('FIN-0063 an order exactly at the base weight and units pays the base price', () => {
    const r = computePlanFulfillmentFee(rule, { weightKg: 5, units: 3 });
    expect(r.fee.toFixed(2)).toBe('2.00');
    expect(r.weightSteps).toBe(0);
    expect(r.unitSteps).toBe(0);
  });

  it('FIN-0063 one gram over the base weight starts a whole weight step', () => {
    const r = computePlanFulfillmentFee(rule, { weightKg: '5.001', units: 3 });
    expect(r.weightSteps).toBe(1);
    expect(r.fee.toFixed(2)).toBe('3.00');
  });

  it('FIN-0063 one unit over the base starts a whole unit step', () => {
    const r = computePlanFulfillmentFee(rule, { weightKg: 1, units: 4 });
    expect(r.unitSteps).toBe(1);
    expect(r.fee.toFixed(2)).toBe('3.00');
  });

  it('FIN-0063 weight and unit increments both add', () => {
    // 12 kg -> 7 over -> 2 started steps; 10 units -> 7 over -> 3 started steps.
    const r = computePlanFulfillmentFee(rule, { weightKg: 12, units: 10 });
    expect(r.weightSteps).toBe(2);
    expect(r.unitSteps).toBe(3);
    expect(r.fee.toFixed(2)).toBe('7.00');
  });

  it('FIN-0063 exactly at a step boundary does not start the next step', () => {
    expect(startedSteps(15, 5, 5)).toBe(2);
    expect(startedSteps('15.001', 5, 5)).toBe(3);
  });

  it('FIN-0063 no step size means no step is charged; a zero rule charges nothing', () => {
    expect(computePlanFulfillmentFee({ ...rule, weightStepKg: 0, unitStep: 0 }, { weightKg: 99, units: 99 }).fee.toFixed(2)).toBe('2.00');
    expect(computePlanFulfillmentFee(ZERO_RULE, { weightKg: 99, units: 99 }).fee.toFixed(2)).toBe('0.00');
  });

  it('FIN-0063 weight is the sum of product weight x quantity and units the sum of quantities', () => {
    const m = orderMetrics([
      { quantity: 2, productWeightKg: '1.25' },
      { quantity: 3, productWeightKg: '0.5' },
    ]);
    expect(m.weightKg.toString()).toBe('4');
    expect(m.units.toString()).toBe('5');
    expect(m.unmeasuredLines).toBe(0);
  });

  it('FIN-0063 a product without a weight counts 0 kg and is reported', () => {
    const m = orderMetrics([
      { quantity: 2, productWeightKg: null },
      { quantity: 1, productWeightKg: 3 },
    ]);
    expect(m.weightKg.toString()).toBe('3');
    expect(m.units.toString()).toBe('3');
    expect(m.unmeasuredLines).toBe(1);
  });

  it('FIN-0063 the fee is rounded half-up to 2 decimals', () => {
    const r = computePlanFulfillmentFee({ ...rule, basePrice: '1.005' }, { weightKg: 0, units: 0 });
    expect(r.fee.toFixed(2)).toBe('1.01');
  });
});

describe('FIN-0070 COD percentage fee', () => {
  it('FIN-0070 10% of a collected $100 COD is $10', () => {
    expect(computeCodFee({ percent: 10, codStatus: 'available', currentAmount: 100 }).toFixed(2)).toBe('10.00');
  });

  it('FIN-0070 the fee is on the current amount after a partial return', () => {
    // Products $5 + $10, the buyer returns the $5 one: fee on $10.
    expect(computeCodFee({ percent: 10, codStatus: 'available', currentAmount: 10, orderStatus: 'delivered' }).toFixed(2)).toBe('1.00');
  });

  it('FIN-0070 no fee while Pending, nor on a returned, invalidated or cancelled order', () => {
    expect(computeCodFee({ percent: 10, codStatus: 'pending', currentAmount: 100 }).toFixed(2)).toBe('0.00');
    expect(computeCodFee({ percent: 10, codStatus: 'returned', currentAmount: 100 }).toFixed(2)).toBe('0.00');
    expect(computeCodFee({ percent: 10, codStatus: 'invalidated', currentAmount: 100 }).toFixed(2)).toBe('0.00');
    expect(computeCodFee({ percent: 10, codStatus: 'available', currentAmount: 100, orderStatus: 'returned' }).toFixed(2)).toBe('0.00');
    expect(computeCodFee({ percent: 10, codStatus: 'available', currentAmount: 100, orderStatus: 'cancelled' }).toFixed(2)).toBe('0.00');
  });

  it('FIN-0070 the COD fee is rounded half-up to 2 decimals', () => {
    expect(computeCodFee({ percent: '2.5', codStatus: 'available', currentAmount: '10.10' }).toFixed(2)).toBe('0.25');
  });
});

describe('FIN-0062 plan structure', () => {
  it('FIN-0062 a plan has a subscription, a cycle, one rule per order type and a COD %', () => {
    expect(validatePlanInput(plan())).toEqual([]);
    expect(PLAN_ORDER_TYPES).toEqual(['inbound', 'outbound', 'oms']);
  });

  it('FIN-0062 a missing plan or a missing order type rule is refused', () => {
    expect(validatePlanInput(null)).toEqual(['A billing plan is required.']);
    const p = plan();
    delete (p.rules as Partial<PlanInput['rules']>).oms;
    expect(validatePlanInput(p)).toContain('OMS fee rule is required.');
  });

  it('FIN-0062 negative amounts, bad cycles, a COD % above 100 and fractional units are refused', () => {
    const errors = validatePlanInput(
      plan({
        cycleLengthDays: 0,
        fixedSubscriptionFee: -1,
        codFeePercent: 101,
        rules: { inbound: { ...rule, basePrice: -1 }, outbound: { ...rule, baseUnits: 1.5 }, oms: { ...rule } },
      }),
    );
    expect(errors.some((e) => e.startsWith('Cycle length'))).toBe(true);
    expect(errors.some((e) => e.startsWith('Subscription'))).toBe(true);
    expect(errors.some((e) => e.startsWith('COD fee'))).toBe(true);
    expect(errors).toContain('Inbound base price must be a number from 0.');
    expect(errors).toContain('Outbound base units must be a whole number from 0.');
  });

  it('FIN-0062 a step price without a step size is refused', () => {
    const errors = validatePlanInput(plan({ rules: { inbound: { ...rule, weightStepKg: 0 }, outbound: { ...rule, unitStep: 0 }, oms: { ...rule } } }));
    expect(errors).toContain('Inbound weight step price needs a weight step above 0.');
    expect(errors).toContain('Outbound unit step price needs a unit step above 0.');
  });

  it('FIN-0062 prices are compared in one canonical form', () => {
    const a = normalizePlanPrices(plan());
    const b = normalizePlanPrices(plan({ fixedSubscriptionFee: '10.00' }));
    const c = normalizePlanPrices(plan({ codFeePercent: 5 }));
    expect(planPricesEqual(a, b)).toBe(true);
    expect(planPricesEqual(a, c)).toBe(false);
  });
});
