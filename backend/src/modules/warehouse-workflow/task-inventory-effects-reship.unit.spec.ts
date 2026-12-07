import { TaskInventoryEffectsService } from './task-inventory-effects.service';

describe('D-138 A2.3: a re-ship dispatch takes no stock', () => {
  const reservation = {
    outboundOrderLineId: 'l1',
    companyId: 'c1',
    productId: 'p1',
    locationId: 'loc1',
    warehouseId: 'w1',
    lotId: null,
    quantity: '1',
  };
  const body = { task_type: 'dispatch', lines: [{ outbound_order_line_id: 'l1', ship_qty: '1' }] } as never;

  function setup() {
    const tx: any = {
      $executeRaw: jest.fn(),
      outboundOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ob1',
          companyId: 'c1',
          orderNumber: 'OB-1',
          carrier: null,
          trackingNumber: null,
          lines: [{ id: 'l1', pickedQuantity: 1, product: { uom: 'piece' } }],
        }),
        update: jest.fn(),
      },
      location: { findMany: jest.fn().mockResolvedValue([]) },
      stockReservation: { updateMany: jest.fn() },
      inboundSourceAllocation: { updateMany: jest.fn() },
    };
    const stock = { decrementShippedWithMeta: jest.fn() };
    const ledger = { dispatchAttempt: jest.fn().mockResolvedValue(0), has: jest.fn().mockResolvedValue(false), appendIfAbsent: jest.fn() };
    const service = new TaskInventoryEffectsService(stock as never, ledger as never, {} as never, { syncFromOutbound: jest.fn() } as never);
    return { tx, stock, ledger, service };
  }

  it('dispatch 1 decrements stock and writes its ledger row', async () => {
    const { tx, stock, ledger, service } = setup();
    await service.applyDispatchShip(tx, 'u1', 'task1', 'ob1', 'c1', [reservation], body);
    expect(stock.decrementShippedWithMeta).toHaveBeenCalledTimes(1);
    expect(ledger.appendIfAbsent).toHaveBeenCalledTimes(1);
    expect(tx.stockReservation.updateMany).toHaveBeenCalled();
  });

  it('dispatch 2 (reship) moves no stock and writes no ledger row, but ships the order', async () => {
    const { tx, stock, ledger, service } = setup();
    await service.applyDispatchShip(tx, 'u1', 'task2', 'ob1', 'c1', [], body, { reship: true });
    expect(stock.decrementShippedWithMeta).not.toHaveBeenCalled();
    expect(ledger.appendIfAbsent).not.toHaveBeenCalled();
    expect(tx.stockReservation.updateMany).not.toHaveBeenCalled();
    expect(tx.outboundOrder.update.mock.calls[0][0].data).toMatchObject({ status: 'shipped' });
  });
});
