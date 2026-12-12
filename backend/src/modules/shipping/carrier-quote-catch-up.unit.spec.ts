/**
 * Owner 2026-12-12: shipments sent before the quote/actual-fee rule showed "Actual carrier cost:
 * Missing" (OMS-2026-00279/00284/00285 on SENA). A one-time catch-up gives each live shipment its
 * first quote and starts the actual fee from it, like a new send. It never touches a shipment that
 * already has a quote, a carrier fee or a manual fee.
 */
import { catchUpShipmentQuotes } from './carrier-cost.store';

function db(rows: unknown[]) {
  const updates: Array<{ where: unknown; data: Record<string, unknown> }> = [];
  const mock: any = {
    carrierShipment: {
      findMany: jest.fn().mockResolvedValue(rows),
      updateMany: jest.fn(async (args: { where: unknown; data: Record<string, unknown> }) => {
        updates.push(args);
        return { count: 1 };
      }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        outboundOrderId: 'out-1', shippingCost: 4.8, currency: 'USD', manualCostAmount: null, manualCostCurrency: null,
        costFxRate: null, costFxRateDate: null, costUsd: null, shippingCostSource: 'quote', quotedAmount: 4.8, quotedCurrency: 'USD',
      }),
      update: jest.fn(),
    },
    carrierCostChange: { create: jest.fn() },
    omsOrder: { findFirst: jest.fn().mockResolvedValue({ id: 'oms-1', companyId: 'c1', orderNumber: 'OMS-1' }) },
    financeMissingValue: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  return { mock, updates };
}

const sena = (over: Record<string, unknown> = {}) => ({
  id: 'cs-1',
  providerCode: 'SENA_EXPRESS',
  rawResultMeta: { delivery_price: { amount: 4.8, currency: 'USD' } },
  outboundOrder: { shippingProviderCode: 'SENA_EXPRESS', shippingQuotedPrice: 4.8, shippingQuotedCurrency: 'USD' },
  ...over,
});

describe('catch-up: old shipments get their quote and a starting actual fee', () => {
  it('only asks for live carrier shipments with no quote, no carrier fee and no manual fee', async () => {
    const { mock } = db([]);
    await catchUpShipmentQuotes(mock);
    const where = mock.carrierShipment.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ supersededAt: null, quotedAmount: null, shippingCost: null, manualCostAmount: null, status: 'created' });
  });

  it('SENA shipment sent before the fix: quote 4.8 USD and actual 4.8 USD', async () => {
    const { mock, updates } = db([sena()]);
    expect(await catchUpShipmentQuotes(mock)).toBe(1);
    expect(updates[0].data).toMatchObject({ quotedAmount: 4.8, quotedCurrency: 'USD', shippingCost: 4.8, currency: 'USD', shippingCostSource: 'quote' });
  });

  it('the outbound quote of another carrier is never used; the booking price is', async () => {
    const { mock, updates } = db([
      sena({ outboundOrder: { shippingProviderCode: 'BABEL_EXPRESS', shippingQuotedPrice: 570, shippingQuotedCurrency: 'SYP_NEW' } }),
    ]);
    await catchUpShipmentQuotes(mock);
    expect(updates[0].data).toMatchObject({ quotedAmount: 4.8, quotedCurrency: 'USD' });
  });

  it('Joud with no price anywhere stays without a quote (nothing written)', async () => {
    const { mock, updates } = db([
      { id: 'cs-j', providerCode: 'DELIVERY_JOUD', rawResultMeta: { 'Delivery cost': 0 }, outboundOrder: { shippingProviderCode: 'DELIVERY_JOUD', shippingQuotedPrice: 0, shippingQuotedCurrency: 'SYP' } },
    ]);
    expect(await catchUpShipmentQuotes(mock)).toBe(0);
    expect(updates).toHaveLength(0);
  });
});
