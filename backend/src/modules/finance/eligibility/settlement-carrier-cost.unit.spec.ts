import { Prisma } from '@prisma/client';

import { Milestone9EligibilitySource } from './settlement-eligibility.source';

describe('D-138 A2.1: the settlement carrier cost counts every shipment of the order', () => {
  const D = (v: string) => new Prisma.Decimal(v);
  const row = (id: string, outboundOrderId: string, extra: object) => ({
    id, outboundOrderId, providerCode: 'X', status: 'created', supersededAt: null, trackingNumber: null, externalAwb: null,
    shippingCost: null, currency: null, shippingCostEventAt: null, manualCostAmount: null, manualCostCurrency: null,
    costFxRate: null, costFxRateDate: null, costUsd: null, rawResultMeta: null, ...extra,
  });

  it('adds the superseded first carrier (USD) and the active second one (SYP at its rate)', async () => {
    const shipments = [
      row('s1', 'ob1', { supersededAt: new Date(), shippingCost: D('5'), currency: 'USD' }),
      row('s2', 'ob1', { shippingCost: D('20000'), currency: 'SYP', costFxRate: D('10000') }),
      row('s3', 'ob2', { shippingCost: D('3'), currency: 'USD' }),
    ];
    const db: any = { carrierShipment: { findMany: jest.fn().mockResolvedValue(shipments) } };
    const source = Object.create(Milestone9EligibilitySource.prototype) as any;
    const items = [
      { kind: 'oms', sourceId: 'oms1', outboundOrderId: 'ob1' },
      { kind: 'oms', sourceId: 'oms2', outboundOrderId: 'ob2' },
      { kind: 'oms', sourceId: 'oms3', outboundOrderId: 'ob3' },
    ];
    const out: Map<string, { usd: string | null; lira: string | null }> = await source.carrierCosts(db, items);
    expect(out.get('oms1')).toEqual({ usd: '7.00', lira: null });
    expect(out.get('oms2')).toEqual({ usd: '3.00', lira: null });
    expect(out.get('oms3')).toEqual({ usd: null, lira: null });
    expect(db.carrierShipment.findMany.mock.calls[0][0].where).toEqual({ outboundOrderId: { in: ['ob1', 'ob2', 'ob3'] } });
  });
});
