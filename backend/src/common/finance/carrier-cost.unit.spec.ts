import { Prisma } from '@prisma/client';

import { scrubInternalKeys } from '../../modules/client-portal/shared/client-payload-scrub';
import { carrierCostParts, costInUsd, effectiveCarrierCost, lineProfitUsd, orderCarrierCost, orderCarrierCostTotals, shippingMargin, toUsdAtRate } from './carrier-cost';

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
    expect(noRate).toMatchObject({ usd: null, originalAmount: '300.00', originalCurrency: 'SYP_NEW', missing: 'no_rate' });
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

describe('D-183 (task B13): a lira cost in dollars, at the rate of the settlement', () => {
  const at = (rate: string | null, estimate = false) => ({ newSypPerUsd: rate === null ? null : D(rate), estimate });
  const syp = (amount: string, currency = 'SYP_NEW') => ({ shippingCost: D(amount), currency });
  const line = (over: object) => ({ currency: 'SYP_NEW', shippingFee: D('350'), shippingFeeUsd: D('2.50'), carrierCost: null, ...over });
  const profit = (cost: object, rate: string, over: object = {}) => {
    const usd = effectiveCarrierCost(cost, at(rate)).usd;
    return lineProfitUsd(line({ carrierCost: usd === null ? null : D(usd), ...over }), D(rate));
  };

  it('B13 1, 2: 280 SYP at 140 leaves $0.50 of a $2.50 fee; 490 SYP is a loss of $1.00', () => {
    expect(profit(syp('280'), '140')).toEqual({ feeUsd: '2.50', costUsd: '2.00', marginUsd: '0.50' });
    expect(profit(syp('490'), '140')).toEqual({ feeUsd: '2.50', costUsd: '3.50', marginUsd: '-1.00' });
  });

  it('B13 3: a fee typed as 300 SYP at 150 is $2.00', () => {
    const typed = { shippingFee: D('300'), shippingFeeUsd: null };
    expect(profit({ shippingCost: D('2'), currency: 'USD' }, '150', typed)).toEqual({ feeUsd: '2.00', costUsd: '2.00', marginUsd: '0.00' });
  });

  it('B13 4, 9: the old code SYP means the same lira, also when the number is far too high', () => {
    expect(effectiveCarrierCost(syp('595', ' syp '), at('140'))).toMatchObject({ usd: '4.25', originalCurrency: 'SYP_NEW', originalAmount: '595.00', fxRate: '140', missing: null });
    expect(profit(syp('22000', 'SYP'), '140')).toMatchObject({ costUsd: '157.14', marginUsd: '-154.64' });
  });

  it('B13 5: a cost without a currency stays missing, with a rate too', () => {
    expect(effectiveCarrierCost(syp('600', ''), at('140'))).toMatchObject({ usd: null, missing: 'no_currency' });
    expect(orderCarrierCost([syp('600', '')], at('140')).usd).toBeNull();
    expect(lineProfitUsd(line({}), D('140'))).toBeNull();
  });

  it('B13 8: no rate anywhere: not known yet, and no error', () => {
    expect(effectiveCarrierCost(syp('280'), at(null))).toMatchObject({ usd: null, missing: 'no_rate', estimated: false });
    expect(lineProfitUsd(line({ carrierCost: D('2') }), null)).toBeNull();
  });

  it('B13: today\'s rate is marked as an estimate; a dollar cost and a rate typed for this cost are not', () => {
    expect(effectiveCarrierCost(syp('280'), at('140', true))).toMatchObject({ usd: '2.00', estimated: true });
    expect(effectiveCarrierCost(syp('280'), at('140'))).toMatchObject({ usd: '2.00', estimated: false });
    expect(effectiveCarrierCost({ ...syp('300'), costFxRate: D('120') }, at('140', true))).toMatchObject({ usd: '2.50', fxRate: '120', estimated: false });
    expect(effectiveCarrierCost({ shippingCost: D('3'), currency: 'USD' }, at('140', true))).toMatchObject({ usd: '3.00', estimated: false });
    expect(effectiveCarrierCost({ shippingCost: D('90'), currency: 'TRY' }, at('140'))).toMatchObject({ usd: null, missing: 'no_rate' });
  });

  it('B13 7: a dollar line as before, with or without a rate', () => {
    const usd = line({ currency: 'USD', shippingFee: D('3'), shippingFeeUsd: null, carrierCost: D('2.25') });
    expect(lineProfitUsd(usd, null)).toEqual({ feeUsd: '3.00', costUsd: '2.25', marginUsd: '0.75' });
    expect(lineProfitUsd(usd, D('140'))).toEqual(lineProfitUsd(usd, null));
  });

  it('B13: an order that was sent twice: dollars and lira apart, one sum at the rate', () => {
    const rows = [{ shippingCost: D('5'), currency: 'USD' }, syp('280', 'SYP'), syp('70')];
    expect(carrierCostParts(rows)).toEqual({ usd: '5.00', lira: '350.00' });
    expect([costInUsd(carrierCostParts(rows), D('140')), costInUsd(carrierCostParts(rows), null)]).toEqual(['7.50', '5.00']);
    expect(orderCarrierCostTotals(rows, at('140'))).toMatchObject({ usd: '7.50', byCurrency: { USD: '5.00', SYP_NEW: '350.00' }, estimated: false });
    expect(orderCarrierCostTotals(rows, at('140', true)).estimated).toBe(true);
    expect(carrierCostParts([])).toEqual({ usd: null, lira: null });
  });
});
