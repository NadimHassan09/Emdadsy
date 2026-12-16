/** M1-01b U7 (D-127): a staff movement entry. Mocks only. */
import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { RequestMethod } from '@nestjs/common';
import { OmsOrderStatus } from '@prisma/client';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { ROLES_KEY } from '../../common/auth/roles.decorator';
import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { STAFF_MOVEMENT_LABEL_KEYS } from '../shipping/movement-labels';
import { AddMovementEntryDto } from './dto/oms-movement-entry.dto';
import { OmsController } from './oms.controller';
import { OmsOrdersService } from './oms-orders.service';

const staff: AuthPrincipal = {
  id: 'user-admin',
  email: 'admin@test.com',
  role: 'super_admin',
  companyId: null,
  tenantScope: 'all',
  authorizedCompanyIds: [],
};

const REFUSAL = 'A movement entry can only be added after the order left the warehouse.';

function makeOrders(status: OmsOrderStatus, opts: { shipment?: boolean } = { shipment: true }) {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    omsOrder: {
      findUnique: jest.fn().mockResolvedValue({ outboundOrderId: opts.shipment ? 'out-1' : null }),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    outboundOrder: { update: jest.fn() },
    codRecord: { create: jest.fn(), update: jest.fn(), upsert: jest.fn() },
    omsReturn: { create: jest.fn(), update: jest.fn() },
    carrierShipment: {
      findFirst: jest.fn().mockResolvedValue(
        opts.shipment ? { id: 'ship-1', providerCode: 'BABEL_EXPRESS', externalAwb: 'EXT', trackingNumber: 'AWB-1' } : null,
      ),
      findUnique: jest.fn(),
    },
    carrierShipmentEvent: { create: jest.fn().mockResolvedValue({ id: 'ev-1' }), findMany: jest.fn().mockResolvedValue([]) },
    // Owner 2026-12-11 sequence guard reads the current journey (empty here).
    omsOrderEvent: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const prisma = { $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
  const events = { record: jest.fn().mockResolvedValue(undefined) };
  const realtime = { emitOmsOrderEvent: jest.fn() };
  const autoReturn = { cancelUnconfirmedDraftReturns: jest.fn().mockResolvedValue({ cancelledIds: [] }) };
  const svc = Object.create(OmsOrdersService.prototype) as OmsOrdersService & Record<string, unknown>;
  Object.assign(svc, { prisma, events, realtime, autoReturn });
  const order = { id: 'oms-1', companyId: 'c1', status, outboundOrderId: opts.shipment ? 'out-1' : null, lines: [] };
  (svc as unknown as { resolveOrder: unknown }).resolveOrder = jest.fn().mockResolvedValue(order);
  return { svc, tx, events, realtime, autoReturn, order };
}

describe('M1-01b U7 staff movement entry', () => {
  it('M1-01b U7 the route is POST oms/orders/:id/movement-entries', () => {
    expect(Reflect.getMetadata('path', OmsController.prototype.addMovementEntry)).toBe('orders/:id/movement-entries');
    expect(Reflect.getMetadata('method', OmsController.prototype.addMovementEntry)).toBe(RequestMethod.POST);
    // Same guards as the failed-delivery route: neither carries its own role list.
    expect(Reflect.getMetadata(ROLES_KEY, OmsController.prototype.addMovementEntry)).toBe(
      Reflect.getMetadata(ROLES_KEY, OmsController.prototype.failedDelivery),
    );
  });

  it.each([
    OmsOrderStatus.draft,
    OmsOrderStatus.processing,
    OmsOrderStatus.ready_to_ship,
    OmsOrderStatus.delivered,
    OmsOrderStatus.returned,
    OmsOrderStatus.cancelled,
  ])('M1-01b U7 refused with 409 before dispatch / after the end: %s', async (status) => {
    const { svc, tx, events } = makeOrders(status);
    await expect(svc.addMovementEntry('oms-1', staff, { labelKey: 'contacted_no_answer', comment: 'x' })).rejects.toThrow(REFUSAL);
    await expect(svc.addMovementEntry('oms-1', staff, { labelKey: 'contacted_no_answer' })).rejects.toBeInstanceOf(InvalidStateException);
    expect(tx.carrierShipmentEvent.create).not.toHaveBeenCalled();
    expect(events.record).not.toHaveBeenCalled();
  });

  it.each([
    OmsOrderStatus.out_for_delivery,
    OmsOrderStatus.shipped,
    OmsOrderStatus.failed_delivery,
    OmsOrderStatus.return_pending_receipt,
  ])('M1-01b U7 allowed on %s: one entry, one order event, the status is never touched', async (status) => {
    const { svc, tx, events, autoReturn, realtime } = makeOrders(status);
    await svc.addMovementEntry('oms-1', staff, { labelKey: 'delivery_postponed', comment: '  customer asked for Friday  ' });

    expect(tx.carrierShipmentEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.carrierShipmentEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        omsOrderId: 'oms-1',
        carrierShipmentId: 'ship-1',
        eventType: 'staff_entry',
        normalizedStatus: 'delivery_postponed',
        eventDescription: 'تم الاتفاق مع العميل على تأجيل التسليم',
        sourceType: 'staff',
        isCarrierEvent: false,
        status: 'processed',
        notes: 'customer asked for Friday',
      }),
    });
    expect(events.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        eventType: 'order.movement_entry',
        createdBy: 'user-admin',
        payload: expect.objectContaining({ labelKey: 'delivery_postponed', comment: 'customer asked for Friday' }),
      }),
    );
    // Never the main status, the outbound, the COD or the returns.
    expect(tx.omsOrder.update).not.toHaveBeenCalled();
    expect(tx.omsOrder.updateMany).not.toHaveBeenCalled();
    expect(tx.outboundOrder.update).not.toHaveBeenCalled();
    expect(tx.codRecord.create).not.toHaveBeenCalled();
    expect(tx.codRecord.update).not.toHaveBeenCalled();
    expect(tx.omsReturn.create).not.toHaveBeenCalled();
    expect(autoReturn.cancelUnconfirmedDraftReturns).not.toHaveBeenCalled();
    expect(realtime.emitOmsOrderEvent).toHaveBeenCalledWith('c1', expect.objectContaining({ status }));
  });

  it('M1-01b U7 works for manual (own-driver) shipping: no carrier shipment, provider "manual"', async () => {
    const { svc, tx } = makeOrders(OmsOrderStatus.out_for_delivery, { shipment: false });
    await svc.addMovementEntry('oms-1', staff, { labelKey: 'arrived_delivery_city' });
    const data = tx.carrierShipmentEvent.create.mock.calls[0][0].data;
    expect(data.providerCode).toBe('manual');
    expect(data.carrierShipmentId).toBeNull();
    expect(data.notes).toBeNull();
  });

  it('M1-01b U7 the comment is trimmed, limited to 500 characters, and an empty one is stored as nothing', async () => {
    const a = makeOrders(OmsOrderStatus.out_for_delivery);
    await a.svc.addMovementEntry('oms-1', staff, { labelKey: 'contacted_no_answer', comment: `  ${'x'.repeat(800)}  ` });
    expect(a.tx.carrierShipmentEvent.create.mock.calls[0][0].data.notes).toHaveLength(500);
    const b = makeOrders(OmsOrderStatus.out_for_delivery);
    await b.svc.addMovementEntry('oms-1', staff, { labelKey: 'contacted_no_answer', comment: '   ' });
    expect(b.tx.carrierShipmentEvent.create.mock.calls[0][0].data.notes).toBeNull();
  });

  it('M1-01b U7 the body is validated: a built-in key is required, the comment is at most 500 characters', async () => {
    const check = async (body: Record<string, unknown>) =>
      validate(plainToInstance(AddMovementEntryDto, body));
    for (const key of STAFF_MOVEMENT_LABEL_KEYS) expect(await check({ labelKey: key })).toHaveLength(0);
    expect(await check({ labelKey: 'contacted_no_answer', comment: 'x'.repeat(500) })).toHaveLength(0);
    expect((await check({ labelKey: 'contacted_no_answer', comment: 'x'.repeat(501) })).length).toBeGreaterThan(0);
    expect((await check({ labelKey: 'my_own_label' })).length).toBeGreaterThan(0);
    expect((await check({})).length).toBeGreaterThan(0);
    const { svc } = makeOrders(OmsOrderStatus.out_for_delivery);
    await expect(svc.addMovementEntry('oms-1', staff, { labelKey: 'nope' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('M1-01b U7 the failed_attempt key goes through the same path as "Record failed attempt"', async () => {
    const { svc, tx, events } = makeOrders(OmsOrderStatus.out_for_delivery);
    const spy = jest.spyOn(svc, 'markFailedDelivery');
    await svc.addMovementEntry('oms-1', staff, { labelKey: 'failed_attempt', comment: ' no answer ' });
    expect(spy).toHaveBeenCalledWith('oms-1', staff, ' no answer ');
    expect(tx.carrierShipmentEvent.create.mock.calls[0][0].data).toEqual(
      expect.objectContaining({ eventType: 'failed_attempt', normalizedStatus: 'delivery_failed', notes: 'no answer' }),
    );
    expect(events.record).toHaveBeenCalledWith(tx, expect.objectContaining({ eventType: 'order.failed_attempt' }));
    expect(tx.omsOrder.update).not.toHaveBeenCalled();
    // The old rule for a failed attempt is kept: not from Return pending receipt.
    const rpr = makeOrders(OmsOrderStatus.return_pending_receipt);
    await expect(rpr.svc.addMovementEntry('oms-1', staff, { labelKey: 'failed_attempt' })).rejects.toBeInstanceOf(InvalidStateException);
  });

  it('M1-01b U7 the movement response tells the panel whether a staff entry may be added', async () => {
    const run = async (status: OmsOrderStatus, role: string) => {
      const { svc, tx } = makeOrders(status, { shipment: false });
      Object.assign(svc, {
        prisma: {
          carrierShipment: { findFirst: jest.fn().mockResolvedValue(null) },
          omsOrderEvent: { findFirst: jest.fn().mockResolvedValue(null) },
          carrierShipmentEvent: { findMany: jest.fn().mockResolvedValue([]) },
        },
        shippingTracking: { withStoredOrderMovement: jest.fn(async (r: unknown) => r) },
      });
      void tx;
      (svc as unknown as { resolveOrder: jest.Mock }).resolveOrder.mockResolvedValue({
        id: 'oms-1',
        companyId: 'c1',
        status,
        outboundOrderId: null,
        outboundOrder: null,
        carrier: null,
        shippingProviderCode: null,
        shippingServiceId: null,
      });
      return svc.getShippingMovement('oms-1', { ...staff, role } as AuthPrincipal) as Promise<{
        canAddEntry: boolean;
        staffLabels?: unknown[];
      }>;
    };
    const ofd = await run(OmsOrderStatus.out_for_delivery, 'wh_manager');
    expect(ofd.canAddEntry).toBe(true);
    expect(ofd.staffLabels).toHaveLength(12); // owner 2026-12-12: 8 + 3 new built-in steps; D-141 "Delivered successfully"
    expect((await run(OmsOrderStatus.return_pending_receipt, 'wh_operator')).canAddEntry).toBe(true);
    expect((await run(OmsOrderStatus.ready_to_ship, 'super_admin')).canAddEntry).toBe(false);
    expect((await run(OmsOrderStatus.delivered, 'super_admin')).canAddEntry).toBe(false);
    const viewer = await run(OmsOrderStatus.out_for_delivery, 'viewer');
    expect(viewer.canAddEntry).toBe(false);
    expect(viewer.staffLabels).toBeUndefined();
  });
});
