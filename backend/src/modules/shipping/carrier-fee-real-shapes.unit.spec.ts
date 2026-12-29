/**
 * Owner 2026-12-12: every carrier's fee must be saved with its real value AND currency.
 * Each payload below is the shape the live carrier API returned on 2026-12-12 (test shipments for
 * "Nadim Hassan", cancelled after), trimmed to the fields that matter.
 */
import {
  BABEL_EXPRESS_CODE,
  DELIVERY_JOUD_CODE,
  FATIH_CARGO_CODE,
  SENA_EXPRESS_CODE,
  SILA_SY_CODE,
} from './shipping.constants';
import { decideCarrierCostUpdate, extractVerifiedCarrierCost, planInitialCarrierFee, resolveFeeCurrency } from './carrier-cost.update';
import { effectiveCarrierCost } from '../../common/finance/carrier-cost';

describe('carrier fee: real create / tracking / webhook shapes (2026-12-12)', () => {
  describe('Sena (delivery_price is an object)', () => {
    const price = { amount: 4.8, currency: 'USD' };
    it('reads the create reply and GET /shipments/{n}', () => {
      expect(extractVerifiedCarrierCost(SENA_EXPRESS_CODE, { id: 27, status: 'pending', delivery_price: price }))
        .toEqual({ amount: 4.8, currency: 'USD' });
      expect(extractVerifiedCarrierCost(SENA_EXPRESS_CODE, { data: { shipment: { delivery_price: price } } }))
        .toEqual({ amount: 4.8, currency: 'USD' });
    });
    it('reads a webhook that nests the shipment', () => {
      expect(
        extractVerifiedCarrierCost(SENA_EXPRESS_CODE, {
          event: 'shipment.status.updated',
          shipment: { shipment_number: 'TEST-1', delivery_price: { amount: '5.5', currency: 'syp' } },
        }),
      ).toEqual({ amount: 5.5, currency: 'SYP' });
    });
    it('still reads an older plain number', () => {
      expect(extractVerifiedCarrierCost(SENA_EXPRESS_CODE, { delivery_price: 4.8, currency: 'USD' }))
        .toEqual({ amount: 4.8, currency: 'USD' });
    });
  });

  describe('Sila (fee currency is delivery_fee_currency; currency is the COD currency)', () => {
    it('takes delivery_fee_currency, never the COD currency', () => {
      expect(
        extractVerifiedCarrierCost(SILA_SY_CODE, {
          id: '80e09707', status: 'pending', currency: 'USD', delivery_fee: 22000, delivery_fee_currency: 'SYP',
        }),
      ).toEqual({ amount: 22000, currency: 'SYP' });
      expect(
        extractVerifiedCarrierCost(SILA_SY_CODE, {
          id: '80e09707', currency: 'USD', delivery_fee: 2, delivery_fee_currency: 'USD',
        }),
      ).toEqual({ amount: 2, currency: 'USD' });
    });
    it('reads a webhook that nests the cargo', () => {
      expect(
        extractVerifiedCarrierCost(SILA_SY_CODE, {
          event: 'cargo.status_changed',
          data: { cargo: { delivery_fee: 150, delivery_fee_currency: 'SYP', currency: 'USD' } },
        }),
      ).toEqual({ amount: 150, currency: 'SYP' });
    });
    it('ignores a cancelled cargo whose fee is null', () => {
      expect(
        extractVerifiedCarrierCost(SILA_SY_CODE, { status: 'cancelled', delivery_fee: null, delivery_fee_currency: null }),
      ).toBeNull();
    });
  });

  describe('Fatih (shipping_fee is an object)', () => {
    const fee = { amount: 3, currency: 'USD', paid_by: 'sender', pending_manual_pricing: false };
    it('reads the create reply, GET /shipments/{id} and a webhook', () => {
      expect(extractVerifiedCarrierCost(FATIH_CARGO_CODE, { id: 353460, cod: { amount: 10, currency: 'USD' }, shipping_fee: fee }))
        .toEqual({ amount: 3, currency: 'USD' });
      expect(extractVerifiedCarrierCost(FATIH_CARGO_CODE, { data: { id: 353460, shipping_fee: fee } }))
        .toEqual({ amount: 3, currency: 'USD' });
      expect(
        extractVerifiedCarrierCost(FATIH_CARGO_CODE, {
          type: 'shipment.status_changed',
          data: { shipment: { shipping_fee: { amount: 4, currency: 'USD' } } },
        }),
      ).toEqual({ amount: 4, currency: 'USD' });
    });
    it('does not take a fee that is still waiting for manual pricing', () => {
      expect(
        extractVerifiedCarrierCost(FATIH_CARGO_CODE, {
          shipping_fee: { amount: 0, currency: 'USD', pending_manual_pricing: true },
        }),
      ).toBeNull();
    });
    it('never takes the COD amount as the fee', () => {
      expect(extractVerifiedCarrierCost(FATIH_CARGO_CODE, { cod: { amount: 10, currency: 'USD' } })).toBeNull();
    });
  });

  describe('Joud (no currency; 0 or empty means "not set yet")', () => {
    it('reads delivery_cost from GET order and "Delivery cost" from create, with no currency', () => {
      expect(extractVerifiedCarrierCost(DELIVERY_JOUD_CODE, { id: 27467, state: 'waiting', delivery_cost: 15000, money_collection_cost: 10 }))
        .toEqual({ amount: 15000, currency: null });
      expect(extractVerifiedCarrierCost(DELIVERY_JOUD_CODE, { success: true, id: 27467, 'Delivery cost': '12000' }))
        .toEqual({ amount: 12000, currency: null });
    });
    it('treats the empty / zero values Joud returns before pricing as no fee', () => {
      expect(extractVerifiedCarrierCost(DELIVERY_JOUD_CODE, { id: 27467, delivery_cost: '' })).toBeNull();
      expect(extractVerifiedCarrierCost(DELIVERY_JOUD_CODE, { success: true, 'Delivery cost': 0 })).toBeNull();
    });
    it('never takes the COD (money_collection_cost) as the fee', () => {
      expect(extractVerifiedCarrierCost(DELIVERY_JOUD_CODE, { money_collection_cost: 10 })).toBeNull();
    });
  });

  describe('Babel (no fee in create or tracking replies)', () => {
    it('returns nothing for the real create and tracking replies', () => {
      expect(extractVerifiedCarrierCost(BABEL_EXPRESS_CODE, { status: 'success', awb: '260202469128', partBarcodes: ['PB-1'] }))
        .toBeNull();
      expect(
        extractVerifiedCarrierCost(BABEL_EXPRESS_CODE, {
          status: 'success',
          tracking: { awb: '260202469128', shipmentStatus: { code: 'Created' } },
        }),
      ).toBeNull();
    });
  });
});

describe('fee currency is never guessed as USD', () => {
  it('uses the carrier currency when it sends one', () => {
    expect(resolveFeeCurrency('SYP', { quoteCurrency: 'USD', storedCurrency: 'USD' })).toBe('SYP_NEW');
  });
  it('falls back to the quote currency of the same shipment, then the stored fee currency', () => {
    expect(resolveFeeCurrency(null, { quoteCurrency: 'SYP_NEW', storedCurrency: 'USD' })).toBe('SYP_NEW');
    expect(resolveFeeCurrency(null, { quoteCurrency: null, storedCurrency: 'SYP' })).toBe('SYP_NEW');
  });
  it('stays unknown when nothing says the currency', () => {
    expect(resolveFeeCurrency(null, { quoteCurrency: null, storedCurrency: null })).toBeNull();
  });
  it('shows a fee with no currency as missing, not as dollars', () => {
    const cost = effectiveCarrierCost({ shippingCost: '22000', currency: null } as never);
    expect(cost.usd).toBeNull();
    expect(cost.missing).toBe('no_currency');
  });
});

describe('owner rule 2026-12-12: first quote fixed, actual fee starts equal and follows the carrier', () => {
  it('Babel: quote 570 new SYP (create reply has no price) -> actual 570 new SYP', () => {
    const plan = planInitialCarrierFee({
      providerCode: BABEL_EXPRESS_CODE,
      quote: { amount: 570, currency: 'SYP_NEW' },
      bookingRaw: { status: 'success', awb: '260202469128' },
    });
    expect(plan.quoted).toEqual({ amount: 570, currency: 'SYP_NEW' });
    expect(plan.actual).toEqual({ amount: 570, currency: 'SYP_NEW' });
    expect(plan.changes.map((c) => c.source)).toEqual(['quote']);
  });

  it('Sena: the create reply confirms the quote, so nothing extra is recorded', () => {
    const plan = planInitialCarrierFee({
      providerCode: SENA_EXPRESS_CODE,
      quote: { amount: 4.8, currency: 'usd' },
      bookingRaw: { delivery_price: { amount: 4.8, currency: 'USD' } },
    });
    expect(plan.actual).toEqual({ amount: 4.8, currency: 'USD' });
    expect(plan.changes).toHaveLength(1);
  });

  it('Fatih: a different price in the create reply becomes the actual fee; the quote stays', () => {
    const plan = planInitialCarrierFee({
      providerCode: FATIH_CARGO_CODE,
      quote: { amount: 3, currency: 'USD' },
      bookingRaw: { id: 1, shipping_fee: { amount: 4, currency: 'USD' } },
    });
    expect(plan.quoted).toEqual({ amount: 3, currency: 'USD' });
    expect(plan.actual).toEqual({ amount: 4, currency: 'USD' });
    expect(plan.changes.map((c) => [c.source, c.previous?.amount ?? null, c.next.amount])).toEqual([
      ['quote', null, 3],
      ['booking', 3, 4],
    ]);
  });

  it('no saved quote: the carrier booking price is the quote (Sila)', () => {
    const plan = planInitialCarrierFee({
      providerCode: SILA_SY_CODE,
      quote: null,
      bookingRaw: { delivery_fee: 2, delivery_fee_currency: 'USD', currency: 'USD' },
    });
    expect(plan.quoted).toEqual({ amount: 2, currency: 'USD' });
    expect(plan.actual).toEqual({ amount: 2, currency: 'USD' });
  });

  it('Joud: no price anywhere -> nothing invented (stays missing until edited)', () => {
    const plan = planInitialCarrierFee({
      providerCode: DELIVERY_JOUD_CODE,
      quote: null,
      bookingRaw: { success: true, id: 27467, 'Delivery cost': 0 },
    });
    expect(plan).toEqual({ quoted: null, actual: null, changes: [] });
  });

  it('a saved 0 quote (Joud placeholder) is not a quote', () => {
    expect(planInitialCarrierFee({ providerCode: DELIVERY_JOUD_CODE, quote: { amount: 0, currency: 'SYP' }, bookingRaw: {} }))
      .toEqual({ quoted: null, actual: null, changes: [] });
  });

  it('owner example: Babel $1 quote, then $2, then $3 -> quote stays $1, actual ends $3', () => {
    const plan = planInitialCarrierFee({ providerCode: BABEL_EXPRESS_CODE, quote: { amount: 1, currency: 'USD' }, bookingRaw: {} });
    let stored = { amount: plan.actual!.amount, currency: plan.actual!.currency, eventAt: null as Date | null, appliedEventIds: [] as string[] };
    for (const [n, at] of [[2, '2026-12-12T10:00:00Z'], [3, '2026-12-12T11:00:00Z']] as const) {
      const d = decideCarrierCostUpdate({
        providerCode: BABEL_EXPRESS_CODE,
        raw: { details: { shipping: n, currency: 'USD' } },
        externalEventId: `e${n}`,
        eventAt: new Date(at),
        stored,
      });
      expect(d.action).toBe('applied');
      if (d.action === 'applied') stored = { amount: d.amount, currency: d.currency, eventAt: new Date(at), appliedEventIds: [...stored.appliedEventIds, `e${n}`] };
    }
    expect(plan.quoted).toEqual({ amount: 1, currency: 'USD' });
    expect(stored.amount).toBe(3);
  });

  it('a carrier update with no currency takes the quote currency (Joud priced later)', () => {
    const d = decideCarrierCostUpdate({
      providerCode: DELIVERY_JOUD_CODE,
      raw: { id: 27467, delivery_cost: 15000 },
      externalEventId: null,
      eventAt: new Date('2026-12-12T12:00:00Z'),
      stored: { amount: null, currency: null, quoteCurrency: 'SYP', eventAt: null, appliedEventIds: [] },
    });
    expect(d).toMatchObject({ action: 'applied', amount: 15000, currency: 'SYP_NEW' });
  });
});
