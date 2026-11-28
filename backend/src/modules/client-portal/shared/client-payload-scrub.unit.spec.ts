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
  it('keeps Dates and null', () => {
    const d = new Date();
    expect(scrubInternalKeys({ d, n: null }).d).toBe(d);
  });
});
