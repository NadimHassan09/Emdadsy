import { scrubInternalKeys } from './client-payload-scrub';

describe('scrubInternalKeys', () => {
  it('removes carrier cost, margin and raw shipment data at any depth', () => {
    const out = scrubInternalKeys({
      orderNumber: 'X',
      carrierCostUsd: '3.5',
      outboundOrder: { id: 'o', carrierShipments: [{ shippingCost: 5, rawResultMeta: { carrierCostUsd: 1 } }] },
      linkedOutboundOrder: { id: 'o', shippingCost: 5, shippingQuotedPrice: 4, status: 'ok' },
      lines: [{ sku: 'A', margin: 2 }],
    });
    const json = JSON.stringify(out);
    expect(json).not.toMatch(/carrierCost|shippingCost|shippingQuoted|margin|rawResultMeta|carrierShipments/i);
    expect(out).toMatchObject({ orderNumber: 'X', linkedOutboundOrder: { id: 'o', status: 'ok' }, lines: [{ sku: 'A' }] });
  });
  it('FIN-0035 the client timeline never shows carrier cost edits, their cost or their rate', () => {
    const out = scrubInternalKeys({
      orderNumber: 'X',
      timeline: [
        { eventType: 'oms.created', payload: { status: 'new' } },
        {
          eventType: 'oms.carrier_cost_adjusted',
          payload: { fxRate: '120', originalAmount: '300.00', newCarrierCostUsd: '2.5', previousCarrierCostUsd: null },
        },
        { eventType: 'shipping_fee.adjusted', payload: { newShippingFee: '8', previousCarrierCostUsd: '1' } },
      ],
    });
    const json = JSON.stringify(out);
    expect(json).not.toMatch(/carrier_?cost|fxRate|originalAmount/i);
    expect((out as { timeline: unknown[] }).timeline).toEqual([
      { eventType: 'oms.created', payload: { status: 'new' } },
      { eventType: 'shipping_fee.adjusted', payload: { newShippingFee: '8' } },
    ]);
  });
  it('keeps Dates and null', () => {
    const d = new Date();
    expect(scrubInternalKeys({ d, n: null }).d).toBe(d);
  });
});
