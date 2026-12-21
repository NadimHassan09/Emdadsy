/**
 * Milestone 6: carrier events (D-016, D-023; FIN-0199..0209).
 * Carrier events go through `ShippingTrackingService.processTrackingEvent`, the exact call behind
 * `POST /shipping/webhooks/:providerCode` and the polling job. The admin order page calls
 * `CarrierEventsService` (`GET /oms/orders/:id/carrier-events`, `POST .../carrier-updates`,
 * `POST .../carrier-events/:eventId/review`); the COD status buttons call `CodRecordsService.setStatus`.
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';

import { Prisma, PrismaClient, UserRole } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { CodRecordsService } from '../../modules/cod/cod-records.service';
import { CarrierEventsService } from '../../modules/shipping/carrier-events.service';
import { ExpectedReturnHoldService } from '../../modules/inventory/expected-return-hold.service';
import { ShippingAutoReturnService } from '../../modules/shipping/shipping-auto-return.service';
import { NormalizedTrackingEvent } from '../../modules/shipping/shipping-provider.interface';
import { ShippingTrackingService } from '../../modules/shipping/shipping-tracking.service';

import { FINANCE_TEST_COMPANY_ID, seedAdminId } from './finance-fixtures';

type Case = { name: string; run: () => Promise<void> };

const FATIH = 'FATIH_CARGO';

export function m6Cases(prisma: PrismaClient): Case[] {
  const realtime = {
    emitOmsOrderEvent: () => undefined,
    emitAuditLogCreated: () => undefined,
    emitCodUpdated: () => undefined,
    emitOmsReturnEvent: () => undefined,
  } as never;
  const companyAccess = new CompanyAccessService(prisma as never);
  // Only prisma, realtime and the return hold (P-010) are used by the paths exercised here.
  const returnHold = new ExpectedReturnHoldService(prisma as never);
  const autoReturn = new ShippingAutoReturnService(prisma as never, realtime, null as never, null as never, null as never, returnHold);
  const tracking = new ShippingTrackingService(prisma as never, { get: () => undefined } as never, autoReturn, realtime, null as never);
  const carrierEvents = new CarrierEventsService(prisma as never, companyAccess, new AuditLogService(prisma as never, realtime), realtime);
  const cod = new CodRecordsService(prisma as never, companyAccess, realtime, null as never, null as never);

  async function staff(role: UserRole) {
    return {
      id: await seedAdminId(prisma),
      role,
      companyId: null,
      tenantScope: 'all' as const,
      authorizedCompanyIds: [],
      email: 'finance-suite@emdad.example',
    } as never;
  }

  async function refused(p: Promise<unknown>, status: number, message?: RegExp) {
    await assert.rejects(p, (e: { getStatus?: () => number; message?: string }) => {
      assert.equal(e.getStatus?.(), status, `HTTP ${status} expected, got ${e.getStatus?.()}: ${e.message}`);
      if (message) assert.match(e.message ?? '', message);
      return true;
    });
  }

  type Fixture = { orderId: string; outboundId: string; shipmentId: string; awb: string; codId: string | null; cleanup: () => Promise<void> };

  /** A COD order with an outbound and a live Fatih shipment, in the given state. */
  async function createShippedOrder(opts: {
    status: string;
    outboundStatus: string;
    cod?: string | null;
    deliveredAt?: Date | null;
    lastCarrierStatus?: string | null;
    /** P-010: a real product line (an order without lines is closed as fully returned at once). */
    withLine?: boolean;
  }): Promise<Fixture> {
    const createdBy = await seedAdminId(prisma);
    const tag = randomUUID().slice(0, 8);
    const amount = new Prisma.Decimal('20.00');
    const awb = `M6-${tag}`;
    const outbound = await prisma.outboundOrder.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        destinationAddress: `M6 ${tag}`,
        requiredShipDate: new Date(),
        createdBy,
        status: opts.outboundStatus,
        deliveredAt: opts.deliveredAt ?? null,
      } as never,
      select: { id: true },
    });
    const order = await prisma.omsOrder.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        status: opts.status,
        outboundOrderId: outbound.id,
        requiredShipDate: new Date(),
        paymentMethod: 'COD',
        codAmount: amount,
        currency: 'USD',
        clientReference: `M6-${tag}`,
        trackingNumber: awb,
        createdBy,
        deliveredAt: opts.deliveredAt ?? null,
        ...(opts.status === 'cancelled' ? { cancelledAt: new Date(), cancelledBy: createdBy, cancelledFromStatus: 'shipped' } : {}),
      } as never,
      select: { id: true },
    });
    const product = opts.withLine
      ? await prisma.product.create({
          data: { companyId: FINANCE_TEST_COMPANY_ID, name: `M6 product ${tag}`, sku: `M6-${tag}`, weightKg: new Prisma.Decimal(1) },
          select: { id: true },
        })
      : null;
    if (product) {
      await prisma.omsOrderLine.create({
        data: { omsOrderId: order.id, productId: product.id, requestedQuantity: new Prisma.Decimal(1), lineNumber: 1, unitPrice: amount },
      });
    }
    const provider = await prisma.shippingProvider.create({ data: { code: `M6_TEST_${tag}`, name: 'M6 test carrier' } });
    const shipment = await prisma.carrierShipment.create({
      data: {
        outboundOrderId: outbound.id,
        providerId: provider.id,
        providerCode: FATIH,
        externalAwb: awb,
        trackingNumber: awb,
        status: 'created',
        originalCarrierStatus: opts.lastCarrierStatus ?? null,
      },
      select: { id: true },
    });
    const rec = opts.cod
      ? await prisma.codRecord.create({
          data: {
            companyId: FINANCE_TEST_COMPANY_ID,
            omsOrderId: order.id,
            originalAmount: amount,
            currency: 'USD',
            status: opts.cod as never,
            accountAmount: amount,
            createdBy,
          } as never,
          select: { id: true },
        })
      : null;
    return {
      orderId: order.id,
      outboundId: outbound.id,
      shipmentId: shipment.id,
      awb,
      codId: rec?.id ?? null,
      cleanup: async () => {
        await prisma.notification.deleteMany({ where: { referenceId: order.id } });
        await prisma.carrierShipmentEvent.deleteMany({ where: { awb } });
        await prisma.omsOrder.deleteMany({ where: { id: order.id } });
        await prisma.carrierShipment.deleteMany({ where: { outboundOrderId: outbound.id } });
        await prisma.outboundOrder.deleteMany({ where: { id: outbound.id } });
        await prisma.shippingProvider.deleteMany({ where: { id: provider.id } });
        if (product) await prisma.product.deleteMany({ where: { id: product.id } });
      },
    };
  }

  function fatihEvent(
    f: Fixture,
    status: string,
    normalized: NormalizedTrackingEvent['normalizedStatus'],
    at?: Date,
    eventDescription?: string,
  ) {
    return {
      ...(eventDescription ? { eventDescription } : {}),
      providerCode: FATIH,
      externalEventId: `fatih:${f.awb}:${status}:${randomUUID()}`,
      awb: f.awb,
      eventType: status,
      originalCarrierStatus: status,
      normalizedStatus: normalized,
      timestamp: at,
      sourceType: 'webhook',
      isCarrierEvent: true,
      rawPayload: { event: 'shipment.status_changed', data: { tracking_number: f.awb, status } },
    } satisfies NormalizedTrackingEvent;
  }

  async function lastEvent(f: Fixture) {
    return prisma.carrierShipmentEvent.findFirstOrThrow({ where: { awb: f.awb }, orderBy: { createdAt: 'desc' } });
  }

  async function orderRow(f: Fixture) {
    return prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
  }

  return [
    {
      name: 'FIN-0199 a carrier webhook event is stored on the order with its classification',
      run: async () => {
        const f = await createShippedOrder({ status: 'shipped', outboundStatus: 'shipped' });
        try {
          const res = await tracking.processTrackingEvent(fatihEvent(f, 'in_transit', 'in_transit', new Date()));
          assert.equal(res.success, true);
          const e = await lastEvent(f);
          assert.equal(e.omsOrderId, f.orderId);
          assert.equal(e.classification, 'post_handover');
          assert.equal(e.needsReview, false);
          const view = await carrierEvents.list(f.orderId, await staff('wh_operator'));
          assert.equal(view.events.length, 1);
          assert.equal(view.events[0].classification, 'post_handover');
          assert.equal(view.updates.canSwitch, false, 'an operator sees the events but not the switch');
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      // P-010 (client 2026-12-20): a carrier cancel after the parcel left us is a stopped return.
      name: 'FIN-0201 + P-010 a carrier cancel after dispatch never cancels the order; it starts the return',
      run: async () => {
        const f = await createShippedOrder({ status: 'out_for_delivery', outboundStatus: 'out_for_delivery', cod: 'pending', withLine: true });
        try {
          const res = await tracking.processTrackingEvent(fatihEvent(f, 'canceled', 'cancelled', new Date()));
          assert.equal(res.action, 'carrier_return_return_created');
          const o = await orderRow(f);
          assert.equal(o.status, 'return_pending_receipt');
          assert.equal(o.cancelledAt, null);
          const draft = await prisma.omsReturn.findFirstOrThrow({ where: { omsOrderId: f.orderId }, include: { lines: true } });
          assert.equal(draft.status, 'requested', 'the warehouse still has to receive it');
          assert.equal(draft.lines.length, 1);
          const ob = await prisma.outboundOrder.findUniqueOrThrow({ where: { id: f.outboundId } });
          assert.notEqual(ob.status, 'cancelled');
          const e = await lastEvent(f);
          assert.equal(e.classification, 'post_handover');
          assert.equal(e.classificationReason, 'cancel_after_handover_return');
          assert.equal(e.normalizedStatus, 'return_created');
          assert.equal(e.needsReview, false);
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      // P-010 / D-152 (owner 2026-12-21): Babel's stop is only ever polled; the real order keeps repeating it.
      name: 'FIN-0219 + P-010 D-152 a polled Babel stop starts the return once; after staff resume the delivery the same poll never moves it back',
      run: async () => {
        const f = await createShippedOrder({ status: 'out_for_delivery', outboundStatus: 'out_for_delivery', cod: 'pending', withLine: true });
        const stopAt = new Date(Date.now() - 3_600_000);
        const poll = () =>
          tracking.processTrackingEvent({
            providerCode: 'BABEL_EXPRESS',
            awb: f.awb,
            eventType: 'ArrivedToHub',
            originalCarrierStatus: 'ArrivedToHub',
            normalizedStatus: 'in_transit',
            carrierReturnStage: 'return_created',
            eventDescription: 'تم ايقاف الشحنة',
            carrierStateText: 'بانتظار الاعادة الى المرسل',
            timestamp: stopAt,
            sourceType: 'poll',
            costSource: 'poll',
            isCarrierEvent: true,
            // The courier's position is new on every poll.
            rawPayload: { tracking: { lastLocation: { lat: Math.random() } } },
          } satisfies NormalizedTrackingEvent);
        try {
          assert.equal((await poll()).action, 'carrier_return_return_created');
          const o = await orderRow(f);
          assert.equal(o.status, 'return_pending_receipt');
          assert.equal(o.cancelledAt, null, 'never counted with the cancelled orders');
          assert.equal(o.deliveredAt, null);
          assert.equal((await poll()).action, 'skipped_duplicate');
          assert.equal(await prisma.omsReturn.count({ where: { omsOrderId: f.orderId } }), 1, 'one return');
          assert.equal(await prisma.carrierShipmentEvent.count({ where: { awb: f.awb } }), 1, 'one movement entry');

          // The customer changed their mind: staff send it out again (what "Out for delivery" does on the order page).
          await autoReturn.cancelUnconfirmedDraftReturns({ omsOrderId: f.orderId, reason: 'Auto-cancelled: admin resumed out-for-delivery.' });
          await prisma.omsOrder.update({ where: { id: f.orderId }, data: { status: 'out_for_delivery' } });
          await prisma.omsOrderEvent.create({
            data: { omsOrderId: f.orderId, companyId: FINANCE_TEST_COMPANY_ID, eventType: 'oms.out_for_delivery_resumed', createdBy: await seedAdminId(prisma), payload: {} },
          });
          await poll();
          assert.equal((await orderRow(f)).status, 'out_for_delivery', 'the staff decision stands');
          assert.equal(await prisma.omsReturn.count({ where: { omsOrderId: f.orderId, status: 'requested' } }), 0);
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'FIN-0201 a carrier cancel reporting a lost parcel never cancels the order; it is flagged and staff are notified',
      run: async () => {
        const f = await createShippedOrder({ status: 'out_for_delivery', outboundStatus: 'out_for_delivery', cod: 'pending' });
        try {
          const res = await tracking.processTrackingEvent(fatihEvent(f, 'canceled', 'cancelled', new Date(), 'Cancelled: parcel lost'));
          assert.equal(res.action, 'carrier_event_ambiguous_flagged');
          const o = await orderRow(f);
          assert.equal(o.status, 'out_for_delivery');
          assert.equal(o.cancelledAt, null);
          const ob = await prisma.outboundOrder.findUniqueOrThrow({ where: { id: f.outboundId } });
          assert.equal(ob.status, 'out_for_delivery');
          const e = await lastEvent(f);
          assert.equal(e.classification, 'ambiguous');
          assert.equal(e.classificationReason, 'cancel_after_handover');
          assert.equal(e.needsReview, true);
          assert.ok((await prisma.notification.count({ where: { referenceId: f.orderId, type: 'carrier_event_flagged' } })) >= 1);
          const view = await carrierEvents.list(f.orderId, await staff('super_admin'));
          assert.equal(view.openFlags, 1);
          await carrierEvents.review(f.orderId, e.id, await staff('wh_manager'), { note: 'called Fatih' });
          assert.equal((await carrierEvents.list(f.orderId, await staff('super_admin'))).openFlags, 0);
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'FIN-0202 a carrier cancel before handover still unlinks the shipment and never cancels the order',
      run: async () => {
        const f = await createShippedOrder({ status: 'ready_to_ship', outboundStatus: 'ready_to_ship' });
        try {
          const res = await tracking.processTrackingEvent(fatihEvent(f, 'canceled', 'cancelled', new Date()));
          assert.equal(res.action, 'pre_dispatch_carrier_failure_unlocked');
          const s = await prisma.carrierShipment.findUniqueOrThrow({ where: { id: f.shipmentId } });
          assert.ok(s.supersededAt, 'the shipment is superseded (unlinked)');
          assert.equal(s.status, 'failed');
          const o = await orderRow(f);
          assert.notEqual(o.status, 'cancelled');
          assert.equal((await lastEvent(f)).classification, 'pre_handover');
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'FIN-0200 a carrier event on a cancelled order is recorded only',
      run: async () => {
        const f = await createShippedOrder({ status: 'cancelled', outboundStatus: 'cancelled' });
        try {
          const res = await tracking.processTrackingEvent(fatihEvent(f, 'delivered', 'delivered', new Date()));
          assert.equal(res.action, 'order_cancelled_event_recorded');
          const o = await orderRow(f);
          assert.equal(o.status, 'cancelled');
          assert.equal(o.deliveredAt, null);
          const e = await lastEvent(f);
          assert.equal(e.status, 'recorded_order_cancelled');
          assert.equal(e.needsReview, true);
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'FIN-0209 stopping carrier updates needs super_admin or wh_manager and a reason; events are then recorded, not applied',
      run: async () => {
        const f = await createShippedOrder({ status: 'out_for_delivery', outboundStatus: 'out_for_delivery' });
        try {
          await refused(carrierEvents.setUpdates(f.orderId, await staff('wh_operator'), { enabled: false, reason: 'test' }), 403);
          await refused(carrierEvents.setUpdates(f.orderId, await staff('finance'), { enabled: false, reason: 'test' }), 403);
          await refused(carrierEvents.setUpdates(f.orderId, await staff('super_admin'), { enabled: false, reason: ' a ' }), 400);
          assert.equal((await orderRow(f)).carrierUpdatesDisabledAt, null);

          await carrierEvents.setUpdates(f.orderId, await staff('wh_manager'), { enabled: false, reason: 'carrier sends wrong statuses' });
          const stopped = await orderRow(f);
          assert.ok(stopped.carrierUpdatesDisabledAt);
          assert.equal(stopped.carrierUpdatesDisabledReason, 'carrier sends wrong statuses');
          assert.equal(stopped.carrierUpdatesDisabledAuto, false);

          const res = await tracking.processTrackingEvent(fatihEvent(f, 'delivered', 'delivered', new Date()));
          assert.equal(res.action, 'carrier_updates_disabled_recorded');
          assert.equal((await orderRow(f)).status, 'out_for_delivery', 'the delivered event was not applied');
          assert.equal((await lastEvent(f)).status, 'ignored_updates_disabled');

          await carrierEvents.setUpdates(f.orderId, await staff('super_admin'), { enabled: true, reason: 'carrier fixed its feed' });
          const view = await carrierEvents.list(f.orderId, await staff('super_admin'));
          assert.equal(view.updates.enabled, true);
          assert.equal(view.updates.missedCount, 1, 'the missed event is shown');
          assert.equal((await orderRow(f)).status, 'out_for_delivery', 'the missed event is not replayed');
          const audit = await prisma.$queryRaw<{ action: string }[]>`
            SELECT action FROM audit_logs
            WHERE resource_id = ${f.orderId}::uuid
              AND action IN ('OMS_CARRIER_UPDATES_DISABLED', 'OMS_CARRIER_UPDATES_ENABLED')`;
          assert.equal(audit.length, 2);
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'FIN-0209 a COD set to Available stops carrier updates automatically; restarting is refused while it stays Available',
      run: async () => {
        const f = await createShippedOrder({ status: 'delivered', outboundStatus: 'delivered', cod: 'pending', deliveredAt: new Date() });
        try {
          await cod.setStatus(f.codId!, await staff('super_admin'), 'available' as never);
          const o = await orderRow(f);
          assert.ok(o.carrierUpdatesDisabledAt, 'updates stopped');
          assert.equal(o.carrierUpdatesDisabledAuto, true);
          await refused(
            carrierEvents.setUpdates(f.orderId, await staff('super_admin'), { enabled: true, reason: 'try again' }),
            409,
            /COD is available/,
          );
          const res = await tracking.processTrackingEvent(fatihEvent(f, 'in_transit', 'in_transit', new Date(Date.now() + 60_000)));
          assert.equal(res.action, 'carrier_updates_disabled_recorded');
          assert.equal((await orderRow(f)).status, 'delivered');
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'FIN-0208 a later carrier event corrects Delivered: the order leaves Delivered and its COD is invalidated',
      run: async () => {
        const deliveredAt = new Date(Date.now() - 3_600_000);
        const f = await createShippedOrder({ status: 'delivered', outboundStatus: 'delivered', cod: 'pending', deliveredAt });
        try {
          const res = await tracking.processTrackingEvent(fatihEvent(f, 'in_transit', 'in_transit', new Date()));
          assert.equal(res.action, 'delivery_corrected_by_carrier');
          const o = await orderRow(f);
          // M1-01 (D-127): a correction lands on Out for delivery (was 'shipped'); the outbound order
          // keeps its own 'shipped' status.
          assert.equal(o.status, 'out_for_delivery');
          assert.equal(o.deliveredAt, null);
          const ob = await prisma.outboundOrder.findUniqueOrThrow({ where: { id: f.outboundId } });
          assert.equal(ob.status, 'shipped');
          const c = await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codId! } });
          assert.equal(c.status, 'invalidated');
          assert.equal(await prisma.omsOrderEvent.count({ where: { omsOrderId: f.orderId, eventType: 'carrier.delivery_corrected' } }), 1);

          // An event older than the delivery is still a blocked regression.
          const g = await createShippedOrder({ status: 'delivered', outboundStatus: 'delivered', cod: 'pending', deliveredAt });
          try {
            await tracking.processTrackingEvent(fatihEvent(g, 'in_transit', 'in_transit', new Date(deliveredAt.getTime() - 60_000)));
            assert.equal((await orderRow(g)).status, 'delivered');
            assert.equal((await prisma.codRecord.findUniqueOrThrow({ where: { id: g.codId! } })).status, 'pending');
          } finally {
            await g.cleanup();
          }
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'FIN-0208 a carrier correction of Delivered whose COD is paid out is refused and flagged; nothing changes',
      run: async () => {
        const deliveredAt = new Date(Date.now() - 3_600_000);
        const f = await createShippedOrder({ status: 'delivered', outboundStatus: 'delivered', cod: 'paid_out', deliveredAt });
        try {
          const res2 = await tracking.processTrackingEvent(fatihEvent(f, 'in_transit', 'in_transit', new Date()));
          assert.equal(res2.action, 'delivery_correction_blocked_flagged');
          const o = await orderRow(f);
          assert.equal(o.status, 'delivered');
          assert.ok(o.deliveredAt);
          assert.equal((await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codId! } })).status, 'paid_out');
          assert.equal((await lastEvent(f)).needsReview, true);
        } finally {
          await f.cleanup();
        }
      },
    },
  ];
}
