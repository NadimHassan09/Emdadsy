/**
 * Owner 2026-12-11 (memo item 1): the "Add movement entry" and "Record failed attempt" paths refuse a
 * journey step that repeats, goes back, or follows a closing step. Mocks only.
 */
import 'reflect-metadata';
import { OmsOrderStatus } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { OmsOrdersService } from './oms-orders.service';

const staff: AuthPrincipal = {
  id: 'user-admin',
  email: 'admin@test.com',
  role: 'super_admin',
  companyId: null,
  tenantScope: 'all',
  authorizedCompanyIds: [],
};

type Row = {
  status?: string;
  isCarrierEvent: boolean;
  eventType: string;
  normalizedStatus: string;
  providerCode?: string;
  eventDescription?: string;
  notes?: string;
  classificationReason?: string;
};
const staffRow = (key: string): Row => ({ isCarrierEvent: false, eventType: 'staff_entry', normalizedStatus: key });
const carrierRow = (status: string): Row => ({ isCarrierEvent: true, eventType: status, normalizedStatus: status, providerCode: 'SILA_SY' });

function makeOrders(rows: Row[], restartAt: Date | null = null) {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    omsOrder: { findUnique: jest.fn().mockResolvedValue({ outboundOrderId: 'out-1' }), update: jest.fn() },
    carrierShipment: {
      findFirst: jest.fn().mockResolvedValue({ id: 'ship-1', providerCode: 'SILA_SY', externalAwb: 'EXT', trackingNumber: 'AWB-1' }),
      findUnique: jest.fn(),
    },
    carrierShipmentEvent: { create: jest.fn().mockResolvedValue({ id: 'ev-1' }), findMany: jest.fn().mockResolvedValue(rows) },
    omsOrderEvent: { findFirst: jest.fn().mockResolvedValue(restartAt ? { createdAt: restartAt } : null) },
  };
  const prisma = { $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
  const events = { record: jest.fn().mockResolvedValue(undefined) };
  const realtime = { emitOmsOrderEvent: jest.fn() };
  const autoReturn = { cancelUnconfirmedDraftReturns: jest.fn().mockResolvedValue({ cancelledIds: [] }) };
  const svc = Object.create(OmsOrdersService.prototype) as OmsOrdersService & Record<string, unknown>;
  Object.assign(svc, { prisma, events, realtime, autoReturn });
  const order = { id: 'oms-1', companyId: 'c1', status: OmsOrderStatus.out_for_delivery, outboundOrderId: 'out-1', lines: [] };
  (svc as unknown as { resolveOrder: unknown }).resolveOrder = jest.fn().mockResolvedValue(order);
  return { svc, tx, events };
}

describe('Owner 2026-12-11 movement sequence through the service', () => {
  it('refuses "Returned, the customer refused" a second time (409), writes nothing', async () => {
    const { svc, tx, events } = makeOrders([staffRow('returned_customer_refused')]);
    await expect(svc.addMovementEntry('oms-1', staff, { labelKey: 'returned_customer_refused' })).rejects.toBeInstanceOf(
      InvalidStateException,
    );
    // P-010: "refused" now opens the return leg; a second one is refused as already in the movement.
    await expect(svc.addMovementEntry('oms-1', staff, { labelKey: 'returned_customer_refused' })).rejects.toThrow(/already in the shipment movement/);
    expect(tx.carrierShipmentEvent.create).not.toHaveBeenCalled();
    expect(events.record).not.toHaveBeenCalled();
  });

  it('refuses "Left the main warehouse" after "Arrived at the delivery city"', async () => {
    const { svc, tx } = makeOrders([staffRow('arrived_delivery_city')]);
    await expect(svc.addMovementEntry('oms-1', staff, { labelKey: 'left_main_warehouse' })).rejects.toThrow(
      /cannot be added after "Arrived at the delivery city"/,
    );
    expect(tx.carrierShipmentEvent.create).not.toHaveBeenCalled();
  });

  it('refuses a staff step that a carrier event already passed', async () => {
    const { svc } = makeOrders([carrierRow('out_for_delivery')]);
    await expect(svc.addMovementEntry('oms-1', staff, { labelKey: 'arrived_delivery_city' })).rejects.toBeInstanceOf(
      InvalidStateException,
    );
  });

  it('accepts the next step and repeated contact attempts', async () => {
    const a = makeOrders([staffRow('left_main_warehouse')]);
    await a.svc.addMovementEntry('oms-1', staff, { labelKey: 'arrived_delivery_city' });
    expect(a.tx.carrierShipmentEvent.create).toHaveBeenCalledTimes(1);

    const b = makeOrders([staffRow('contacted_no_answer'), staffRow('contacted_no_answer')]);
    await b.svc.addMovementEntry('oms-1', staff, { labelKey: 'contacted_no_answer' });
    expect(b.tx.carrierShipmentEvent.create).toHaveBeenCalledTimes(1);
  });

  it('a custom movement is accepted even after the shipment was closed', async () => {
    const { svc, tx } = makeOrders([carrierRow('delivered')]);
    await svc.addMovementEntry('oms-1', staff, { customLabel: 'Customer called the office' });
    expect(tx.carrierShipmentEvent.create).toHaveBeenCalledTimes(1);
  });

  it('a carrier event that was stored but not applied does not close the journey', async () => {
    const { svc, tx } = makeOrders([{ ...carrierRow('delivered'), status: 'recorded_order_cancelled' }]);
    await svc.addMovementEntry('oms-1', staff, { labelKey: 'arrived_delivery_city' });
    expect(tx.carrierShipmentEvent.create).toHaveBeenCalledTimes(1);
  });

  it('"Record failed attempt" is refused after a closing step, accepted again and again before it', async () => {
    const closed = makeOrders([staffRow('returned_customer_refused')]);
    await expect(closed.svc.markFailedDelivery('oms-1', staff)).rejects.toBeInstanceOf(InvalidStateException);
    expect(closed.tx.carrierShipmentEvent.create).not.toHaveBeenCalled();

    const open = makeOrders([{ isCarrierEvent: false, eventType: 'failed_attempt', normalizedStatus: 'delivery_failed' }]);
    await open.svc.markFailedDelivery('oms-1', staff);
    expect(open.tx.carrierShipmentEvent.create).toHaveBeenCalledTimes(1);
  });

  // P-010 (Neon round 3): a carrier cancel after the parcel left us is a stopped return and closes the
  // delivery steps; a lost/damaged cancel, or our own Sila cancel its courier has not confirmed, does not.
  it('a carrier cancel after out for delivery closes the delivery steps; a lost or unconfirmed one does not', async () => {
    const cancel = (extra: Partial<Row> = {}): Row => ({ ...carrierRow('cancelled'), ...extra });

    const stopped = makeOrders([carrierRow('out_for_delivery'), cancel()]);
    await expect(stopped.svc.addMovementEntry('oms-1', staff, { labelKey: 'contacted_no_answer' })).rejects.toThrow(
      /closed by "Shipment stopped and marked as a return"/,
    );

    const lost = makeOrders([carrierRow('out_for_delivery'), cancel({ eventDescription: 'تم إلغاء الشحنة', notes: 'الشحنة مفقودة' })]);
    await lost.svc.addMovementEntry('oms-1', staff, { labelKey: 'contacted_no_answer' });
    expect(lost.tx.carrierShipmentEvent.create).toHaveBeenCalledTimes(1);

    const pending = makeOrders([carrierRow('out_for_delivery'), cancel({ classificationReason: 'cancel_pending_courier_confirmation' })]);
    await pending.svc.addMovementEntry('oms-1', staff, { labelKey: 'contacted_no_answer' });
    expect(pending.tx.carrierShipmentEvent.create).toHaveBeenCalledTimes(1);
  });

  it('only rows of the active shipment written after the latest restart count', async () => {
    const restartAt = new Date('2026-12-10T10:00:00.000Z');
    const { svc, tx } = makeOrders([], restartAt);
    await svc.addMovementEntry('oms-1', staff, { labelKey: 'left_main_warehouse' });
    expect(tx.omsOrderEvent.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          omsOrderId: 'oms-1',
          eventType: { in: expect.arrayContaining(['oms.delivery_reverted', 'return.rollback_to_out_for_delivery']) },
        }),
      }),
    );
    expect(tx.carrierShipmentEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          omsOrderId: 'oms-1',
          carrierShipmentId: 'ship-1',
          status: { not: 'removed_by_staff' },
          createdAt: { gt: restartAt },
        },
      }),
    );
  });

  it('the movement response marks each staff label available or not, with the reason', async () => {
    const { svc } = makeOrders([]);
    Object.assign(svc, {
      prisma: {
        carrierShipment: { findFirst: jest.fn().mockResolvedValue(null) },
        omsOrderEvent: { findFirst: jest.fn().mockResolvedValue(null) },
        carrierShipmentEvent: { findMany: jest.fn().mockResolvedValue([staffRow('arrived_delivery_city')]) },
      },
      shippingTracking: { withStoredOrderMovement: jest.fn(async (r: unknown) => r) },
    });
    (svc as unknown as { resolveOrder: jest.Mock }).resolveOrder.mockResolvedValue({
      id: 'oms-1',
      companyId: 'c1',
      status: OmsOrderStatus.out_for_delivery,
      outboundOrderId: null,
      outboundOrder: null,
      carrier: null,
      shippingProviderCode: null,
      shippingServiceId: null,
    });
    const res = (await svc.getShippingMovement('oms-1', staff)) as {
      staffLabels: Array<{ key: string; available: boolean; blockedReason?: string }>;
    };
    const byKey = Object.fromEntries(res.staffLabels.map((l) => [l.key, l]));
    expect(byKey.left_main_warehouse).toMatchObject({ available: false, blockedReason: 'out_of_order' });
    expect(byKey.arrived_delivery_city).toMatchObject({ available: false, blockedReason: 'already_used' });
    expect(byKey.contacted_no_answer).toMatchObject({ available: true });
    expect(byKey.returned_customer_refused).toMatchObject({ available: true });
  });

  it('D-156 savedOnly: the stored steps, without asking the carrier; without it the carrier is asked', async () => {
    const { svc } = makeOrders([]);
    const history = jest.fn().mockResolvedValue({ providerCode: 'SILA_SY', events: [], message: 'x' });
    Object.assign(svc, {
      prisma: {
        carrierShipment: {
          findFirst: jest.fn().mockResolvedValue({ id: 'ship-1', status: 'created', externalAwb: 'A1', trackingNumber: 'A1', providerCode: 'SILA_SY', rawResultMeta: null }),
        },
        omsOrderEvent: { findFirst: jest.fn().mockResolvedValue(null) },
        carrierShipmentEvent: { findMany: jest.fn().mockResolvedValue([]) },
      },
      shippingTracking: { withStoredOrderMovement: jest.fn(async (r: object) => ({ ...r, stored: true })), getShipmentTrackingHistory: history },
    });
    (svc as unknown as { resolveOrder: jest.Mock }).resolveOrder.mockResolvedValue({
      id: 'oms-1', companyId: 'c1', status: OmsOrderStatus.out_for_delivery, outboundOrderId: 'out-1', outboundOrder: null, carrier: null, shippingProviderCode: 'SILA_SY', shippingServiceId: null,
    });
    const saved = (await svc.getShippingMovement('oms-1', staff, { savedOnly: true })) as Record<string, unknown>;
    expect(saved.stored).toBe(true);
    expect(saved.message).toBeUndefined();
    expect(history).not.toHaveBeenCalled();
    await svc.getShippingMovement('oms-1', staff);
    expect(history).toHaveBeenCalledTimes(1);
  });
});
