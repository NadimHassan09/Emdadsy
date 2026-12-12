/**
 * Owner 2026-12-11, option A: applying a product change to a picked order moves its reservation.
 */
import { Prisma } from '@prisma/client';

jest.mock('../warehouse-workflow/task-allocation.helper', () => ({
  findWarehouseStockFefo: jest.fn(),
  findCompanyStockFefo: jest.fn(),
}));
import { findWarehouseStockFefo } from '../warehouse-workflow/task-allocation.helper';
import { OmsPickedLineEditService } from './oms-picked-line-edit.service';

const d = (v: number) => new Prisma.Decimal(v);
const line = (productId: string, qty: number) => ({
  productId,
  qty: d(qty),
  unitPrice: null,
  lineTotal: null,
  discount: null,
  specificLotId: null,
});

function setup(opts: { snapshot?: boolean } = {}) {
  const calls: string[] = [];
  const snapshotEntries = [
    { outboundOrderLineId: 'l1', companyId: 'co-1', productId: 'p1', locationId: 'loc-a', warehouseId: 'wh-1', lotId: 'lot-1', quantity: '3' },
    { outboundOrderLineId: 'l2', companyId: 'co-1', productId: 'p2', locationId: 'loc-b', warehouseId: 'wh-1', lotId: null, quantity: '2' },
  ];
  const stock = {
    releaseReservedWithMeta: jest.fn(async (_tx, m) => { calls.push(`release ${m.productId} ${m.locationId} ${m.quantity}`); }),
    incrementReservedWithMeta: jest.fn(async (_tx, m) => { calls.push(`reserve ${m.productId} ${m.locationId} ${m.quantity}`); }),
  };
  const tx = {
    $queryRaw: jest.fn(async () => [{ id: 'out-1' }]),
    outboundOrder: {
      findUniqueOrThrow: jest.fn(async () => ({
        id: 'out-1',
        companyId: 'co-1',
        lines: [
          { id: 'l1', productId: 'p1', requestedQuantity: d(3), pickedQuantity: d(3) },
          { id: 'l2', productId: 'p2', requestedQuantity: d(2), pickedQuantity: d(2) },
        ],
      })),
    },
    warehouseTask: {
      findMany: jest.fn(async () =>
        opts.snapshot ? [{ id: 'pick-1', executionState: { reservations: snapshotEntries, note: 'kept' } }] : [],
      ),
      update: jest.fn(async (a) => { calls.push(`task-update ${a.where.id} ${JSON.stringify(a.data.executionState)}`); }),
    },
    stockReservation: {
      findMany: jest.fn(async () => opts.snapshot ? [] : [
        { id: 'r1', outboundOrderLineId: 'l1', productId: 'p1', locationId: 'loc-a', lotId: 'lot-1', quantity: d(3), createdAt: new Date(1), location: { warehouseId: 'wh-1' } },
        { id: 'r2', outboundOrderLineId: 'l2', productId: 'p2', locationId: 'loc-b', lotId: null, quantity: d(2), createdAt: new Date(1), location: { warehouseId: 'wh-1' } },
      ]),
      update: jest.fn(async (a) => { calls.push(`resv-update ${a.where.id} ${JSON.stringify(a.data)}`); }),
      create: jest.fn(async (a) => { calls.push(`resv-create ${a.data.productId} ${a.data.outboundOrderLineId} ${a.data.quantity}`); }),
    },
    outboundOrderLine: {
      deleteMany: jest.fn(async (a) => { calls.push(`line-delete ${a.where.id.in.join(',')}`); }),
      update: jest.fn(async (a) => { calls.push(`line-update ${a.where.id} picked=${a.data.pickedQuantity}`); }),
      create: jest.fn(async (a) => { calls.push(`line-create ${a.data.productId} picked=${a.data.pickedQuantity}`); return { id: 'l-new' }; }),
    },
    product: { findMany: jest.fn(async () => [{ id: 'p1', sku: 'SKU-1', name: 'Widget' }, { id: 'p2', sku: 'SKU-2', name: 'Gadget' }, { id: 'p3', sku: 'SKU-3', name: 'Gizmo' }]) },
    location: { findMany: jest.fn(async () => [{ id: 'loc-a', fullPath: 'WH1/A-01', name: 'A-01', warehouseId: 'wh-1' }, { id: 'loc-b', fullPath: 'WH1/B-01', name: 'B-01', warehouseId: 'wh-1' }, { id: 'loc-c', fullPath: 'WH1/C-01', name: 'C-01', warehouseId: 'wh-1' }]) },
    lot: { findMany: jest.fn(async () => [{ id: 'lot-1', lotNumber: 'L-100', expiryDate: new Date('2027-03-01') }]) },
  };
  return { service: new OmsPickedLineEditService(stock as never), tx, stock, calls };
}

describe('OmsPickedLineEditService.applyInTx', () => {
  beforeEach(() => (findWarehouseStockFefo as jest.Mock).mockReset());

  it('fewer units, a removed product and a new product: stock and lines follow, with instructions', async () => {
    const { service, tx, calls } = setup();
    (findWarehouseStockFefo as jest.Mock).mockResolvedValue([
      { id: 's', productId: 'p3', locationId: 'loc-c', warehouseId: 'wh-1', lotId: null, quantityAvailable: d(9) },
    ]);
    const out = await service.applyInTx(tx as never, 'out-1', [line('p1', 1), line('p3', 2)]);
    expect(findWarehouseStockFefo).toHaveBeenCalledWith(tx, 'co-1', 'wh-1', 'p3', null);
    expect(calls).toEqual([
      'release p1 loc-a 2',
      'release p2 loc-b 2',
      'reserve p3 loc-c 2',
      'line-delete l2',
      'line-update l1 picked=1',
      'line-create p3 picked=2',
      'resv-update r1 {"quantity":"1"}',
      'resv-update r2 {"status":"released"}',
      'resv-create p3 l-new 2',
    ]);
    expect(out.changed).toBe(true);
    expect(out.instructions).toEqual([
      { action: 'take', productId: 'p3', sku: 'SKU-3', productName: 'Gizmo', quantity: '2', location: 'WH1/C-01', lot: null, expiry: null },
      { action: 'put_back', productId: 'p1', sku: 'SKU-1', productName: 'Widget', quantity: '2', location: 'WH1/A-01', lot: 'L-100', expiry: '2027-03-01' },
      { action: 'put_back', productId: 'p2', sku: 'SKU-2', productName: 'Gadget', quantity: '2', location: 'WH1/B-01', lot: null, expiry: null },
    ]);
  });

  it('picked without reservation rows: the pick task snapshot (what dispatch ships) follows the change', async () => {
    const { service, tx, calls } = setup({ snapshot: true });
    (findWarehouseStockFefo as jest.Mock).mockResolvedValue([
      { id: 's', productId: 'p3', locationId: 'loc-c', warehouseId: 'wh-1', lotId: null, quantityAvailable: d(9) },
    ]);
    await service.applyInTx(tx as never, 'out-1', [line('p1', 1), line('p3', 2)]);
    const taskUpdate = calls.find((c) => c.startsWith('task-update pick-1'));
    expect(taskUpdate).toBeDefined();
    const state = JSON.parse(taskUpdate!.slice('task-update pick-1 '.length));
    expect(state.note).toBe('kept');
    expect(state.reservations).toEqual([
      { outboundOrderLineId: 'l1', companyId: 'co-1', productId: 'p1', locationId: 'loc-a', warehouseId: 'wh-1', lotId: 'lot-1', quantity: '1' },
      { outboundOrderLineId: 'l-new', companyId: 'co-1', productId: 'p3', locationId: 'loc-c', warehouseId: 'wh-1', lotId: null, quantity: '2' },
    ]);
    // No reservation rows existed, so none are written.
    expect(calls.some((c) => c.startsWith('resv-'))).toBe(false);
    expect(calls).toEqual(expect.arrayContaining(['release p1 loc-a 2', 'release p2 loc-b 2', 'reserve p3 loc-c 2']));
  });

  it('not enough stock: 409 with the product, and nothing is written', async () => {
    const { service, tx, stock, calls } = setup();
    (findWarehouseStockFefo as jest.Mock).mockResolvedValue([
      { id: 's', productId: 'p1', locationId: 'loc-a', warehouseId: 'wh-1', lotId: 'lot-1', quantityAvailable: d(1) },
    ]);
    await expect(service.applyInTx(tx as never, 'out-1', [line('p1', 10), line('p2', 2)])).rejects.toMatchObject({
      status: 409,
      response: { message: expect.stringContaining('SKU-1 - Widget (needs 6 more, free 1)') },
    });
    expect(stock.releaseReservedWithMeta).not.toHaveBeenCalled();
    expect(stock.incrementReservedWithMeta).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('preview gives the same instructions and writes nothing', async () => {
    const { service, tx, calls } = setup();
    const out = await service.preview(tx as never, 'out-1', [line('p1', 2), line('p2', 2)]);
    expect(out.instructions).toEqual([
      { action: 'put_back', productId: 'p1', sku: 'SKU-1', productName: 'Widget', quantity: '1', location: 'WH1/A-01', lot: 'L-100', expiry: '2027-03-01' },
    ]);
    expect(out.shortages).toEqual([]);
    expect(calls).toEqual([]);
  });
});
