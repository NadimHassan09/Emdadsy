import { OmsOrderStatus } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { OmsBulkService } from './oms-bulk.service';
import { OmsOrdersService } from './oms-orders.service';
import { failedAttemptOrFollowUpWhere, FAILED_ATTEMPT_EVENT_WHERE } from './oms-failed-attempt-filter';
import { OMS_LIST_STATUS_EXPANSIONS, OMS_NAV_STATUS_KEYS } from './oms-operational-stage';
import { recordMovementEntryInTx, movementEntryPayloadHash } from '../shipping/movement-entries';
import { buildOmsOrderDateWhere } from './oms-order-status-filter.util';

const staff: AuthPrincipal = {
  id: 'user-admin',
  email: 'admin@test.com',
  role: 'super_admin',
  companyId: null,
  tenantScope: 'all',
  authorizedCompanyIds: [],
};

function makeOrders(status: OmsOrderStatus) {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    omsOrder: { findUnique: jest.fn().mockResolvedValue({ outboundOrderId: 'out-1' }), update: jest.fn() },
    carrierShipment: {
      findFirst: jest.fn().mockResolvedValue({ id: 'ship-1', providerCode: 'BABEL_EXPRESS', externalAwb: 'EXT', trackingNumber: 'AWB-1' }),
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
  const order = { id: 'oms-1', companyId: 'c1', status, outboundOrderId: 'out-1', lines: [] };
  (svc as unknown as { resolveOrder: unknown }).resolveOrder = jest.fn().mockResolvedValue(order);
  return { svc, tx, events, autoReturn, realtime };
}

describe('M1-01 (D-127) record failed attempt', () => {
  it('adds one movement entry, an order event, and never touches the order row', async () => {
    const { svc, tx, events, autoReturn } = makeOrders(OmsOrderStatus.out_for_delivery);
    await svc.markFailedDelivery('oms-1', staff, '  no answer  ');

    expect(tx.carrierShipmentEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.carrierShipmentEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        omsOrderId: 'oms-1',
        carrierShipmentId: 'ship-1',
        providerCode: 'BABEL_EXPRESS',
        eventType: 'failed_attempt',
        normalizedStatus: 'delivery_failed',
        sourceType: 'staff',
        isCarrierEvent: false,
        status: 'processed',
        notes: 'no answer',
      }),
    });
    expect(tx.omsOrder.update).not.toHaveBeenCalled();
    expect(events.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        eventType: 'order.failed_attempt',
        payload: expect.objectContaining({ comment: 'no answer' }),
      }),
    );
    expect(autoReturn.cancelUnconfirmedDraftReturns).toHaveBeenCalledWith(
      expect.objectContaining({ omsOrderId: 'oms-1' }),
    );
  });

  it('does not set deliveryFailedAt and stores no comment when none is given', async () => {
    const { svc, tx } = makeOrders(OmsOrderStatus.out_for_delivery);
    await svc.markFailedDelivery('oms-1', staff);
    const data = tx.carrierShipmentEvent.create.mock.calls[0][0].data;
    expect(data.notes).toBeNull();
    expect(tx.omsOrder.update).not.toHaveBeenCalled();
  });

  it.each([
    OmsOrderStatus.ready_to_ship,
    OmsOrderStatus.processing,
    OmsOrderStatus.delivered,
    OmsOrderStatus.return_pending_receipt,
    OmsOrderStatus.returned,
    OmsOrderStatus.cancelled,
  ])('refuses with a 409 when the order is %s', async (status) => {
    const { svc, tx, events } = makeOrders(status);
    await expect(svc.markFailedDelivery('oms-1', staff, 'x')).rejects.toThrow(
      'A failed attempt can only be recorded while the order is out for delivery.',
    );
    await expect(svc.markFailedDelivery('oms-1', staff, 'x')).rejects.toBeInstanceOf(InvalidStateException);
    expect(tx.carrierShipmentEvent.create).not.toHaveBeenCalled();
    expect(events.record).not.toHaveBeenCalled();
  });

  it.each([OmsOrderStatus.shipped, OmsOrderStatus.failed_delivery])(
    'still accepts a leftover legacy %s row',
    async (status) => {
      const { svc, tx } = makeOrders(status);
      await svc.markFailedDelivery('oms-1', staff);
      expect(tx.carrierShipmentEvent.create).toHaveBeenCalledTimes(1);
      expect(tx.omsOrder.update).not.toHaveBeenCalled();
    },
  );

  it('the bulk route forwards the comment to every order', async () => {
    const orders = { markFailedDelivery: jest.fn().mockResolvedValue({ id: 'a', orderNumber: 'O-1', outboundOrderId: null, status: 'out_for_delivery' }) };
    const bulk = Object.create(OmsBulkService.prototype) as OmsBulkService;
    Object.assign(bulk, { orders, prisma: {} });
    const runStatusBulk = jest.spyOn(bulk as never, 'runStatusBulk' as never).mockImplementation((async (_u: unknown, ids: string[], action: (id: string) => Promise<unknown>) => {
      for (const id of ids) await action(id);
      return { requested: ids.length };
    }) as never);
    await bulk.failedDeliveryBulk(staff, ['a', 'b'], 'late');
    expect(runStatusBulk).toHaveBeenCalled();
    expect(orders.markFailedDelivery).toHaveBeenCalledWith('a', staff, 'late');
    expect(orders.markFailedDelivery).toHaveBeenCalledWith('b', staff, 'late');
  });
});

describe('M1-01 (D-127) movement entry helper', () => {
  it('falls back to the manual provider when the order has no active shipment, and never updates the order', async () => {
    const tx = {
      omsOrder: { findUnique: jest.fn().mockResolvedValue({ outboundOrderId: null }), update: jest.fn() },
      carrierShipment: { findFirst: jest.fn(), findUnique: jest.fn() },
      carrierShipmentEvent: { create: jest.fn().mockResolvedValue({}) },
    };
    const at = new Date('2026-12-04T10:00:00.000Z');
    await recordMovementEntryInTx(tx as never, {
      omsOrderId: 'oms-1',
      eventType: 'failed_attempt',
      normalizedStatus: 'delivery_failed',
      sourceType: 'staff',
      actorId: 'user-1',
      eventTimestamp: at,
    });
    const data = tx.carrierShipmentEvent.create.mock.calls[0][0].data;
    expect(data.providerCode).toBe('manual');
    expect(data.carrierShipmentId).toBeNull();
    expect(data.isCarrierEvent).toBe(false);
    expect(data.payloadHash).toBe(
      movementEntryPayloadHash({ omsOrderId: 'oms-1', eventType: 'failed_attempt', timestamp: at, actorId: 'user-1' }),
    );
    expect(data.payloadHash).toMatch(/^[0-9a-f]{64}$/);
    expect(data.payload).toEqual({ source: 'staff', comment: null, actorId: 'user-1' });
    expect(tx.omsOrder.update).not.toHaveBeenCalled();
  });
});

describe('M1-01 (D-127) status filter and counts', () => {
  it('failed_delivery is not an own card; legacy rows count as Out for delivery', () => {
    expect(OMS_NAV_STATUS_KEYS).not.toContain('failed_delivery');
    expect(OMS_LIST_STATUS_EXPANSIONS[OmsOrderStatus.out_for_delivery]).toEqual(
      expect.arrayContaining([OmsOrderStatus.out_for_delivery, OmsOrderStatus.shipped, OmsOrderStatus.failed_delivery]),
    );
  });

  it('the failed-attempt filter is one relation `some` on Out for delivery orders', () => {
    const where = failedAttemptOrFollowUpWhere();
    expect(where.OR).toContainEqual({ carrierEvents: { some: FAILED_ATTEMPT_EVENT_WHERE } });
    expect(FAILED_ATTEMPT_EVENT_WHERE.normalizedStatus).toBe('delivery_failed');
    expect((where.status as { in: OmsOrderStatus[] }).in).toContain(OmsOrderStatus.out_for_delivery);
    expect((where.status as { in: OmsOrderStatus[] }).in).not.toContain(OmsOrderStatus.delivered);
  });

  it('buildListWhere adds the failed-attempt filter only when asked', () => {
    const svc = Object.create(OmsOrdersService.prototype) as OmsOrdersService;
    Object.assign(svc, { companyAccess: { assertCompanyAccess: () => undefined } });
    const base = { limit: 50, offset: 0, companyId: 'c1' };
    const plain = svc.buildListWhere(staff, base as never);
    const failed = svc.buildListWhere(staff, { ...base, failedAttempt: true } as never);
    expect(JSON.stringify(plain)).not.toContain('delivery_failed');
    expect(JSON.stringify(failed)).toContain('delivery_failed');
  });

  it('the date filter has no failed_delivery bucket any more', () => {
    const where = buildOmsOrderDateWhere('closed', new Date('2026-12-01'), new Date('2026-12-04'));
    expect(JSON.stringify(where)).not.toContain('failed_delivery');
  });
});
