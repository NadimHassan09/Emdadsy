import { OutboundOrderStatus } from '@prisma/client';

import { ShippingAutoReturnService } from './shipping-auto-return.service';

jest.mock('../cod/cod-lifecycle', () => {
  const actual = jest.requireActual('../cod/cod-lifecycle');
  return { ...actual, invalidateCodInTx: jest.fn().mockResolvedValue({ id: 'cod-1' }) };
});
jest.mock('../oms/oms-outbound-terminal-sync', () => ({ syncOutboundOnOmsTerminal: jest.fn().mockResolvedValue(undefined) }));

function setup(outForDeliveryAt: Date | null) {
  const tx: any = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    omsOrder: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'oms-1',
        orderNumber: 'OMS-1',
        companyId: 'c1',
        status: 'delivered',
        deliveredAt: new Date('2026-12-01T10:00:00Z'),
        outForDeliveryAt,
        outboundOrderId: 'out-1',
        carrierUpdatesDisabledAt: null,
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    codRecord: { findUnique: jest.fn().mockResolvedValue({ status: 'pending' }) },
    outboundOrder: { update: jest.fn().mockResolvedValue({}) },
    omsOrderEvent: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma: any = {
    user: { findFirst: jest.fn().mockResolvedValue({ id: 'admin-1', email: 'a@b.c' }) },
    $transaction: jest.fn((cb: (t: unknown) => unknown) => cb(tx)),
  };
  const realtime = { emitOmsOrderEvent: jest.fn() };
  const svc = new ShippingAutoReturnService(prisma, realtime as never, {} as never, {} as never, {} as never, {} as never);
  return { svc, tx };
}

describe('M1-01 (D-127) carrier delivery correction', () => {
  const at = new Date('2026-12-02T09:00:00Z');
  const dispatched = new Date('2026-11-30T08:00:00Z');

  it('lands on out_for_delivery and never writes deliveryFailedAt, keeping the dispatch time for a failed or in-transit event', async () => {
    const { svc, tx } = setup(dispatched);
    const res = await svc.applyCarrierDeliveryCorrection({
      omsOrderId: 'oms-1',
      awb: 'AWB-1',
      target: 'out_for_delivery',
      carrierStatus: 'delivery_failed',
      eventTimestamp: at,
    });
    expect(res.applied).toBe(true);
    const data = tx.omsOrder.update.mock.calls[0][0].data;
    expect(data.status).toBe('out_for_delivery');
    expect(data.deliveredAt).toBeNull();
    expect(data.outForDeliveryAt).toEqual(dispatched);
    expect('deliveryFailedAt' in data).toBe(false);
    // The outbound order keeps its own status (finance reads shipped as "left the warehouse").
    expect(tx.outboundOrder.update.mock.calls[0][0].data.status).toBeUndefined();
  });

  it('a genuine out-for-delivery event refreshes the dispatch time and the outbound status, as before', async () => {
    const { svc, tx } = setup(dispatched);
    await svc.applyCarrierDeliveryCorrection({
      omsOrderId: 'oms-1',
      awb: 'AWB-1',
      target: 'out_for_delivery',
      carrierOutForDelivery: true,
      carrierStatus: 'out_for_delivery',
      eventTimestamp: at,
    });
    expect(tx.omsOrder.update.mock.calls[0][0].data.outForDeliveryAt).toEqual(at);
    expect(tx.outboundOrder.update.mock.calls[0][0].data.status).toBe(OutboundOrderStatus.out_for_delivery);
  });
});
