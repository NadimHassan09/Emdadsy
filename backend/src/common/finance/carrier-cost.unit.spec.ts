import { Prisma } from '@prisma/client';

import { scrubInternalKeys } from '../../modules/client-portal/shared/client-payload-scrub';
import { effectiveCarrierCost, orderCarrierCost, shippingMargin, toUsdAtRate } from './carrier-cost';

const D = (v: string) => new Prisma.Decimal(v);

describe('Milestone 5: one effective carrier cost (FIN-0035, FIN-0213, FIN-0038)', () => {
  it('FIN-0035 a manual cost wins over the carrier value and names its source', () => {
    const carrierOnly = effectiveCarrierCost({ shippingCost: D('3'), currency: 'USD' });
    expect(carrierOnly).toMatchObject({ usd: '3.00', source: 'carrier', missing: null });

    const manual = effectiveCarrierCost({
      shippingCost: D('3'),
      currency: 'USD',
      manualCostAmount: D('2.5'),
      manualCostCurrency: 'USD',
    });
    expect(manual).toMatchObject({ usd: '2.50', source: 'manual', originalAmount: '2.50', originalCurrency: 'USD' });
  });

  it('FIN-0035 an older manual cost kept in the shipment metadata is still read', () => {
    const legacy = effectiveCarrierCost({
      shippingCost: D('9'),
      currency: 'USD',
      rawResultMeta: { carrierCostUsd: '4.0000', carrierCostUsdManual: true },
    });
    expect(legacy).toMatchObject({ usd: '4.00', source: 'manual' });
  });

  it('FIN-0035 no cost at all is reported as missing, never as 0', () => {
    expect(effectiveCarrierCost({ shippingCost: null, currency: null })).toMatchObject({
      usd: null,
      source: null,
      missing: 'no_cost',
    });
    expect(orderCarrierCost([])).toMatchObject({ usd: null, missing: 'no_shipment' });
  });

  it('FIN-0213 an SYP cost keeps the SYP amount, the admin rate and date, and the USD equivalent', () => {
    const syp = effectiveCarrierCost({
      shippingCost: D('300'),
      currency: 'SYP_NEW',
      costFxRate: D('120'),
      costFxRateDate: new Date('2026-12-03T00:00:00Z'),
    });
    expect(syp).toMatchObject({
      usd: '2.50',
      source: 'carrier',
      originalAmount: '300.00',
      originalCurrency: 'SYP_NEW',
      fxRate: '120',
      fxRateDate: '2026-12-03',
      missing: null,
    });
    expect(toUsdAtRate(D('100'), D('3'))?.toFixed(2)).toBe('33.33');
  });

  it('FIN-0213 an SYP cost without a rate has no USD value and is flagged as missing a rate', () => {
    const noRate = effectiveCarrierCost({ shippingCost: D('300'), currency: 'SYP' });
    expect(noRate).toMatchObject({ usd: null, originalAmount: '300.00', originalCurrency: 'SYP', missing: 'no_rate' });
  });

  it('FIN-0213 client responses never carry the carrier cost, rate or margin', () => {
    const adminOrder = {
      id: 'o-1',
      shippingFee: '3.00',
      carrierCost: effectiveCarrierCost({ shippingCost: D('300'), currency: 'SYP', costFxRate: D('100') }),
      carrierCostUsd: '3.00',
      shippingMargin: shippingMargin('3', '3'),
    };
    const shown = scrubInternalKeys(adminOrder) as Record<string, unknown>;
    expect(Object.keys(shown).sort()).toEqual(['id', 'shippingFee']);
  });

  it('FIN-0038 margin = shipping fee - carrier cost with the target example (3 - 2 = 1; x10 = 30 / 20 / 10)', () => {
    expect(shippingMargin('3', '2')).toEqual({ feeUsd: '3.00', costUsd: '2.00', margin: '1.00', loss: false });
    const ten = orderCarrierCost(
      Array.from({ length: 10 }, () => ({ shippingCost: D('2'), currency: 'USD' })),
    );
    expect(ten.usd).toBe('20.00');
    expect(shippingMargin('30', ten.usd)).toEqual({ feeUsd: '30.00', costUsd: '20.00', margin: '10.00', loss: false });
  });

  it('FIN-0038 a carrier cost above the fee is a visible loss; no cost means no margin', () => {
    expect(shippingMargin('2', '3.5')).toEqual({ feeUsd: '2.00', costUsd: '3.50', margin: '-1.50', loss: true });
    expect(shippingMargin('2', null)).toEqual({ feeUsd: '2.00', costUsd: null, margin: null, loss: false });
  });
});
