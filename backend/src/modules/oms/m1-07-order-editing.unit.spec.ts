import { OmsOrderStatus, OmsPaymentMethod, Prisma } from '@prisma/client';

jest.mock('../../common/finance/finance-audit', () => ({
  ...jest.requireActual('../../common/finance/finance-audit'),
  recordFinanceAudit: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../finance/missing-values/missing-values.service', () => ({
  ...jest.requireActual('../finance/missing-values/missing-values.service'),
  resolveOpenMissingValue: jest.fn().mockResolvedValue(undefined),
}));
// D-151: the money side has its own specs and the d151 database suite.
jest.mock('../settlements/order-edit-money', () => ({
  applyOrderEditMoney: jest.fn().mockResolvedValue({ state: 'none', settlementNumber: null, nextSettlementAmount: null, draftNumber: null }),
  lockSettlementOfOrder: jest.fn().mockResolvedValue(undefined),
  orderMoneyState: jest.fn(),
}));
import { recordFinanceAudit } from '../../common/finance/finance-audit';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { ClientOmsOrdersService } from '../client-portal/oms/client-oms-orders.service';
import {
  CLIENT_EDITABLE_OMS_STATUSES,
  clientLockMessage,
} from '../client-portal/oms/client-oms-order-lock';
import {
  MSG_CARRIER_AFTER_HANDOVER,
  MSG_LINES_COD_FIXED,
  MSG_LINES_LEFT_WAREHOUSE,
  MSG_LINES_PICKING_STARTED,
  carrierChangeDecision,
  changedOrderFieldNames,
  lineEditBlock,
  staffLineStage,
  resolveCodAmountAfterEdit,
} from './oms-order-edit-rules';
import { applyOrderEditMoney } from '../settlements/order-edit-money';
import { OmsOrdersService, isEditedByClient } from './oms-orders.service';

/**
 * M1-07 (D-131; REMAINING-WORK-AGREED.md section 8): order editing and carrier change, the safe parts.
 *   U1 client lock           U2 client edit keeps the status and is logged (names only)
 *   U3 admin line edit rule  U4 COD recalculated, or kept when typed by hand
 *   U5 carrier change only before the carrier has the parcel
 * No database, no carrier: the stock helpers and the carrier cancel are mocks.
 */
describe('M1-07 order editing and carrier change', () => {
  const admin: AuthPrincipal = {
    id: 'user-admin-1',
    companyId: 'co-1',
    role: 'super_admin',
    email: 'admin@emdad.test',
    tenantScope: 'restricted',
    authorizedCompanyIds: ['co-1'],
  };
  const client: AuthPrincipal = { ...admin, id: 'user-client-1', role: 'client_admin' as never };

  // ---------------------------------------------------------------- U1
  describe('U1 client lock', () => {
    it('M1-07 U1 the client may edit in draft, waiting_for_confirmation and confirmed_waiting_for_admin_approval', () => {
      for (const s of ['draft', 'waiting_for_confirmation', 'confirmed_waiting_for_admin_approval']) {
        expect(CLIENT_EDITABLE_OMS_STATUSES.has(s)).toBe(true);
      }
    });

    it('M1-07 U1 approved, ready_to_ship and later are refused', () => {
      for (const s of [
        'pending_approval',
        'approved',
        'processing',
        'picking',
        'packing',
        'ready_to_ship',
        'out_for_delivery',
        'delivered',
        'returned',
        'cancelled',
      ]) {
        expect(CLIENT_EDITABLE_OMS_STATUSES.has(s)).toBe(false);
      }
      expect(clientLockMessage('approved')).toMatch(/no longer be edited/);
    });

    it('M1-07 U1 the client service refuses an approved order and lets a confirmed-waiting one through', async () => {
      const update = jest.fn().mockResolvedValue({ id: 'o1', lines: [] });
      const findById = jest.fn();
      const svc = new ClientOmsOrdersService(
        {} as never,
        { findById, update } as never,
        { syncCompanyOrders: jest.fn() } as never,
      );
      const principal = { id: 'c1', companyId: 'co-1', role: 'client_admin' } as never;

      findById.mockResolvedValueOnce({ id: 'o1', status: 'approved' });
      await expect(svc.updateEditable(principal, 'o1', { notes: 'x' })).rejects.toThrow(/no longer be edited/);
      expect(update).not.toHaveBeenCalled();

      findById.mockResolvedValueOnce({ id: 'o1', status: 'confirmed_waiting_for_admin_approval' });
      await svc.updateEditable(principal, 'o1', { notes: 'x' });
      expect(update).toHaveBeenCalledTimes(1);
      expect(update.mock.calls[0][3]).toEqual({ clientEdit: true });
    });
  });

  // ---------------------------------------------------------------- service fixture
  function makeExisting(overrides: Record<string, unknown> = {}) {
    return {
      id: 'oms-1',
      companyId: 'co-1',
      orderNumber: 'ORD-1',
      status: OmsOrderStatus.processing,
      outboundOrderId: 'out-1',
      outboundOrder: { id: 'out-1', status: 'allocated', pickingStartedAt: null, shippedAt: null, carrierShipments: [] },
      recipientName: 'Sami',
      recipientPhone: '0944123456',
      city: 'Damascus',
      district: 'Damascus',
      addressLine1: 'Rawda',
      addressLine2: null,
      destinationAddress: 'Rawda, Damascus',
      requiredShipDate: new Date('2030-01-01'),
      paymentMethod: OmsPaymentMethod.COD,
      subtotal: new Prisma.Decimal(1000),
      shippingFee: null,
      codAmount: new Prisma.Decimal(1000),
      codAmountManual: false,
      codStatus: null,
      notes: null,
      needsInformation: false,
      shippingMethod: null,
      lines: [
        {
          id: 'line-1',
          productId: 'prod-1',
          requestedQuantity: new Prisma.Decimal(2),
          unitPrice: new Prisma.Decimal(500),
          lineTotal: new Prisma.Decimal(1000),
          discountAmount: null,
          specificLotId: null,
          product: { id: 'prod-1', weightKg: new Prisma.Decimal(1), volumeCbm: new Prisma.Decimal(0.01) },
        },
      ],
      ...overrides,
    };
  }

  function build(existing: ReturnType<typeof makeExisting>, opts: { codRecord?: boolean } = {}) {
    const calls: string[] = [];
    const txUpdate = jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ ...existing, ...data }));
    const events = { record: jest.fn().mockResolvedValue(undefined) };
    const allocation = {
      isEnabled: jest.fn().mockReturnValue(true),
      releaseAllocation: jest.fn().mockImplementation(async () => void calls.push('release')),
      allocateOrder: jest.fn().mockImplementation(async () => void calls.push('allocate')),
    };
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      $queryRaw: jest.fn().mockResolvedValue([]),
      omsReturnLine: { groupBy: jest.fn().mockResolvedValue([]) },
      omsOrder: {
        findUniqueOrThrow: jest.fn().mockImplementation(() => Promise.resolve(existing)),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockImplementation(({ select }: any) =>
          Promise.resolve(
            select?.codRecord
              ? {
                  status: existing.status,
                  outboundOrder: existing.outboundOrder,
                  codRecord: opts.codRecord ? { id: 'cod-1' } : null,
                }
              : existing,
          ),
        ),
        update: txUpdate,
      },
      omsOrderLine: {
        update: jest.fn().mockResolvedValue({}),
        create: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      outboundOrder: { update: jest.fn().mockResolvedValue({}) },
      outboundOrderLine: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'oline-1', productId: 'prod-1', requestedQuantity: new Prisma.Decimal(2), specificLotId: null, lineNumber: 1 },
        ]),
        update: jest.fn().mockResolvedValue({}),
        create: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      currentStock: {
        groupBy: jest.fn().mockResolvedValue([{ productId: 'prod-1', _sum: { quantityAvailable: new Prisma.Decimal(10) } }]),
      },
      product: { findMany: jest.fn().mockResolvedValue([{ id: 'prod-1', sku: 'SKU-1', name: 'Widget' }]) },
      omsOrderEvent: { create: jest.fn() },
    };
    const prisma = {
      codRecord: { findUnique: jest.fn().mockResolvedValue(opts.codRecord ? { id: 'cod-1' } : null) },
      carrierShipment: { findMany: jest.fn().mockResolvedValue([]) },
      product: {
        findMany: jest.fn().mockImplementation(({ where }: any) =>
          Promise.resolve(
            (where?.id?.in ?? []).map((id: string) => ({
              id,
              companyId: 'co-1',
              status: 'active',
              uom: 'piece',
              sku: `SKU-${id}`,
              weightKg: 1,
              lengthCm: 10,
              widthCm: 8,
              heightCm: 4,
              volumeCbm: 0.01,
            })),
          ),
        ),
      },
      omsOrder: { findUnique: jest.fn().mockResolvedValue(existing) },
      $transaction: jest.fn().mockImplementation(async (cb: any) => cb(tx)),
    };
    const service: any = Object.create(OmsOrdersService.prototype);
    Object.assign(service, {
      prisma,
      companyAccess: { validateResourceOwnership: jest.fn() },
      geo: {},
      allocation,
      events,
      realtime: { emitInventoryChanged: jest.fn() },
      shipping: { assertLiveCarrierSelection: jest.fn().mockResolvedValue(undefined) },
      shippingTracking: {
        cancelCarrierShipmentForOrder: jest.fn().mockResolvedValue({ success: true, status: 'cancelled' }),
      },
      shippingFees: { syncClientRate: jest.fn().mockResolvedValue({ applied: false, reason: 'already_applied' }) },
      emitOms: jest.fn(),
      audit: { logTx: jest.fn().mockResolvedValue(undefined), fromPrincipal: jest.fn((_u: unknown, i: unknown) => i) },
      cod: { generateForDeliveredOrder: jest.fn() },
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
      pickedEdit: {
        syncWaitingPickTasks: jest.fn().mockResolvedValue(undefined),
        hasTakenStock: jest.fn().mockResolvedValue(true),
        writeOutboundLines: jest.fn().mockImplementation(async () => void calls.push('lines-only')),
        applySentInTx: jest.fn().mockImplementation(async () => {
          calls.push('sent-edit');
          return { changed: true, instructions: [] };
        }),
        applyInTx: jest.fn().mockImplementation(async () => {
          calls.push('picked-edit');
          return {
            changed: true,
            instructions: [{ action: 'take', productId: 'prod-1', sku: 'SKU-1', productName: 'Widget', quantity: '1', location: 'A-01', lot: null, expiry: null }],
          };
        }),
      },
    });
    // resolveOrder is covered elsewhere; the order is handed back as loaded.
    service.resolveOrder = jest.fn().mockResolvedValue(existing);
    return { service, tx, txUpdate, events, allocation, prisma, calls };
  }

  // ---------------------------------------------------------------- U2
  describe('U2 client edit in confirmed_waiting_for_admin_approval', () => {
    it('M1-07 U2 keeps the status and logs order.client_edited with field names only', async () => {
      const existing = makeExisting({
        status: OmsOrderStatus.confirmed_waiting_for_admin_approval,
        outboundOrderId: null,
        outboundOrder: null,
      });
      const { service, txUpdate, events } = build(existing);
      const secretNote = 'call-me-at-the-back-door-7788';

      await service.update('oms-1', client, { notes: secretNote }, { clientEdit: true });

      const data = txUpdate.mock.calls[0][0].data;
      expect(data.status).toBeUndefined();
      const clientEdited = events.record.mock.calls.map((c: any[]) => c[1]).find((e: any) => e.eventType === 'order.client_edited');
      expect(clientEdited).toBeDefined();
      expect(clientEdited.payload.fields).toEqual(['notes']);
      // No personal value in the log.
      expect(JSON.stringify(events.record.mock.calls)).not.toContain(secretNote);
    });

    it('M1-07 U2 an edit in an earlier status is not logged as a client edit', async () => {
      const existing = makeExisting({ status: OmsOrderStatus.waiting_for_confirmation, outboundOrderId: null, outboundOrder: null });
      const { service, events } = build(existing);
      await service.update('oms-1', client, { notes: 'x' }, { clientEdit: true });
      expect(events.record.mock.calls.map((c: any[]) => c[1].eventType)).not.toContain('order.client_edited');
    });

    it('M1-07 U2 the admin mark is derived from the history and clears once approved', () => {
      const events = [{ eventType: 'order.updated' }, { eventType: 'order.client_edited' }];
      expect(isEditedByClient('confirmed_waiting_for_admin_approval', events)).toBe(true);
      expect(isEditedByClient('processing', events)).toBe(false);
      expect(isEditedByClient('confirmed_waiting_for_admin_approval', [{ eventType: 'order.updated' }])).toBe(false);
    });

    it('M1-07 U2 changed field names ignore values that did not change', () => {
      expect(changedOrderFieldNames({ notes: 'a', city: 'X' }, { notes: 'a', city: 'Y', recipientName: undefined })).toEqual(['city']);
    });

    it('M1-07 U2 a client may not type the COD amount', async () => {
      const existing = makeExisting({ status: OmsOrderStatus.confirmed_waiting_for_admin_approval, outboundOrderId: null, outboundOrder: null });
      const { service } = build(existing);
      await expect(service.update('oms-1', client, { codAmount: 5 }, { clientEdit: true })).rejects.toThrow(/staff/);
    });
  });

  // ---------------------------------------------------------------- U3
  describe('U3 admin product and quantity edit', () => {
    const newLines = [{ productId: 'prod-1', requestedQuantity: 3 }];

    // D-151 (owner 2026-12-20): staff may change products in any status. The client rule
    // (MSG_LINES_PICKING_STARTED) is unchanged.
    it('(D-151) staff may change products while the pick runs; the reservation moves', async () => {
      const existing = makeExisting({
        status: OmsOrderStatus.picking,
        outboundOrder: { id: 'out-1', status: 'picking', pickingStartedAt: new Date(), shippedAt: null, carrierShipments: [] },
      });
      const { service, allocation, calls } = build(existing);
      await service.update('oms-1', admin, { lines: newLines });
      expect(calls).toEqual(['picked-edit']);
      expect(allocation.releaseAllocation).not.toHaveBeenCalled();
      expect(MSG_LINES_PICKING_STARTED).toBe('Products and quantities can no longer be changed: picking has started.');
    });

    it('owner 2026-12-11: an admin may change products of a picked order; the reservation moves, staff get instructions', async () => {
      const existing = makeExisting({
        status: OmsOrderStatus.ready_to_ship,
        outboundOrder: { id: 'out-1', status: 'waiting_for_shipping_method', pickingStartedAt: new Date(), shippedAt: null, carrierShipments: [] },
      });
      const { service, calls, allocation } = build(existing);
      const out = await service.update('oms-1', admin, { lines: newLines });
      expect(calls).toEqual(['picked-edit']);
      expect(allocation.releaseAllocation).not.toHaveBeenCalled();
      expect(out.stockInstructions).toEqual([expect.objectContaining({ action: 'take', location: 'A-01' })]);
    });

    it('(D-151) a sent carrier shipment no longer blocks a product change; nothing is sent to the carrier', async () => {
      const existing = makeExisting({
        status: OmsOrderStatus.ready_to_ship,
        outboundOrder: {
          id: 'out-1', status: 'ready_to_ship', pickingStartedAt: new Date(), shippedAt: null,
          carrierShipments: [{ id: 'cs-1', status: 'created', supersededAt: null, trackingNumber: 'T1', externalAwb: 'AWB1', providerCode: 'sila' }],
        },
      });
      const { service, calls } = build(existing);
      await service.update('oms-1', admin, { lines: newLines });
      expect(calls).toEqual(['picked-edit']);
      expect(service.shipping.assertLiveCarrierSelection).not.toHaveBeenCalled();
      expect(service.shippingTracking.cancelCarrierShipmentForOrder).not.toHaveBeenCalled();
    });

    it('owner 2026-12-11: a client still may not change products after picking started', async () => {
      const existing = makeExisting({
        status: OmsOrderStatus.ready_to_ship,
        outboundOrder: { id: 'out-1', status: 'waiting_for_shipping_method', pickingStartedAt: new Date(), shippedAt: null, carrierShipments: [] },
      });
      const { service, calls } = build(existing);
      await expect(service.update('oms-1', client, { lines: newLines }, { clientEdit: true })).rejects.toThrow();
      expect(calls).toEqual([]);
    });

    it('(D-151) after the order left the warehouse staff may change products; a client may not', async () => {
      const existing = makeExisting({
        status: OmsOrderStatus.out_for_delivery,
        outboundOrder: { id: 'out-1', status: 'shipped', pickingStartedAt: new Date(), shippedAt: new Date(), carrierShipments: [] },
      });
      const staffRun = build(existing);
      await staffRun.service.update('oms-1', admin, { lines: newLines });
      expect(staffRun.calls).toEqual(['sent-edit']);
      const clientRun = build(existing);
      await expect(clientRun.service.update('oms-1', client, { lines: newLines }, { clientEdit: true })).rejects.toMatchObject({
        status: 409,
        response: { message: MSG_LINES_LEFT_WAREHOUSE },
      });
      expect(MSG_LINES_LEFT_WAREHOUSE).toBe(
        'Products and quantities can no longer be changed: the order left the warehouse. Use the audited COD correction.',
      );
      expect(clientRun.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('(D-151) a COD record refuses a client product edit only', async () => {
      const { service } = build(makeExisting(), { codRecord: true });
      await expect(service.update('oms-1', client, { lines: newLines }, { clientEdit: true })).rejects.toMatchObject({
        response: { message: MSG_LINES_COD_FIXED },
      });
      await service.update('oms-1', admin, { lines: newLines });
      expect(applyOrderEditMoney).toHaveBeenCalledWith(
        expect.anything(),
        admin,
        expect.objectContaining({ cod: { before: new Prisma.Decimal(1000), after: new Prisma.Decimal(1500) } }),
      );
    });

    it('(D-151) the details of an order that left the warehouse: staff yes, client no', async () => {
      const existing = makeExisting({
        status: OmsOrderStatus.out_for_delivery,
        outboundOrder: { id: 'out-1', status: 'out_for_delivery', pickingStartedAt: new Date(), shippedAt: new Date(), carrierShipments: [] },
      });
      const { service, txUpdate } = build(existing);
      await service.update('oms-1', admin, { notes: 'x' });
      expect(txUpdate.mock.calls[0][0].data.notes).toBe('x');
      expect(service.shippingFees.syncClientRate).not.toHaveBeenCalled();
      await expect(service.update('oms-1', client, { notes: 'y' }, { clientEdit: true })).rejects.toMatchObject({ status: 409 });
    });

    it('M1-07 U3 a patch that only sets the shipping fee (the existing "Specify shipping fee" path) is not a details edit', async () => {
      const existing = makeExisting({
        status: OmsOrderStatus.delivered,
        outboundOrder: { id: 'out-1', status: 'delivered', pickingStartedAt: new Date(), shippedAt: new Date(), carrierShipments: [] },
      });
      const { service, txUpdate } = build(existing);
      await service.update('oms-1', admin, { shippingFee: 5 });
      // One order write with the new fee; owner 2026-12-12: plus one write that fixes it as a manual fee.
      expect(txUpdate).toHaveBeenCalledTimes(2);
      expect(txUpdate.mock.calls[0][0].data.shippingFee.toString()).toBe('5');
      expect(txUpdate.mock.calls[1][0].data.clientShippingRateBreakdown).toMatchObject({ manualOverride: true, newFee: '5' });
    });

    it('M1-07 U3 allowed before picking: the reservation is released then re-made in the same transaction', async () => {
      const { service, tx, calls, prisma } = build(makeExisting());
      await service.update('oms-1', admin, { lines: newLines });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(calls).toEqual(['release', 'allocate']);
      expect(tx.omsOrderLine.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'line-1' }, data: expect.objectContaining({ requestedQuantity: new Prisma.Decimal(3) }) }),
      );
      expect(tx.outboundOrderLine.update).toHaveBeenCalledTimes(1);
    });

    it('M1-07 U3 a stock shortage is a 409 with the product names, before any new reservation', async () => {
      const { service, tx, calls } = build(makeExisting());
      tx.currentStock.groupBy.mockResolvedValue([{ productId: 'prod-1', _sum: { quantityAvailable: new Prisma.Decimal(1) } }]);
      await expect(service.update('oms-1', admin, { lines: newLines })).rejects.toMatchObject({
        status: 409,
        response: { message: expect.stringContaining('SKU-1 - Widget') },
      });
      expect(calls).not.toContain('allocate');
    });

    it('M1-07 U3 the rule table: before picking is editable, never after leaving', () => {
      expect(lineEditBlock({ omsStatus: 'waiting_for_confirmation' })).toBeNull();
      expect(lineEditBlock({ omsStatus: 'processing', outboundStatus: 'allocated' })).toBeNull();
      expect(lineEditBlock({ omsStatus: 'processing', outboundStatus: 'picking' })?.code).toBe('picking_started');
      expect(lineEditBlock({ omsStatus: 'ready_to_ship', outboundStatus: 'ready_to_ship' })?.code).toBe('picking_started');
      expect(lineEditBlock({ omsStatus: 'delivered', outboundStatus: 'delivered' })?.code).toBe('left_warehouse');
      expect(lineEditBlock({ omsStatus: 'processing', outboundStatus: 'shipped' })?.code).toBe('left_warehouse');
    });
  });

  // ---------------------------------------------------------------- U4
  describe('U4 COD amount', () => {
    const newLines = [{ productId: 'prod-1', requestedQuantity: 3 }];

    it('M1-07 U4 COD is recalculated from the new lines', async () => {
      const { service, txUpdate } = build(makeExisting());
      const result = await service.update('oms-1', admin, { lines: newLines });
      const data = txUpdate.mock.calls[0][0].data;
      expect(data.codAmount.toString()).toBe('1500');
      expect(data.codAmountManual).toBe(false);
      expect(data.subtotal.toString()).toBe('1500');
      expect(result.codKeptManual).toBeUndefined();
    });

    it('owner 2026-12-12: a staff product change brings an old hand-typed COD back to the products total', async () => {
      const { service, txUpdate } = build(makeExisting({ codAmount: new Prisma.Decimal(777), codAmountManual: true }));
      const result = await service.update('oms-1', admin, { lines: newLines });
      const data = txUpdate.mock.calls[0][0].data;
      expect(data.codAmount.toString()).toBe('1500');
      expect(data.codAmountManual).toBe(false);
      expect(result.codKeptManual).toBeUndefined();
    });

    it('owner 2026-12-12: a hand-typed COD stays when staff change nothing in the products', async () => {
      const { service, txUpdate } = build(makeExisting({ codAmount: new Prisma.Decimal(777), codAmountManual: true }));
      await service.update('oms-1', admin, { notes: 'call first' });
      const data = txUpdate.mock.calls[0][0].data;
      expect(data.codAmount).toBeUndefined();
    });

    it('owner 2026-12-12: a shipping fee changed in the edit form is kept (fixed as a manual fee, audited, no engine rewrite)', async () => {
      const { service, tx, txUpdate, events } = build(makeExisting({ shippingFee: new Prisma.Decimal(5) }));
      await service.update('oms-1', admin, { shippingFee: 9 });
      expect(txUpdate.mock.calls[0][0].data.shippingFee.toString()).toBe('9');
      const fixed = txUpdate.mock.calls.map((c: any) => c[0].data).find((d: any) => d.clientShippingRateAppliedAt);
      expect(fixed).toBeDefined();
      expect(fixed.clientShippingRateBreakdown).toMatchObject({ manualOverride: true, previousFee: '5', newFee: '9' });
      expect(service.shippingFees.syncClientRate).not.toHaveBeenCalled();
      expect(recordFinanceAudit).toHaveBeenCalledWith(tx, admin, expect.objectContaining({ reason: 'Changed in the order edit form' }));
      expect(events.record).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ eventType: 'shipping_fee.adjusted', payload: expect.objectContaining({ newShippingFee: '9', previousShippingFee: '5' }) }),
      );
    });

    it('owner 2026-12-12: the form re-sending the same fee is not a manual change (the fee engine runs as before)', async () => {
      const { service, txUpdate } = build(makeExisting({ shippingFee: new Prisma.Decimal(5), clientShippingRateAppliedAt: null }));
      await service.update('oms-1', admin, { shippingFee: 5, notes: 'x' });
      expect(txUpdate.mock.calls.some((c: any) => c[0].data.clientShippingRateAppliedAt)).toBe(false);
      expect(service.shippingFees.syncClientRate).toHaveBeenCalled();
    });

    it('M1-07 U4 typing the COD amount marks it manual', async () => {
      const { service, txUpdate } = build(makeExisting());
      await service.update('oms-1', admin, { codAmount: 777 });
      const data = txUpdate.mock.calls[0][0].data;
      expect(data.codAmount.toString()).toBe('777');
      expect(data.codAmountManual).toBe(true);
    });

    it('M1-07 U4 the form re-sending payment method and fee does not overwrite a hand-typed amount', () => {
      const r = resolveCodAmountAfterEdit({
        paymentIsCod: true,
        linesChanged: false,
        currentAmount: '777',
        currentManual: true,
        linesTotal: '1000',
        recalcRequested: true,
      });
      expect(r).toEqual({ amount: undefined, manual: undefined, keptManual: false });
    });

    it('M1-07 U4 the COD amount of a non-COD order is not touched', () => {
      const r = resolveCodAmountAfterEdit({
        paymentIsCod: false,
        linesChanged: true,
        currentAmount: null,
        currentManual: false,
        linesTotal: '10',
        recalcRequested: true,
      });
      expect(r.amount).toBeUndefined();
    });

    it('(D-151) staff may type the COD, also 0, once a COD record exists', async () => {
      const { service, txUpdate } = build(makeExisting(), { codRecord: true });
      await service.update('oms-1', admin, { codAmount: 0 });
      expect(txUpdate.mock.calls[0][0].data.codAmount.toString()).toBe('0');
      expect(txUpdate.mock.calls[0][0].data.codAmountManual).toBe(true);
    });
  });

  // ---------------------------------------------------------------- U5
  describe('D-133 owner conditions', () => {
    const shipment = () => ({
      id: 'cs-1',
      status: 'created',
      providerCode: 'FATIH_CARGO',
      supersededAt: null,
      lastTrackingStatus: null,
      originalCarrierStatus: null,
    });
    it('(D-151) the stock stage of a staff product edit, in every status', () => {
      const st = (omsStatus: string, outboundStatus: string | null, more = {}) =>
        staffLineStage({ omsStatus, outboundStatus, hasOutbound: outboundStatus != null, ...more });
      expect(st('waiting_for_confirmation', null)).toBe('lines_only');
      expect(st('cancelled', 'cancelled')).toBe('lines_only');
      expect(st('rejected', null)).toBe('lines_only');
      expect(st('processing', 'allocated')).toBe('before_picking');
      expect(st('picking', 'picking')).toBe('reserved');
      expect(st('ready_to_ship', 'ready_to_ship')).toBe('reserved');
      for (const s of ['shipped', 'out_for_delivery', 'delivered']) expect(st(s, s)).toBe('sent');
      // Back in preparation after a dispatch that was undone: reserved stock again.
      const shippedAt = new Date();
      expect(st('ready_to_ship', 'ready_to_ship', { shippedAt, hasTakenStock: false })).toBe('reserved');
      expect(st('ready_to_ship', 'ready_to_ship', { shippedAt, hasTakenStock: true })).toBe('sent');
    });

    it('M1-07 D-133 (b) a carrier change never uses force release: force is refused and the cancel is asked without it', async () => {
      const existing = makeExisting({
        status: OmsOrderStatus.ready_to_ship,
        outboundOrder: { id: 'out-1', status: 'ready_to_ship', pickingStartedAt: new Date(), shippedAt: null, carrierShipments: [shipment()] },
      });
      const { service } = build(existing);
      await expect(
        service.changeCarrier('oms-1', admin, { shippingProviderCode: 'BABEL_EXPRESS', force: true } as never),
      ).rejects.toThrow(/never uses force release/);
      expect(service.shippingTracking.cancelCarrierShipmentForOrder).not.toHaveBeenCalled();
      await service.changeCarrier('oms-1', admin, { shippingProviderCode: 'BABEL_EXPRESS' });
      expect(service.shippingTracking.cancelCarrierShipmentForOrder).toHaveBeenCalledWith(
        expect.objectContaining({ force: false }),
      );
    });

    it('M1-07 D-133 (c) D-004 kept for clients (D-151): no product or quantity edit after the order left the warehouse', () => {
      expect(
        lineEditBlock({ omsStatus: 'out_for_delivery', outboundStatus: 'shipped', shippedAt: new Date() }),
      ).toMatchObject({ code: 'left_warehouse', message: MSG_LINES_LEFT_WAREHOUSE });
    });
  });

  describe('U5 carrier change', () => {
    const shipment = (extra: Record<string, unknown> = {}) => ({
      id: 'cs-1',
      status: 'created',
      providerCode: 'FATIH_CARGO',
      supersededAt: null,
      lastTrackingStatus: null,
      originalCarrierStatus: null,
      ...extra,
    });

    it('M1-07 U5 refused after handover with the reason, and nothing is cancelled', async () => {
      const existing = makeExisting({
        status: OmsOrderStatus.out_for_delivery,
        outboundOrder: {
          id: 'out-1',
          status: 'out_for_delivery',
          pickingStartedAt: new Date(),
          shippedAt: new Date(),
          carrierShipments: [shipment()],
        },
      });
      const { service } = build(existing);
      await expect(service.changeCarrier('oms-1', admin, { shippingProviderCode: 'BABEL_EXPRESS' })).rejects.toMatchObject({
        status: 409,
        response: { message: MSG_CARRIER_AFTER_HANDOVER },
      });
      expect(MSG_CARRIER_AFTER_HANDOVER).toBe('The carrier already has the parcel and cannot cancel it. Use the return flow.');
      expect(service.shippingTracking.cancelCarrierShipmentForOrder).not.toHaveBeenCalled();
    });

    it('M1-07 U5 refused when the carrier already reported the parcel, even if the order status is still ready_to_ship', () => {
      const facts = { omsStatus: 'ready_to_ship', outboundStatus: 'ready_to_ship' };
      expect(carrierChangeDecision(facts, { providerCode: 'FATIH_CARGO', lastTrackingStatus: 'in_transit' })).toMatchObject({
        allowed: false,
        reason: MSG_CARRIER_AFTER_HANDOVER,
      });
      expect(carrierChangeDecision(facts, { providerCode: 'SILA_SY', originalCarrierStatus: 'received_by_courier' })).toMatchObject({
        allowed: false,
      });
    });

    it('M1-07 U5 allowed before handover: the shipment is cancelled and unlinked first, then the new carrier is set', async () => {
      const existing = makeExisting({
        status: OmsOrderStatus.ready_to_ship,
        outboundOrder: { id: 'out-1', status: 'ready_to_ship', pickingStartedAt: new Date(), shippedAt: null, carrierShipments: [shipment()] },
      });
      const { service, tx } = build(existing);
      await service.changeCarrier('oms-1', admin, { shippingProviderCode: 'BABEL_EXPRESS' });
      expect(service.shippingTracking.cancelCarrierShipmentForOrder).toHaveBeenCalledTimes(1);
      expect(tx.omsOrder.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ shippingProviderCode: 'BABEL_EXPRESS' }) }),
      );
    });

    it('M1-07 U5 when the carrier does not confirm the cancel, nothing changes and the message is shown', async () => {
      const existing = makeExisting({
        status: OmsOrderStatus.ready_to_ship,
        outboundOrder: { id: 'out-1', status: 'ready_to_ship', pickingStartedAt: new Date(), shippedAt: null, carrierShipments: [shipment()] },
      });
      const { service, tx } = build(existing);
      service.shippingTracking.cancelCarrierShipmentForOrder.mockResolvedValue({
        success: false,
        status: 'unsupported',
        message: 'FATIH does not support automated cancellation via API.',
      });
      await expect(service.changeCarrier('oms-1', admin, { shippingProviderCode: 'BABEL_EXPRESS' })).rejects.toMatchObject({
        status: 409,
      });
      expect(tx.omsOrder.update).not.toHaveBeenCalled();
    });

    it('M1-07 U5 only warehouse staff may change the carrier', async () => {
      const { service } = build(makeExisting());
      await expect(service.changeCarrier('oms-1', client, { shippingProviderCode: 'BABEL_EXPRESS' })).rejects.toThrow(/restricted/);
    });
  });

  // ---------------------------------------------------------------- recipient contact edit
  describe('Recipient name and phone stay editable after shipping (D-133)', () => {
    const late = (status: OmsOrderStatus, outboundStatus: string, shippedAt: Date | null = new Date()) =>
      makeExisting({
        status,
        outboundOrder: { id: 'out-1', status: outboundStatus, pickingStartedAt: new Date(), shippedAt, carrierShipments: [] },
      });
    const NEW_PHONE = '0955987654';

    it.each([
      [OmsOrderStatus.shipped, 'shipped'],
      [OmsOrderStatus.out_for_delivery, 'out_for_delivery'],
      [OmsOrderStatus.delivered, 'delivered'],
    ])('a name and phone edit is allowed at %s', async (status, outbound) => {
      const { service, txUpdate, tx } = build(late(status, outbound));
      await service.update('oms-1', admin, { recipientName: 'Layla', recipientPhone: NEW_PHONE, shippingPhoneCountry: 'SY' });
      expect(txUpdate).toHaveBeenCalledTimes(1);
      expect(txUpdate.mock.calls[0][0].data.recipientName).toBe('Layla');
      // The outbound keeps its own copy: the waybill reprint must match.
      expect(tx.outboundOrder.update.mock.calls[0][0].data.recipientName).toBe('Layla');
      expect(tx.outboundOrder.update.mock.calls[0][0].data.recipientPhone).toBeDefined();
    });

    it.each([OmsOrderStatus.cancelled, OmsOrderStatus.rejected])('(D-151) is allowed for staff at %s', async (status) => {
      const { service, txUpdate } = build(late(status, 'cancelled'));
      await service.update('oms-1', admin, { recipientName: 'Layla' });
      expect(txUpdate.mock.calls[0][0].data.recipientName).toBe('Layla');
    });

    it('a name-only edit with the outbound at ready_to_ship passes the shipping lock', async () => {
      const existing = late(OmsOrderStatus.ready_to_ship, 'ready_to_ship', null);
      const { service, txUpdate } = build(existing);
      await service.update('oms-1', admin, {
        recipientName: 'Layla',
        shippingPhoneCountry: 'SY',
        shippingMethod: existing.shippingMethod ?? undefined,
      });
      expect(txUpdate).toHaveBeenCalledTimes(1);
    });

    it('a real shipping-setting change at ready_to_ship is still refused', async () => {
      const { service, txUpdate } = build(late(OmsOrderStatus.ready_to_ship, 'ready_to_ship', null));
      await expect(
        service.update('oms-1', admin, { recipientName: 'Layla', shippingProviderCode: 'BABEL_EXPRESS' }),
      ).rejects.toThrow(/Shipping settings are locked/);
      expect(txUpdate).not.toHaveBeenCalled();
    });

    it('(D-151) the map pin and phone country never hit the carrier settings lock', async () => {
      const { service, txUpdate } = build(late(OmsOrderStatus.out_for_delivery, 'out_for_delivery'));
      await service.update('oms-1', admin, { recipientName: 'Layla', shippingPhoneCountry: 'SY', shippingReceiverLat: 33.5, shippingReceiverLng: 36.3 });
      expect(txUpdate).toHaveBeenCalledTimes(1);
      expect(service.shipping.assertLiveCarrierSelection).not.toHaveBeenCalled();
    });

    it('the history event names the fields only: no raw phone or name', async () => {
      const { service, events } = build(late(OmsOrderStatus.shipped, 'shipped'));
      await service.update('oms-1', admin, { recipientName: 'Layla', recipientPhone: NEW_PHONE });
      const ev = events.record.mock.calls.map((c: any[]) => c[1]).find((e: any) => e.eventType === 'order.updated');
      expect(ev.payload.fields).toEqual(expect.arrayContaining(['recipientName', 'recipientPhone']));
      const raw = JSON.stringify(events.record.mock.calls);
      expect(raw).not.toContain(NEW_PHONE.slice(1));
      expect(raw).not.toContain('Layla');
      expect(raw).not.toContain('0944123456');
    });
  });
});
