import { OmsOrderStatus, OmsReturnStatus, OutboundOrderStatus } from '@prisma/client';

import { ShippingAutoReturnService, resolveStatusBeforeReturn } from './shipping-auto-return.service';

const rollBack = jest.fn();
const reactivate = jest.fn();
jest.mock('../cod/cod-lifecycle', () => ({
  ...jest.requireActual('../cod/cod-lifecycle'),
  rollBackReturnCodInTx: (...args: unknown[]) => rollBack(...args),
  reactivateCodInTx: (...args: unknown[]) => reactivate(...args),
}));

describe('D-138 A1: undo a confirmed return', () => {
  let prisma: any;
  let service: ShippingAutoReturnService;
  const admin = { id: 'u1', role: 'super_admin' } as never;
  let previousStatus: string | undefined;

  beforeEach(() => {
    rollBack.mockReset();
    reactivate.mockReset();
    previousStatus = 'out_for_delivery';
    prisma = {
      omsReturn: {
        findFirst: jest.fn().mockResolvedValue({ id: 'ret-1', status: OmsReturnStatus.completed }),
        update: jest.fn(),
      },
      inventoryLedger: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
      omsOrder: {
        findUnique: jest.fn().mockResolvedValue({ id: 'o1', companyId: 'c1', outboundOrder: { id: 'ob1' } }),
        update: jest.fn(),
      },
      outboundOrder: { update: jest.fn() },
      omsOrderEvent: {
        findFirst: jest.fn().mockImplementation(async () => (previousStatus ? { payload: { previousStatus } } : null)),
        create: jest.fn(),
      },
      $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(prisma)),
    };
    service = new ShippingAutoReturnService(prisma, { emitOmsOrderEvent: jest.fn() } as never, {} as never, {} as never, {} as never, {} as never);
  });

  it('restores the status before the return and puts the outbound back to Shipped, not Ready to Ship', async () => {
    const res = await service.undoConfirmedReturn(admin, 'o1');
    expect(res.orderStatus).toBe(OmsOrderStatus.out_for_delivery);
    expect(prisma.omsOrder.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: { status: OmsOrderStatus.out_for_delivery, returnedAt: null },
    });
    expect(prisma.outboundOrder.update).toHaveBeenCalledWith({
      where: { id: 'ob1' },
      data: { status: OutboundOrderStatus.shipped, returnedAt: null },
    });
  });

  it('never touches the carrier fields', async () => {
    await service.undoConfirmedReturn(admin, 'o1');
    const orderData = prisma.omsOrder.update.mock.calls[0][0].data;
    const outboundData = prisma.outboundOrder.update.mock.calls[0][0].data;
    for (const key of ['carrier', 'shippingProviderCode', 'trackingNumber', 'shippingServiceId']) {
      expect(orderData).not.toHaveProperty(key);
      expect(outboundData).not.toHaveProperty(key);
    }
  });

  it('rolls the COD back through the FIN-0048 function in the same transaction', async () => {
    await service.undoConfirmedReturn(admin, 'o1');
    expect(rollBack).toHaveBeenCalledTimes(1);
    expect(rollBack.mock.calls[0][0]).toBe(prisma);
    expect(rollBack.mock.calls[0][1]).toMatchObject({ omsReturnId: 'ret-1', omsOrderId: 'o1', actor: admin });
  });

  it('a COD that cannot be rolled back stops the whole undo', async () => {
    rollBack.mockRejectedValueOnce(new Error('COD is locked'));
    await expect(service.undoConfirmedReturn(admin, 'o1')).rejects.toThrow('COD is locked');
  });

  it('falls back to Out for delivery when no status was recorded', async () => {
    previousStatus = undefined;
    const res = await service.undoConfirmedReturn(admin, 'o1');
    expect(res.orderStatus).toBe(OmsOrderStatus.out_for_delivery);
  });

  it('an order Delivered before the return goes back to Delivered, outbound Delivered, COD reactivated after the rollback', async () => {
    previousStatus = 'delivered';
    const order: string[] = [];
    rollBack.mockImplementation(async () => order.push('rollBack'));
    reactivate.mockImplementation(async () => order.push('reactivate'));
    const res = await service.undoConfirmedReturn(admin, 'o1');
    expect(res.orderStatus).toBe(OmsOrderStatus.delivered);
    expect(prisma.omsOrder.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: { status: OmsOrderStatus.delivered, returnedAt: null },
    });
    expect(prisma.outboundOrder.update).toHaveBeenCalledWith({
      where: { id: 'ob1' },
      data: { status: OutboundOrderStatus.delivered, returnedAt: null },
    });
    expect(reactivate).toHaveBeenCalledTimes(1);
    expect(reactivate.mock.calls[0][0]).toBe(prisma);
    expect(reactivate.mock.calls[0][1]).toMatchObject({ omsOrderId: 'o1', actor: admin });
    expect(order).toEqual(['rollBack', 'reactivate']);
  });

  it('an order not delivered before the return keeps its COD invalidated (no reactivation)', async () => {
    await service.undoConfirmedReturn(admin, 'o1');
    expect(reactivate).not.toHaveBeenCalled();
  });

  it('only a super admin may undo', async () => {
    await expect(service.undoConfirmedReturn({ id: 'u2', role: 'wh_manager' } as never, 'o1')).rejects.toThrow('super admin');
  });
});

describe('D-138 A1: resolveStatusBeforeReturn', () => {
  const tx = (payload: unknown) => ({ omsOrderEvent: { findFirst: jest.fn().mockResolvedValue(payload === null ? null : { payload }) } }) as never;

  it.each([
    [{ previousStatus: 'delivered' }, OmsOrderStatus.delivered],
    [{ previousStatus: 'out_for_delivery' }, OmsOrderStatus.out_for_delivery],
    [{ previousStatus: 'shipped' }, OmsOrderStatus.out_for_delivery],
    [{ previousStatus: 'failed_delivery' }, OmsOrderStatus.out_for_delivery],
    [{ previousStatus: 'ready_to_ship' }, OmsOrderStatus.out_for_delivery],
    [{ previousStatus: 'nonsense' }, OmsOrderStatus.out_for_delivery],
    [{}, OmsOrderStatus.out_for_delivery],
    [null, OmsOrderStatus.out_for_delivery],
  ])('%j gives %s', async (payload, expected) => {
    expect(await resolveStatusBeforeReturn(tx(payload), 'o1')).toBe(expected);
  });
});
