import { toClientPlan, toClientUsage } from './client-finance-allowlist';

const PLANTED = {
  carrierCostUsd: '4.00',
  marginUsd: '1.00',
  carrierCostSyp: '60000',
  notes: 'internal',
  rateSnapshot: { secret: true },
};
const leaked = (v: unknown) => JSON.stringify(v).match(/carrierCost|margin|notes|rateSnapshot/g) ?? [];

describe('FIN-0144 client billing page data', () => {
  it('FIN-0144 the client sees the subscription, cycle, COD % and the rule of each order type', () => {
    const rule = {
      baseWeightKg: '5',
      baseUnits: '3',
      basePrice: '2.00',
      weightStepKg: '5',
      weightStepPrice: '1.00',
      unitStep: '3',
      unitStepPrice: '1.00',
    };
    const out = toClientPlan({
      id: 'p1',
      cycleLengthDays: 30,
      fixedSubscriptionFee: '10.00',
      codFeePercent: '10',
      ...PLANTED,
      rules: { inbound: { ...rule, ...PLANTED }, outbound: rule, oms: rule },
    });
    expect(leaked(out)).toEqual([]);
    expect(out).toMatchObject({
      cycleLengthDays: 30,
      fixedSubscriptionFee: '10.00',
      codFeePercent: '10',
      rules: { inbound: rule, outbound: rule, oms: rule },
    });
  });

  it('FIN-0144 usage rows carry orders, units, weight and fees only (never carrier cost)', () => {
    const out = toClientUsage([{ type: 'oms', orders: 2, units: '4', weightKg: '3', fulfillmentFees: '6.00', ...PLANTED }]);
    expect(leaked(out)).toEqual([]);
    expect(out).toEqual([{ type: 'oms', orders: 2, units: '4', weightKg: '3', fulfillmentFees: '6.00' }]);
  });
});
