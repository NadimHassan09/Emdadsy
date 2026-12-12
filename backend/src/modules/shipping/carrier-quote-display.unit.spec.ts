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
  it('Joud: a 0 saved quote is no quote', async () => {
    const res = await svc(order({ shippingQuotedPrice: 0, shippingQuotedCurrency: 'SYP' })).carrierCostHistoryForOrder('oms-1');
    expect(res).toMatchObject({ carrierQuote: null, carrierQuoteCurrency: null });
  });
  it('the live shipment quote wins over the order quote', async () => {
    const live = { id: 'cs', providerCode: 'SENA_EXPRESS', status: 'created', supersededAt: null, quotedAmount: 3.8, quotedCurrency: 'USD', shippingCost: 3.8, currency: 'USD', costChanges: [] };
    const res = await svc(order({ shippingQuotedPrice: 9, shippingQuotedCurrency: 'USD' }, [live])).carrierCostHistoryForOrder('oms-1');
    expect(res).toMatchObject({ carrierQuote: '3.8', carrierQuoteCurrency: 'USD' });
  });
});
