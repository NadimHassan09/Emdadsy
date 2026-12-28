/**
 * Owner 2026-12-12: the order page's "Carrier quote" is the live shipment's fixed quote; a 0 quote
 * (Delivery Joud has no price API) shows as no quote, never "0 SYP".
 */
import { ShippingFeeService } from './shipping-fee.service';

function order(outbound: Record<string, unknown>, shipments: unknown[] = []) {
  return {
    id: 'oms-1', shippingFee: null, currency: 'USD', clientShippingRateAppliedAt: null, clientShippingRateBreakdown: null,
    outboundOrder: { shippingFee: null, shippingQuotedPrice: null, shippingQuotedCurrency: null, carrierShipments: shipments, ...outbound },
  };
}
const svc = (o: unknown) => new ShippingFeeService({ omsOrder: { findUnique: jest.fn().mockResolvedValue(o) } } as never);

describe('order page carrier quote', () => {
  it.each([['USD', 'USD'], ['SYP_NEW', 'USD'], ['SYP', 'SYP']])('(A6) the shipping fee of an order in %s is an amount in %s', async (currency, expected) => {
    const res = await svc({ ...order({}), shippingFee: 2.5, currency }).carrierCostHistoryForOrder('oms-1');
    expect(res).toMatchObject({ clientShippingRate: '2.5', clientShippingCurrency: expected });
  });
  it('Joud: a 0 saved quote is no quote', async () => {
    const res = await svc(order({ shippingQuotedPrice: 0, shippingQuotedCurrency: 'SYP' })).carrierCostHistoryForOrder('oms-1');
    expect(res).toMatchObject({ carrierQuote: null, carrierQuoteCurrency: null });
  });
  it('the live shipment quote wins over the order quote', async () => {
    const live = { id: 'cs', providerCode: 'SENA_EXPRESS', status: 'created', supersededAt: null, quotedAmount: 3.8, quotedCurrency: 'USD', shippingCost: 3.8, currency: 'USD', costChanges: [] };
    const res = await svc(order({ shippingQuotedPrice: 9, shippingQuotedCurrency: 'USD' }, [live])).carrierCostHistoryForOrder('oms-1');
    expect(res).toMatchObject({ carrierQuote: '3.8', carrierQuoteCurrency: 'USD' });
  });
  it('after the shipment is cancelled the old quote is gone', async () => {
    const cancelled = { id: 'cs', providerCode: 'SENA_EXPRESS', status: 'cancelled', supersededAt: null, quotedAmount: 4.8, quotedCurrency: 'USD', shippingCost: null, currency: 'USD', costChanges: [] };
    const res = await svc(order({ shippingQuotedPrice: 4.8, shippingQuotedCurrency: 'USD' }, [cancelled])).carrierCostHistoryForOrder('oms-1');
    expect(res).toMatchObject({ carrierQuote: null, carrierQuoteCurrency: null });
  });
  it('a new carrier picked after the cancel shows its quote', async () => {
    const cancelled = { id: 'cs', providerCode: 'SENA_EXPRESS', status: 'cancelled', supersededAt: null, quotedAmount: 4.8, quotedCurrency: 'USD', shippingCost: null, currency: 'USD', costChanges: [] };
    const res = await svc(order({ shippingQuotedPrice: 3, shippingQuotedCurrency: 'USD' }, [cancelled])).carrierCostHistoryForOrder('oms-1');
    expect(res).toMatchObject({ carrierQuote: '3', carrierQuoteCurrency: 'USD' });
  });
  it('a re-sent shipment shows the new shipment quote, not the cancelled one', async () => {
    const cancelled = { id: 'c1', providerCode: 'SENA_EXPRESS', status: 'cancelled', supersededAt: new Date(), quotedAmount: 4.8, quotedCurrency: 'USD', shippingCost: null, currency: 'USD', costChanges: [] };
    const live = { ...cancelled, id: 'c2', status: 'created', supersededAt: null, quotedAmount: 5.2 };
    const res = await svc(order({ shippingQuotedPrice: 5.2, shippingQuotedCurrency: 'USD' }, [live, cancelled])).carrierCostHistoryForOrder('oms-1');
    expect(res).toMatchObject({ carrierQuote: '5.2', carrierQuoteCurrency: 'USD' });
  });
});
