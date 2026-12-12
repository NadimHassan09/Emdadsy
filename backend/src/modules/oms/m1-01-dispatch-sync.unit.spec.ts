import { OmsOrderStatus, OutboundOrderStatus } from '@prisma/client';

import { OmsOutboundSyncService } from './oms-outbound-sync.service';

jest.mock('../billing/plan/plan-store', () => ({ fixFeeWhenOutboundLeft: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../shipping/carrier-cost.store', () => ({ flagMissingCarrierCost: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../shipping/auto-left-warehouse', () => ({ recordAutoLeftWarehouseInTx: jest.fn().mockResolvedValue('mv-1') }));

import { fixFeeWhenOutboundLeft } from '../billing/plan/plan-store';
import { flagMissingCarrierCost } from '../shipping/carrier-cost.store';
import { recordAutoLeftWarehouseInTx } from '../shipping/auto-left-warehouse';

function setup(omsStatus: OmsOrderStatus, outboundStatus: OutboundOrderStatus) {
  const tx = {
    omsOrder: {
      findFirst: jest.fn().mockResolvedValue({ id: 'oms-1', companyId: 'c1', status: omsStatus, outboundOrderId: 'out-1' }),
      update: jest.fn().mockResolvedValue({}),
    },
    outboundOrder: {
      findUnique: jest.fn().mockResolvedValue({ id: 'out-1', status: outboundStatus, requiresPacking: false }),
    },
    inboundSourceAllocation: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
  };
  const events = { record: jest.fn().mockResolvedValue(undefined) };
  const realtime = { emitOmsOrderEvent: jest.fn() };
  const shippingFees = { syncClientRate: jest.fn().mockResolvedValue(undefined) };
  const svc = new OmsOutboundSyncService({} as never, events as never, {} as never, realtime as never, shippingFees as never);
  return { svc, tx, events, shippingFees };
}

describe('M1-01 (D-127) dispatch goes straight to Out for delivery', () => {
  beforeEach(() => jest.clearAllMocks());

  it('outbound shipped: OMS order becomes out_for_delivery, never shipped, with the dispatch side effects once', async () => {
    const { svc, tx, events, shippingFees } = setup(OmsOrderStatus.ready_to_ship, OutboundOrderStatus.shipped);
    await svc.syncFromOutbound(tx as never, 'out-1', 'user-1');

    expect(tx.omsOrder.update).toHaveBeenCalledTimes(1);
    const data = tx.omsOrder.update.mock.calls[0][0].data;
    expect(data.status).toBe(OmsOrderStatus.out_for_delivery);
    expect(data.outForDeliveryAt).toBeInstanceOf(Date);
    expect(tx.inboundSourceAllocation.updateMany).toHaveBeenCalledTimes(1);
    expect(shippingFees.syncClientRate).toHaveBeenCalledTimes(1);
    expect(shippingFees.syncClientRate).toHaveBeenCalledWith(tx, 'oms-1', { lock: true });
    expect(flagMissingCarrierCost).toHaveBeenCalledTimes(1);
    expect(fixFeeWhenOutboundLeft).toHaveBeenCalledWith(tx, 'out-1');
    // Both tracking panels read the event type 'oms.shipped' as the dispatch time.
    expect(events.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ eventType: 'oms.shipped', payload: expect.objectContaining({ omsStatus: 'out_for_delivery' }) }),
    );
    // Owner 2026-12-12: leaving the warehouse adds the first movement step once.
    expect(recordAutoLeftWarehouseInTx).toHaveBeenCalledTimes(1);
    expect(recordAutoLeftWarehouseInTx).toHaveBeenCalledWith(tx, {
      omsOrderId: 'oms-1',
      companyId: 'c1',
      outboundOrderId: 'out-1',
      actorId: 'user-1',
    });
  });

  it('a second sync (the order is already out_for_delivery) changes nothing and fixes nothing again', async () => {
    const { svc, tx, events, shippingFees } = setup(OmsOrderStatus.out_for_delivery, OutboundOrderStatus.shipped);
    await svc.syncFromOutbound(tx as never, 'out-1', 'user-1');
    expect(tx.omsOrder.update).not.toHaveBeenCalled();
    expect(shippingFees.syncClientRate).not.toHaveBeenCalled();
    expect(flagMissingCarrierCost).not.toHaveBeenCalled();
    expect(events.record).not.toHaveBeenCalled();
    expect(recordAutoLeftWarehouseInTx).not.toHaveBeenCalled();
  });

  it('a leftover legacy shipped row is moved to out_for_delivery without repeating the dispatch side effects', async () => {
    const { svc, tx, shippingFees } = setup(OmsOrderStatus.shipped, OutboundOrderStatus.shipped);
    await svc.syncFromOutbound(tx as never, 'out-1', 'user-1');
    expect(tx.omsOrder.update).toHaveBeenCalledTimes(1);
    const data = tx.omsOrder.update.mock.calls[0][0].data;
    expect(data.status).toBe(OmsOrderStatus.out_for_delivery);
    expect(data.outForDeliveryAt).toBeUndefined();
    expect(shippingFees.syncClientRate).not.toHaveBeenCalled();
    expect(recordAutoLeftWarehouseInTx).not.toHaveBeenCalled();
    expect(flagMissingCarrierCost).not.toHaveBeenCalled();
  });

  it('never regresses: an outbound still in picking does not touch an out_for_delivery order', async () => {
    const { svc, tx } = setup(OmsOrderStatus.out_for_delivery, OutboundOrderStatus.picking);
    await svc.syncFromOutbound(tx as never, 'out-1');
    expect(tx.omsOrder.update).not.toHaveBeenCalled();
  });
});
