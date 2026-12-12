/**
 * Post-release carrier catch-up (2026-12-12). During a release window Nginx answers every request,
 * carrier webhooks included, with 503. Whether a carrier retries is unknown, but the 10-minute poll
 * still stores the carrier's status (store-only, M1-01b), so after `open` an order can stay behind.
 *   CU1 a delivered webhook missed in the window: the poll stored it, the report lists it (not for a
 *       later window start), and apply moves the order exactly like the webhook moves a twin order.
 *   CU2 applying again changes nothing (no second COD, no second row).
 *   CU3 an order that became returned / cancelled after the poll: listed as blocked, apply refuses.
 *   CU4 a delivered order whose COD was paid out, with a polled return: blocked, nothing changes.
 *   CU5 roles: wh_manager reads the report, only super_admin applies; other roles are refused.
 *   CU6 a superseded shipment's poll is never listed or applied.
 *   CU7 a selection gives one result per order; CU8 the window start is checked.
 * No live carrier is called: the poll's carrier answer is mocked. Rows are removed in `finally`.
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';

import { Prisma, PrismaClient, UserRole } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { CodRecordsService } from '../../modules/cod/cod-records.service';
import { ReleaseCatchUpService } from '../../modules/shipping/release-catch-up.service';
import { ShippingAutoReturnService } from '../../modules/shipping/shipping-auto-return.service';
import { NormalizedTrackingEvent } from '../../modules/shipping/shipping-provider.interface';
import { ShippingTrackingService } from '../../modules/shipping/shipping-tracking.service';

import { FINANCE_TEST_COMPANY_ID, seedAdminId } from './finance-fixtures';

type Case = { name: string; run: () => Promise<void> };

const FATIH = 'FATIH_CARGO';
const status = (e: unknown) => (e as { getStatus?: () => number }).getStatus?.();

export function catchUpCases(prisma: PrismaClient): Case[] {
  const realtime = {
    emitOmsOrderEvent: () => undefined,
    emitAuditLogCreated: () => undefined,
    emitInventoryChanged: () => undefined,
    emitCodUpdated: () => undefined,
    emitOmsReturnEvent: () => undefined,
  } as never;
  const audit = new AuditLogService(prisma as never, realtime);
  // A real COD service, so "same COD outcome as the webhook" compares a generated COD, not two failures.
  const cod = new CodRecordsService(prisma as never, new CompanyAccessService(prisma as never), realtime, {} as never, { get: () => undefined } as never);
  const autoReturn = new ShippingAutoReturnService(prisma as never, realtime, null as never, null as never, cod, null as never);

  let polled: NormalizedTrackingEvent | null = null;
  const registry = { get: () => ({ pollTracking: async () => polled }) } as never;
  const tracking = new ShippingTrackingService(prisma as never, registry, autoReturn, realtime, { decrypt: (s: string) => s } as never);
  const catchUp = new ReleaseCatchUpService(prisma as never, tracking, audit);

  /** The staff actor is NOT the order's creator, so the test can tell who applied it. */
  async function staff(role: UserRole = 'super_admin') {
    const creator = await seedAdminId(prisma);
    const other = await prisma.user.findFirst({ where: { id: { not: creator } }, select: { id: true } });
    if (!other) throw new Error('The seed needs a second user for the catch-up suite.');
    return {
      id: other.id,
      role,
      companyId: null,
      tenantScope: 'all' as const,
      authorizedCompanyIds: [],
      email: 'catchup-suite@emdad.example',
    } as never as { id: string };
  }

  type Fixture = {
    orderId: string;
    outboundId: string;
    shipmentId: string;
    awb: string;
    orderNumber: string;
    cleanup: () => Promise<void>;
  };

  async function createOrder(opts: { status?: string; outboundStatus?: string } = {}): Promise<Fixture> {
    const createdBy = await seedAdminId(prisma);
    const tag = randomUUID().slice(0, 8);
    const awb = `CATCHUP-${tag}`;
    const delivered = opts.status === 'delivered';
    const outbound = await prisma.outboundOrder.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        destinationAddress: `CATCHUP ${tag}`,
        requiredShipDate: new Date(),
        createdBy,
        status: opts.outboundStatus ?? (delivered ? 'delivered' : 'shipped'),
        shippedAt: new Date(),
      } as never,
      select: { id: true },
    });
    const order = await prisma.omsOrder.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        status: opts.status ?? 'out_for_delivery',
        outboundOrderId: outbound.id,
        requiredShipDate: new Date(),
        paymentMethod: 'COD',
        codAmount: new Prisma.Decimal('20.00'),
        currency: 'USD',
        clientReference: `CATCHUP-${tag}`,
        trackingNumber: awb,
        outForDeliveryAt: new Date(),
        deliveredAt: delivered ? new Date() : null,
        createdBy,
      } as never,
      select: { id: true, orderNumber: true },
    });
    const provider = await prisma.shippingProvider.create({ data: { code: `CATCHUP_TEST_${tag}`, name: 'Catch-up test carrier' } });
    await prisma.shippingProviderConnection.create({
      data: { providerId: provider.id, status: 'connected', encryptedUsername: 'x', encryptedPassword: 'y' },
    });
    const shipment = await prisma.carrierShipment.create({
      data: {
        outboundOrderId: outbound.id,
        providerId: provider.id,
        providerCode: FATIH,
        externalAwb: awb,
        trackingNumber: awb,
        status: 'created',
      },
      select: { id: true },
    });
    return {
      orderId: order.id,
      outboundId: outbound.id,
      shipmentId: shipment.id,
      awb,
      orderNumber: order.orderNumber,
      cleanup: async () => {
        await prisma.notification.deleteMany({ where: { referenceId: order.id } });
        await prisma.carrierShipmentEvent.deleteMany({ where: { OR: [{ omsOrderId: order.id }, { awb }] } });
        await prisma.omsOrderEvent.deleteMany({ where: { omsOrderId: order.id } });
        await prisma.omsReturn.deleteMany({ where: { omsOrderId: order.id } });
        await prisma.codRecord.deleteMany({ where: { omsOrderId: order.id } });
        await prisma.omsOrder.deleteMany({ where: { id: order.id } });
        await prisma.carrierShipment.deleteMany({ where: { outboundOrderId: outbound.id } });
        await prisma.outboundOrder.deleteMany({ where: { id: outbound.id } });
        await prisma.shippingProvider.deleteMany({ where: { id: provider.id } });
      },
    };
  }

  function fatihEvent(f: Fixture, raw: string, normalized: NormalizedTrackingEvent['normalizedStatus'], source: 'webhook' | 'poll') {
    return {
      providerCode: FATIH,
      externalEventId: `fatih:${f.awb}:${raw}:${randomUUID()}`,
      awb: f.awb,
      eventType: raw,
      originalCarrierStatus: raw,
      normalizedStatus: normalized,
      timestamp: new Date(),
      sourceType: source,
      isCarrierEvent: true,
      rawPayload: { event: 'shipment.status_changed', data: { tracking_number: f.awb, status: raw, n: randomUUID() } },
    } satisfies NormalizedTrackingEvent;
  }

  /** What the 10-minute job does while the site is closed: the carrier's answer is stored only. */
  async function pollDuringWindow(f: Fixture, raw: string, normalized: NormalizedTrackingEvent['normalizedStatus']) {
    polled = fatihEvent(f, raw, normalized, 'poll');
    try {
      const res = await tracking.syncShipmentByAwb(f.awb, FATIH);
      assert.equal(res.message, 'poll_stored_only', 'the poll stores and never applies');
    } finally {
      polled = null;
    }
  }

  const orderRow = (f: Fixture) => prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
  const outboundRow = (f: Fixture) => prisma.outboundOrder.findUniqueOrThrow({ where: { id: f.outboundId } });
  const processedRows = (f: Fixture) => prisma.carrierShipmentEvent.findMany({ where: { awb: f.awb, status: 'processed' } });
  const codCount = (f: Fixture) => prisma.codRecord.count({ where: { omsOrderId: f.orderId } });
  const windowStart = () => new Date(Date.now() - 5 * 60_000).toISOString();
  const rowFor = async (f: Fixture, since: string, user?: unknown) =>
    (await catchUp.report((user ?? (await staff())) as never, { since })).rows.find((r) => r.orderId === f.orderId);

  return [
    {
      name: 'Catch-up CU1 a delivered webhook missed during the window: listed from the poll, applied exactly like the webhook, by the staff actor',
      run: async () => {
        const a = await createOrder();
        const twin = await createOrder();
        try {
          const since = windowStart();
          await pollDuringWindow(a, 'delivered', 'delivered');
          assert.equal((await orderRow(a)).status, 'out_for_delivery', 'the order stayed behind the carrier');

          const row = await rowFor(a, since);
          assert.ok(row, 'the report lists the order');
          assert.equal(row.orderNumber, a.orderNumber);
          assert.equal(row.carrierCode, FATIH);
          assert.equal(row.awb, a.awb);
          assert.equal(row.orderStatus, 'out_for_delivery');
          assert.equal(row.carrierStatus, 'delivered');
          assert.equal(row.carrierRawStatus, 'delivered');
          assert.ok(row.eventAt, 'the event time is shown');
          assert.equal(row.canApply, true);
          assert.equal(row.blockedReason, null);

          // A window that started after the poll does not list it.
          const polledAt = (await prisma.carrierShipmentEvent.findFirstOrThrow({ where: { awb: a.awb } })).createdAt;
          assert.equal(await rowFor(a, new Date(polledAt.getTime() + 1).toISOString()), undefined);

          // The twin gets the real webhook: this is what apply must match.
          const hook = await tracking.processTrackingEvent(fatihEvent(twin, 'delivered', 'delivered', 'webhook'));
          assert.equal(hook.success, true);

          const admin = await staff();
          const { results } = await catchUp.apply(admin as never, { since, orderIds: [a.orderId] });
          assert.equal(results.length, 1);
          assert.equal(results[0].orderId, a.orderId);
          assert.equal(results[0].outcome, 'applied', JSON.stringify(results[0]));

          const [oa, ot] = [await orderRow(a), await orderRow(twin)];
          assert.equal(oa.status, ot.status, 'same order status as the webhook gives');
          assert.equal(oa.status, 'delivered');
          assert.ok(oa.deliveredAt, 'delivered time is set');
          assert.equal((await outboundRow(a)).status, (await outboundRow(twin)).status, 'same outbound status');
          assert.equal(await codCount(twin), 1, 'the webhook generates the COD record');
          assert.equal(await codCount(a), 1, 'so does the catch-up');
          assert.equal(oa.codStatus, ot.codStatus);

          // The applied entry: a processed carrier row, marked as caught up, with the staff note.
          const applied = await processedRows(a);
          assert.equal(applied.length, 1);
          assert.equal(applied[0].sourceType, 'release_catch_up');
          assert.equal(applied[0].notes, 'Applied after release window');
          assert.equal(applied[0].omsOrderId, a.orderId);
          // The newest one: the poll's own store-only entry wrote an earlier event of the same type.
          const ev = await prisma.omsOrderEvent.findFirstOrThrow({
            where: { omsOrderId: a.orderId, eventType: 'carrier.tracking.delivered' },
            orderBy: { createdAt: 'desc' },
          });
          assert.equal(ev.createdBy, admin.id, 'the order event names the staff actor');
          assert.equal((ev.payload as { appliedAfterReleaseWindow?: boolean }).appliedAfterReleaseWindow, true);
          const auditRows = await prisma.$queryRaw<{ n: bigint }[]>`
            SELECT count(*) AS n FROM audit_logs WHERE resource_id = ${a.orderId}::uuid AND action = 'CARRIER_CATCH_UP_APPLIED'`;
          assert.equal(Number(auditRows[0].n), 1, 'one audit row');

          // Once applied it is no longer listed.
          assert.equal(await rowFor(a, since), undefined);
        } finally {
          await a.cleanup();
          await twin.cleanup();
        }
      },
    },
    {
      name: 'Catch-up CU2 applying the same order again is idempotent: already applied, no second COD or carrier row',
      run: async () => {
        const f = await createOrder();
        try {
          const since = windowStart();
          await pollDuringWindow(f, 'delivered', 'delivered');
          const admin = await staff();
          assert.equal((await catchUp.apply(admin as never, { since, orderIds: [f.orderId] })).results[0].outcome, 'applied');
          const cod = await codCount(f);
          const rows = (await processedRows(f)).length;
          const events = await prisma.omsOrderEvent.count({ where: { omsOrderId: f.orderId } });

          const again = await catchUp.apply(admin as never, { since, orderIds: [f.orderId] });
          assert.equal(again.results[0].outcome, 'already_applied');
          assert.equal(await codCount(f), cod);
          assert.equal((await processedRows(f)).length, rows);
          assert.equal(await prisma.omsOrderEvent.count({ where: { omsOrderId: f.orderId } }), events);
          assert.equal((await orderRow(f)).status, 'delivered');
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'Catch-up CU3 delivered is never applied over an order that became returned or cancelled after the poll',
      run: async () => {
        const f = await createOrder();
        try {
          const since = windowStart();
          await pollDuringWindow(f, 'delivered', 'delivered');
          const admin = await staff();

          for (const [orderStatus, reason] of [
            ['returned', 'order_returned'],
            ['cancelled', 'order_cancelled'],
          ] as const) {
            await prisma.omsOrder.update({ where: { id: f.orderId }, data: { status: orderStatus } });
            const row = await rowFor(f, since);
            assert.ok(row, `listed while ${orderStatus}`);
            assert.equal(row.canApply, false);
            assert.equal(row.blockedReason, reason);
            assert.ok(row.blockedMessage, 'a clear message');

            const res = (await catchUp.apply(admin as never, { since, orderIds: [f.orderId] })).results[0];
            assert.equal(res.outcome, 'refused');
            assert.equal(res.reason, reason);
            const o = await orderRow(f);
            assert.equal(o.status, orderStatus, 'unchanged');
            assert.equal(o.deliveredAt, null);
            assert.equal((await processedRows(f)).length, 0, 'nothing applied');
            assert.equal(await codCount(f), 0, 'no COD');
          }
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'Catch-up CU4 a delivered order with paid-out COD and a polled return: blocked with the COD reason, nothing changes',
      run: async () => {
        const f = await createOrder({ status: 'delivered' });
        try {
          const createdBy = await seedAdminId(prisma);
          await prisma.codRecord.create({
            data: {
              companyId: FINANCE_TEST_COMPANY_ID,
              omsOrderId: f.orderId,
              originalAmount: new Prisma.Decimal('20.00'),
              currency: 'USD',
              status: 'paid_out',
              accountAmount: new Prisma.Decimal('20.00'),
              createdBy,
            },
          });
          const since = windowStart();
          await pollDuringWindow(f, 'returned', 'returned_to_sender');

          const row = await rowFor(f, since);
          assert.ok(row);
          assert.equal(row.canApply, false);
          assert.equal(row.blockedReason, 'cod_paid_out');
          assert.match(String(row.blockedMessage), /paid out|settled/i);

          const res = (await catchUp.apply((await staff()) as never, { since, orderIds: [f.orderId] })).results[0];
          assert.equal(res.outcome, 'refused');
          assert.equal(res.reason, 'cod_paid_out');
          assert.equal((await orderRow(f)).status, 'delivered');
          assert.equal(await prisma.omsReturn.count({ where: { omsOrderId: f.orderId } }), 0, 'no return started');
          assert.equal((await prisma.codRecord.findFirstOrThrow({ where: { omsOrderId: f.orderId } })).status, 'paid_out');
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'Catch-up CU5 wh_manager reads the report but cannot apply; other roles cannot read it',
      run: async () => {
        const f = await createOrder();
        try {
          const since = windowStart();
          await pollDuringWindow(f, 'delivered', 'delivered');
          const manager = await staff('wh_manager');
          assert.ok(await rowFor(f, since, manager), 'wh_manager sees the report');
          await assert.rejects(catchUp.apply(manager as never, { since, orderIds: [f.orderId] }), (e) => status(e) === 403);
          for (const role of ['wh_operator', 'finance', 'viewer'] as const) {
            await assert.rejects(catchUp.report((await staff(role)) as never, { since }), (e) => status(e) === 403);
            await assert.rejects(catchUp.apply((await staff(role)) as never, { since, orderIds: [f.orderId] }), (e) => status(e) === 403);
          }
          assert.equal((await orderRow(f)).status, 'out_for_delivery', 'nothing applied');
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'Catch-up CU6 a superseded shipment (re-shipped order) is never listed or applied',
      run: async () => {
        const f = await createOrder();
        try {
          const since = windowStart();
          await pollDuringWindow(f, 'delivered', 'delivered');
          await prisma.carrierShipment.update({ where: { id: f.shipmentId }, data: { supersededAt: new Date() } });
          assert.equal(await rowFor(f, since), undefined);
          const res = (await catchUp.apply((await staff()) as never, { since, orderIds: [f.orderId] })).results[0];
          assert.equal(res.outcome, 'nothing_to_apply');
          assert.equal((await orderRow(f)).status, 'out_for_delivery');
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'Catch-up CU7 a selection of two orders gives one result per order (one applied, one refused)',
      run: async () => {
        const ok = await createOrder();
        const blocked = await createOrder();
        try {
          const since = windowStart();
          await pollDuringWindow(ok, 'delivered', 'delivered');
          await pollDuringWindow(blocked, 'delivered', 'delivered');
          await prisma.omsOrder.update({ where: { id: blocked.orderId }, data: { status: 'cancelled' } });
          const { results } = await catchUp.apply((await staff()) as never, { since, orderIds: [ok.orderId, blocked.orderId] });
          assert.deepEqual(
            results.map((r) => [r.orderId, r.outcome]),
            [
              [ok.orderId, 'applied'],
              [blocked.orderId, 'refused'],
            ],
          );
          assert.equal((await orderRow(ok)).status, 'delivered');
          assert.equal((await orderRow(blocked)).status, 'cancelled');
        } finally {
          await ok.cleanup();
          await blocked.cleanup();
        }
      },
    },
    {
      name: 'Catch-up CU8 the window start must be a valid time, not in the future, at most 30 days back; apply needs at least one order',
      run: async () => {
        const admin = await staff();
        for (const since of ['not-a-date', new Date(Date.now() + 3_600_000).toISOString(), new Date(Date.now() - 31 * 86_400_000).toISOString()]) {
          await assert.rejects(catchUp.report(admin as never, { since }), (e) => status(e) === 400, since);
        }
        await assert.rejects(catchUp.apply(admin as never, { since: windowStart(), orderIds: [] }), (e) => status(e) === 400);
      },
    },
  ];
}
