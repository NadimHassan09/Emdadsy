/**
 * Owner 2026-12-11: staff can remove a movement entry added by mistake. The row is hidden (status
 * removed_by_staff), never erased; the matching order event is marked removed and a removal event is
 * written. The client never sees the entry or the removal. Mocks only.
 */
import 'reflect-metadata';
import { NotFoundException, RequestMethod } from '@nestjs/common';
import { OmsOrderStatus } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { ROLES_KEY } from '../../common/auth/roles.decorator';
import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { clientTimelineEvents } from '../client-portal/shared/client-payload-scrub';
import {
  MOVEMENT_ENTRY_REMOVED_EVENT,
  REMOVED_MOVEMENT_ROW_STATUS,
} from '../shipping/movement-entries';
import { mergeStoredRows } from '../shipping/movement-events';
import { FAILED_ATTEMPT_EVENT_WHERE } from './oms-failed-attempt-filter';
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

const createdAt = new Date('2026-12-11T10:00:00.000Z');

function makeOrders(opts: { status?: OmsOrderStatus; row?: Record<string, unknown> | null } = {}) {
  const row =
    opts.row === undefined
      ? {
          id: 'ev-1',
          omsOrderId: 'oms-1',
          isCarrierEvent: false,
          eventType: 'staff_entry',
          normalizedStatus: 'contacted_no_answer',
          status: 'processed',
          createdAt,
        }
      : opts.row;
  const orderEvent = {
    id: 'oe-1',
    eventType: 'order.movement_entry',
    payload: { labelKey: 'contacted_no_answer', comment: 'x' },
    createdAt: new Date(createdAt.getTime() + 5),
  };
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    omsOrder: { findUnique: jest.fn().mockResolvedValue({ id: 'oms-1', status: 'out_for_delivery', outboundOrderId: 'out-1' }) },
    carrierShipment: { findFirst: jest.fn().mockResolvedValue({ id: 'ship-1' }) },
    carrierShipmentEvent: {
      findFirst: jest.fn().mockResolvedValue(row),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    omsOrderEvent: {
      findMany: jest.fn().mockResolvedValue([orderEvent]),
      update: jest.fn().mockResolvedValue({}),
      create: jest.fn().mockResolvedValue({}),
    },
    omsOrderFollowUpFlag: {
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    financialPolicy: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const prisma = { $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
  const events = { record: jest.fn().mockResolvedValue(undefined) };
  const realtime = { emitOmsOrderEvent: jest.fn() };
  const svc = Object.create(OmsOrdersService.prototype) as OmsOrdersService & Record<string, unknown>;
  Object.assign(svc, { prisma, events, realtime });
  const order = {
    id: 'oms-1',
    companyId: 'c1',
    status: opts.status ?? OmsOrderStatus.out_for_delivery,
    outboundOrderId: 'out-1',
    lines: [],
  };
  (svc as unknown as { resolveOrder: unknown }).resolveOrder = jest.fn().mockResolvedValue(order);
  return { svc, tx, events, orderEvent };
}

describe('Owner 2026-12-11 remove a movement entry', () => {
  it('the route is POST oms/orders/:id/movement-entries/:entryId/remove with the same guards as adding', () => {
    expect(Reflect.getMetadata('path', OmsController.prototype.removeMovementEntry)).toBe(
      'orders/:id/movement-entries/:entryId/remove',
    );
    expect(Reflect.getMetadata('method', OmsController.prototype.removeMovementEntry)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(ROLES_KEY, OmsController.prototype.removeMovementEntry)).toBe(
      Reflect.getMetadata(ROLES_KEY, OmsController.prototype.addMovementEntry),
    );
  });

  it('hides the row (never deletes it), marks its order event removed and records a removal event', async () => {
    const { svc, tx, events } = makeOrders();
    await svc.removeMovementEntry('oms-1', staff, 'ev-1');
    expect(tx.carrierShipmentEvent.updateMany).toHaveBeenCalledWith({
      where: { id: 'ev-1', status: { not: REMOVED_MOVEMENT_ROW_STATUS } },
      data: { status: REMOVED_MOVEMENT_ROW_STATUS },
    });
    expect(tx.omsOrderEvent.update).toHaveBeenCalledWith({
      where: { id: 'oe-1' },
      data: {
        payload: expect.objectContaining({ labelKey: 'contacted_no_answer', removedAt: expect.any(String), removedBy: 'user-admin' }),
      },
    });
    expect(events.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        omsOrderId: 'oms-1',
        eventType: MOVEMENT_ENTRY_REMOVED_EVENT,
        payload: expect.objectContaining({ entryId: 'ev-1', labelKey: 'contacted_no_answer' }),
      }),
    );
    // The order itself is never written.
    expect((tx.omsOrder as Record<string, unknown>).update).toBeUndefined();
  });

  it('a carrier event, an unknown row or an already removed row cannot be removed (404)', async () => {
    for (const row of [
      null,
      { id: 'ev-1', omsOrderId: 'oms-1', isCarrierEvent: true, eventType: 'delivered', status: 'processed', createdAt },
      { id: 'ev-1', omsOrderId: 'oms-1', isCarrierEvent: false, eventType: 'shipment_cancelled', status: 'processed', createdAt },
    ]) {
      const { svc, tx } = makeOrders({ row });
      await expect(svc.removeMovementEntry('oms-1', staff, 'ev-1')).rejects.toBeInstanceOf(NotFoundException);
      expect(tx.carrierShipmentEvent.updateMany).not.toHaveBeenCalled();
    }
    const { svc, tx } = makeOrders();
    await svc.removeMovementEntry('oms-1', staff, 'ev-1');
    expect(tx.carrierShipmentEvent.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'ev-1', omsOrderId: 'oms-1', status: { not: REMOVED_MOVEMENT_ROW_STATUS } }),
      }),
    );
  });

  it('a failed attempt can be removed too', async () => {
    const { svc, tx } = makeOrders({
      row: { id: 'ev-2', omsOrderId: 'oms-1', isCarrierEvent: false, eventType: 'failed_attempt', normalizedStatus: 'delivery_failed', status: 'processed', createdAt },
    });
    await svc.removeMovementEntry('oms-1', staff, 'ev-2');
    expect(tx.carrierShipmentEvent.updateMany).toHaveBeenCalledTimes(1);
  });

  it('refused (409) when entries cannot be added either: before dispatch or after the end, or a read-only role', async () => {
    for (const status of [OmsOrderStatus.processing, OmsOrderStatus.delivered, OmsOrderStatus.returned]) {
      const { svc, tx } = makeOrders({ status });
      await expect(svc.removeMovementEntry('oms-1', staff, 'ev-1')).rejects.toBeInstanceOf(InvalidStateException);
      expect(tx.carrierShipmentEvent.updateMany).not.toHaveBeenCalled();
    }
  });

  it('an open follow-up flag is cleared when the removal drops the count under the threshold', async () => {
    const { svc, tx } = makeOrders();
    tx.omsOrderFollowUpFlag.findFirst.mockImplementation(async (args: { where: { clearedAt: unknown } }) =>
      args.where.clearedAt === null ? { id: 'flag-1', flaggedAt: new Date('2026-12-11T09:00:00.000Z') } : null,
    );
    await svc.removeMovementEntry('oms-1', staff, 'ev-1');
    expect(tx.omsOrderFollowUpFlag.updateMany).toHaveBeenCalledWith({
      where: { id: 'flag-1', clearedAt: null },
      data: { clearedAt: expect.any(Date), clearReason: 'entry_removed' },
    });
  });

  it('removed rows leave every reader: the movement list, the failed-attempt filter', () => {
    const rows = [
      { id: 'a', isCarrierEvent: false, eventType: 'staff_entry', normalizedStatus: 'contacted_no_answer', status: REMOVED_MOVEMENT_ROW_STATUS, createdAt },
      { id: 'b', isCarrierEvent: false, eventType: 'staff_entry', normalizedStatus: 'delivery_postponed', status: 'processed', createdAt },
    ];
    const events = mergeStoredRows([], rows as never);
    expect(events.map((e) => e.entryId)).toEqual(['b']);
    expect(events[0].removable).toBe(true);
    expect(FAILED_ATTEMPT_EVENT_WHERE).toMatchObject({ status: { not: REMOVED_MOVEMENT_ROW_STATUS } });
  });

  it('the client timeline drops the removed entry and the removal event', () => {
    const out = clientTimelineEvents([
      { id: '1', eventType: 'order.movement_entry', payload: { labelKey: 'contacted_no_answer', removedAt: '2026-12-11T10:01:00Z' } },
      { id: '2', eventType: 'order.failed_attempt', payload: { removedAt: '2026-12-11T10:01:00Z' } },
      { id: '3', eventType: MOVEMENT_ENTRY_REMOVED_EVENT, payload: { entryId: 'ev-1' } },
      { id: '4', eventType: 'order.movement_entry', payload: { labelKey: 'delivery_postponed' } },
    ]);
    expect((out as Array<{ id: string }>).map((e) => e.id)).toEqual(['4']);
  });
});
