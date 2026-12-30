/**
 * M1-01b / D-127 (REMAINING-WORK-AGREED.md section 3): movement labels, staff entries, the per-carrier
 * webhook switch (FIN-0220) and store-only polling (FIN-0219).
 *   D1 carrier switch off: a webhook is stored, the order stays Out for delivery, no COD is made;
 *      switch on: the next webhook applies. The switch is audited and nothing is replayed.
 *   D2 store-only sync: the sync the 10-minute job calls stores a polled event and changes nothing.
 *   D3 staff entry with a comment: one entry, the status is unchanged, the client API shows the label only.
 *   D4 migration: webhooks_enabled defaults to true for existing carriers; running the SQL twice is safe.
 * Every case calls the services the webhook endpoint, the buttons and the client portal call. Rows are
 * removed in `finally`; the FATIH_CARGO switch is put back to what it was.
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Prisma, PrismaClient, UserRole } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { ClientOmsOrdersService } from '../../modules/client-portal/oms/client-oms-orders.service';
import { OmsOrderEventsService } from '../../modules/oms/oms-order-events.service';
import { OmsOrdersService } from '../../modules/oms/oms-orders.service';
import { OmsOutboundSyncService } from '../../modules/oms/oms-outbound-sync.service';
import { OrderAllocationService } from '../../modules/oms/order-allocation.service';
import { CarrierEventsService } from '../../modules/shipping/carrier-events.service';
import { ShippingAutoReturnService } from '../../modules/shipping/shipping-auto-return.service';
import { NormalizedTrackingEvent } from '../../modules/shipping/shipping-provider.interface';
import { ShippingTrackingService } from '../../modules/shipping/shipping-tracking.service';
import { CodRecordsService } from '../../modules/cod/cod-records.service';

import { FINANCE_TEST_COMPANY_ID, seedAdminId } from './finance-fixtures';

type Case = { name: string; run: () => Promise<void> };

const FATIH = 'FATIH_CARGO';

export function m101bCases(prisma: PrismaClient): Case[] {
  const realtime = {
    emitOmsOrderEvent: () => undefined,
    emitAuditLogCreated: () => undefined,
    emitInventoryChanged: () => undefined,
    emitCodUpdated: () => undefined,
    emitOmsReturnEvent: () => undefined,
  } as never;
  const companyAccess = new CompanyAccessService(prisma as never);
  const audit = new AuditLogService(prisma as never, realtime);
  const autoReturn = new ShippingAutoReturnService(prisma as never, realtime, null as never, null as never, null as never, null as never);

  // The sync's carrier answer is mocked: no live carrier is ever called.
  let polled: NormalizedTrackingEvent | null = null;
  const registry = {
    get: () => ({ pollTracking: async () => polled }),
  } as never;
  const tracking = new ShippingTrackingService(prisma as never, registry, autoReturn, realtime, { decrypt: (s: string) => s } as never);
  const carrierEvents = new CarrierEventsService(prisma as never, companyAccess, audit, realtime);

  const events = new OmsOrderEventsService(prisma as never);
  const allocation = new OrderAllocationService({ get: () => 'false' } as never, events);
  const n = null as never;
  const sync = new OmsOutboundSyncService(prisma as never, events, allocation, realtime, n);
  const cod = new CodRecordsService(prisma as never, companyAccess, realtime, {} as never, { get: () => undefined } as never);
  const orders = new OmsOrdersService(
    prisma as never,
    n, // outbound
    companyAccess,
    allocation,
    events,
    sync,
    realtime,
    cod,
    n, // shipping
    tracking,
    n, // geo
    { cancelUnconfirmedDraftReturns: async () => ({ cancelledIds: [] }) } as never,
    n, // shippingFees
    n, // billingAccess
    n, // omsReturns
    audit,
  );
  const clientOrders = new ClientOmsOrdersService(prisma as never, orders, null as never);

  async function staff(role: UserRole = 'super_admin') {
    return {
      id: await seedAdminId(prisma),
      role,
      companyId: null,
      tenantScope: 'all' as const,
      authorizedCompanyIds: [],
      email: 'finance-suite@emdad.example',
    } as never;
  }

  async function clientPrincipal() {
    return {
      id: await seedAdminId(prisma),
      email: null,
      fullName: 'Finance suite',
      role: 'client_admin' as const,
      companyId: FINANCE_TEST_COMPANY_ID,
      companyName: 'QA',
    };
  }

  type Fixture = { orderId: string; outboundId: string; awb: string; cleanup: () => Promise<void> };

  /** An order Out for delivery (outbound shipped) with a live Fatih shipment and a connected throwaway provider row. */
  async function createOrder(opts: { withShipment?: boolean } = {}): Promise<Fixture> {
    const withShipment = opts.withShipment !== false;
    const createdBy = await seedAdminId(prisma);
    const tag = randomUUID().slice(0, 8);
    const awb = `M101B-${tag}`;
    const outbound = await prisma.outboundOrder.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        destinationAddress: `M101B ${tag}`,
        requiredShipDate: new Date(),
        createdBy,
        status: 'shipped',
        shippedAt: new Date(),
      } as never,
      select: { id: true },
    });
    const order = await prisma.omsOrder.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        status: 'out_for_delivery',
        outboundOrderId: outbound.id,
        requiredShipDate: new Date(),
        paymentMethod: 'COD',
        codAmount: new Prisma.Decimal('20.00'),
        currency: 'USD',
        clientReference: `M101B-${tag}`,
        trackingNumber: withShipment ? awb : null,
        outForDeliveryAt: new Date(),
        createdBy,
      } as never,
      select: { id: true },
    });
    const provider = withShipment
      ? await prisma.shippingProvider.create({ data: { code: `M101B_TEST_${tag}`, name: 'M1-01b test carrier' } })
      : null;
    if (provider) {
      await prisma.shippingProviderConnection.create({
        data: { providerId: provider.id, status: 'connected', encryptedUsername: 'x', encryptedPassword: 'y' },
      });
      await prisma.carrierShipment.create({
        data: {
          outboundOrderId: outbound.id,
          providerId: provider.id,
          providerCode: FATIH,
          externalAwb: awb,
          trackingNumber: awb,
          status: 'created',
        },
      });
    }
    return {
      orderId: order.id,
      outboundId: outbound.id,
      awb,
      cleanup: async () => {
        await prisma.notification.deleteMany({ where: { referenceId: order.id } });
        await prisma.carrierShipmentEvent.deleteMany({ where: { OR: [{ omsOrderId: order.id }, { awb }] } });
        await prisma.omsOrderEvent.deleteMany({ where: { omsOrderId: order.id } });
        await prisma.codRecord.deleteMany({ where: { omsOrderId: order.id } });
        await prisma.omsOrder.deleteMany({ where: { id: order.id } });
        await prisma.carrierShipment.deleteMany({ where: { outboundOrderId: outbound.id } });
        await prisma.outboundOrder.deleteMany({ where: { id: outbound.id } });
        if (provider) await prisma.shippingProvider.deleteMany({ where: { id: provider.id } });
      },
    };
  }

  function fatihEvent(f: Fixture, status: string, normalized: NormalizedTrackingEvent['normalizedStatus'], source: 'webhook' | 'poll') {
    return {
      providerCode: FATIH,
      externalEventId: `fatih:${f.awb}:${status}:${randomUUID()}`,
      awb: f.awb,
      eventType: status,
      originalCarrierStatus: status,
      normalizedStatus: normalized,
      timestamp: new Date(),
      sourceType: source,
      isCarrierEvent: true,
      rawPayload: { event: 'shipment.status_changed', data: { tracking_number: f.awb, status, n: randomUUID() } },
    } satisfies NormalizedTrackingEvent;
  }

  /** Puts the shared FATIH_CARGO switch back to what it was, whatever the case did to it. */
  async function withFatihSwitch<T>(run: (providerId: string) => Promise<T>): Promise<T> {
    const before = await prisma.shippingProvider.findUnique({ where: { code: FATIH } });
    const provider =
      before ?? (await prisma.shippingProvider.create({ data: { code: FATIH, name: 'Fatih Cargo (M1-01b test)' } }));
    try {
      return await run(provider.id);
    } finally {
      if (before) {
        await prisma.shippingProvider.update({ where: { id: before.id }, data: { webhooksEnabled: before.webhooksEnabled } });
      } else {
        await prisma.shippingProvider.deleteMany({ where: { id: provider.id } });
      }
    }
  }

  const orderRow = (f: Fixture) => prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
  const outboundRow = (f: Fixture) => prisma.outboundOrder.findUniqueOrThrow({ where: { id: f.outboundId } });
  const entries = (f: Fixture) =>
    prisma.carrierShipmentEvent.findMany({ where: { OR: [{ omsOrderId: f.orderId }, { awb: f.awb }] }, orderBy: { createdAt: 'asc' } });

  return [
    {
      name: 'M1-01b FIN-0220 D4 the migration adds webhooks_enabled with default true; every existing carrier stays on; running it twice is safe',
      run: async () => {
        const sql = readFileSync(
          join(__dirname, '../../../prisma/migrations/20270203120000_m1_01b_carrier_webhooks_switch/migration.sql'),
          'utf8',
        );
        const statements = sql
          .split(/;\s*\n/)
          .map((st) => st.replace(/^\s*--.*$/gm, '').trim())
          .filter(Boolean);
        for (let run = 0; run < 2; run++) for (const st of statements) await prisma.$executeRawUnsafe(st);

        const col = await prisma.$queryRaw<{ column_default: string | null; is_nullable: string; data_type: string }[]>`
          SELECT column_default, is_nullable, data_type FROM information_schema.columns
           WHERE table_name = 'shipping_providers' AND column_name = 'webhooks_enabled'`;
        assert.equal(col.length, 1, 'the column exists once');
        assert.equal(col[0].column_default, 'true');
        assert.equal(col[0].is_nullable, 'NO');
        assert.equal(col[0].data_type, 'boolean');

        const off = await prisma.shippingProvider.count({ where: { webhooksEnabled: false } });
        assert.equal(off, 0, 'no existing carrier is switched off by the migration');
        const tag = randomUUID().slice(0, 8);
        const fresh = await prisma.shippingProvider.create({ data: { code: `M101B_DEFAULT_${tag}`, name: 'default test' } });
        try {
          assert.equal(fresh.webhooksEnabled, true, 'a new carrier is on by default');
        } finally {
          await prisma.shippingProvider.deleteMany({ where: { id: fresh.id } });
        }
      },
    },
    {
      name: 'M1-01b FIN-0220 D1 carrier switch off: a webhook is stored and not applied (status, outbound, COD untouched); switch on: the next webhook applies',
      run: async () => {
        const f = await createOrder();
        try {
          await withFatihSwitch(async (providerId) => {
            const admin = await staff('super_admin');
            const auditCount = async (action: string) =>
              Number(
                (
                  await prisma.$queryRaw<{ n: bigint }[]>`
                    SELECT count(*) AS n FROM audit_logs WHERE resource_id = ${providerId}::uuid AND action = ${action}`
                )[0].n,
              );
            const disabledBefore = await auditCount('SHIPPING_PROVIDER_WEBHOOKS_DISABLED');
            const enabledBefore = await auditCount('SHIPPING_PROVIDER_WEBHOOKS_ENABLED');

            // Roles and reason are checked, and nothing changed yet.
            for (const role of ['wh_operator', 'finance'] as const) {
              await assert.rejects(carrierEvents.setProviderWebhooks(FATIH, await staff(role), { enabled: false, reason: 'carrier sends wrong data' }), (e: { getStatus?: () => number }) => e.getStatus?.() === 403);
            }
            await assert.rejects(carrierEvents.setProviderWebhooks(FATIH, admin, { enabled: false, reason: 'no' }), (e: { getStatus?: () => number }) => e.getStatus?.() === 400);
            assert.equal((await prisma.shippingProvider.findUniqueOrThrow({ where: { id: providerId } })).webhooksEnabled, true);

            await carrierEvents.setProviderWebhooks(FATIH, await staff('wh_manager'), { enabled: false, reason: 'carrier sends wrong statuses' });
            assert.equal((await prisma.shippingProvider.findUniqueOrThrow({ where: { id: providerId } })).webhooksEnabled, false);

            // A "delivered" webhook while the switch is off.
            const res = await tracking.processTrackingEvent(fatihEvent(f, 'delivered', 'delivered', 'webhook'));
            assert.equal(res.action, 'carrier_webhooks_disabled_recorded');
            const o = await orderRow(f);
            assert.equal(o.status, 'out_for_delivery', 'the order is not delivered');
            assert.equal(o.deliveredAt, null);
            assert.equal((await outboundRow(f)).status, 'shipped', 'the outbound keeps its own status');
            assert.equal(await prisma.codRecord.count({ where: { omsOrderId: f.orderId } }), 0, 'no COD is created');
            const rows = await entries(f);
            assert.equal(rows.length, 1, 'the webhook is stored');
            assert.equal(rows[0].status, 'ignored_carrier_disabled');
            assert.equal(rows[0].omsOrderId, f.orderId);

            // Staff still see it in the movement log, marked not applied; the client does not.
            const movement = (await orders.getShippingMovement(f.orderId, admin)) as { events: Array<{ recordedOnly?: boolean; sourceKind?: string }> };
            assert.equal(movement.events.length, 1);
            assert.equal(movement.events[0].recordedOnly, true);
            const clientView = (await clientOrders.getShippingMovement(await clientPrincipal(), f.orderId)) as { events: unknown[] };
            assert.equal(clientView.events.length, 0, 'a stored-only entry is hidden from the client');

            // Switch back on: nothing is replayed, the next webhook is applied as before.
            await carrierEvents.setProviderWebhooks(FATIH, admin, { enabled: true, reason: 'carrier fixed its data' });
            assert.equal((await orderRow(f)).status, 'out_for_delivery', 'the missed event is not replayed');
            assert.equal(await prisma.codRecord.count({ where: { omsOrderId: f.orderId } }), 0, 'still no COD');
            const next = await tracking.processTrackingEvent(fatihEvent(f, 'out_for_delivery', 'out_for_delivery', 'webhook'));
            assert.equal(next.action, 'order_out_for_delivery', 'applied');
            assert.equal((await outboundRow(f)).status, 'out_for_delivery', 'the outbound followed the applied webhook');
            const stored = (await entries(f)).filter((r) => r.status === 'processed');
            assert.equal(stored.length, 1);

            // The switch changes are audited (exactly one row each; audit rows are append-only).
            assert.equal((await auditCount('SHIPPING_PROVIDER_WEBHOOKS_DISABLED')) - disabledBefore, 1);
            assert.equal((await auditCount('SHIPPING_PROVIDER_WEBHOOKS_ENABLED')) - enabledBefore, 1);
          });
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'M1-01b FIN-0219 D2 the sync behind the 10-minute job stores a polled event and changes nothing (status, outbound, COD, shipment)',
      run: async () => {
        const f = await createOrder();
        try {
          await withFatihSwitch(async (providerId) => {
            const shipmentBefore = await prisma.carrierShipment.findFirstOrThrow({ where: { outboundOrderId: f.outboundId } });
            // The carrier (mocked) says the parcel was delivered. The adapter does not even mark it as a poll.
            polled = { ...fatihEvent(f, 'delivered', 'delivered', 'poll'), sourceType: undefined };
            const res = await tracking.syncShipmentByAwb(f.awb, FATIH);
            polled = null;
            assert.equal(res.message, 'poll_stored_only');

            const rows = await entries(f);
            assert.equal(rows.length, 1, 'the event is stored in the movement log');
            assert.equal(rows[0].status, 'recorded_store_only');
            assert.equal(rows[0].sourceType, 'poll');
            assert.equal(rows[0].omsOrderId, f.orderId);

            const o = await orderRow(f);
            assert.equal(o.status, 'out_for_delivery');
            assert.equal(o.deliveredAt, null);
            assert.equal((await outboundRow(f)).status, 'shipped');
            assert.equal(await prisma.codRecord.count({ where: { omsOrderId: f.orderId } }), 0);
            const shipmentAfter = await prisma.carrierShipment.findFirstOrThrow({ where: { outboundOrderId: f.outboundId } });
            assert.equal(shipmentAfter.lastTrackingStatus, shipmentBefore.lastTrackingStatus, 'the shipment is not updated either');

            // The same poll answer is not stored twice.
            polled = { ...fatihEvent(f, 'delivered', 'delivered', 'poll'), rawPayload: rows[0].payload, externalEventId: rows[0].externalEventId ?? undefined };
            await tracking.syncShipmentByAwb(f.awb, FATIH);
            polled = null;
            assert.equal((await entries(f)).length, 1, 'a repeated poll answer is skipped');

            // Staff see it as a catch-up entry that was not applied; the client does not see it.
            const movement = (await orders.getShippingMovement(f.orderId, await staff())) as { events: Array<{ recordedOnly?: boolean; sourceKind?: string }> };
            assert.deepEqual(movement.events.map((e) => [e.sourceKind, e.recordedOnly]), [['catchup', true]]);
            const clientView = (await clientOrders.getShippingMovement(await clientPrincipal(), f.orderId)) as { events: unknown[] };
            assert.equal(clientView.events.length, 0);

            // The per-carrier switch (FIN-0220) stops the poll before it asks the carrier.
            // The shipment's own carrier row (the fixture's test carrier) is the one the poll reads.
            await prisma.shippingProvider.update({ where: { id: shipmentBefore.providerId }, data: { webhooksEnabled: false } });
            polled = fatihEvent(f, 'delivered', 'delivered', 'poll');
            const carrierOff = await tracking.syncShipmentByAwb(f.awb, FATIH);
            polled = null;
            assert.equal(carrierOff.success, false);
            assert.equal((await entries(f)).length, 1, 'nothing new is stored while the carrier switch is off');
            await prisma.shippingProvider.update({ where: { id: shipmentBefore.providerId }, data: { webhooksEnabled: true } });

            // The per-order switch (FIN-0209) stops it too.
            await carrierEvents.setUpdates(f.orderId, await staff(), { enabled: false, reason: 'testing the order switch' });
            polled = fatihEvent(f, 'delivered', 'delivered', 'poll');
            const skipped = await tracking.syncShipmentByAwb(f.awb, FATIH);
            polled = null;
            assert.equal(skipped.success, false);
            assert.equal((await entries(f)).length, 1, 'nothing new is stored for an order whose updates are stopped');
          });
        } finally {
          polled = null;
          await f.cleanup();
        }
      },
    },
    {
      name: 'M1-01b D3 a staff entry with a comment: one entry, the status is unchanged, the client movement API returns the label without the comment',
      run: async () => {
        // Manual (own-driver) shipping: no carrier shipment at all.
        const f = await createOrder({ withShipment: false });
        try {
          const admin = await staff('wh_manager');
          const before = await orderRow(f);

          await assert.rejects(orders.addMovementEntry(f.orderId, admin, { labelKey: 'nope' }), (e: { getStatus?: () => number }) => e.getStatus?.() === 400);
          const res = await orders.addMovementEntry(f.orderId, admin, { labelKey: 'contacted_no_answer', comment: '  rang twice, then voicemail  ' });
          assert.equal(res.status, 'out_for_delivery', 'the status never changes');

          const after = await orderRow(f);
          assert.equal(after.status, before.status);
          assert.equal(after.outForDeliveryAt?.toISOString(), before.outForDeliveryAt?.toISOString());
          assert.equal((await outboundRow(f)).status, 'shipped');
          assert.equal(await prisma.codRecord.count({ where: { omsOrderId: f.orderId } }), 0);

          const rows = await entries(f);
          assert.equal(rows.length, 1, 'exactly one movement entry');
          assert.equal(rows[0].eventType, 'staff_entry');
          assert.equal(rows[0].normalizedStatus, 'contacted_no_answer');
          assert.equal(rows[0].sourceType, 'staff');
          assert.equal(rows[0].isCarrierEvent, false);
          assert.equal(rows[0].providerCode, 'manual');
          assert.equal(rows[0].notes, 'rang twice, then voicemail');
          assert.equal(await prisma.omsOrderEvent.count({ where: { omsOrderId: f.orderId, eventType: 'order.movement_entry' } }), 1);

          // Admin: label + staff comment. Client: label only.
          const adminView = (await orders.getShippingMovement(f.orderId, admin)) as {
            canAddEntry: boolean;
            events: Array<{ title: string; labelAr?: string; labelEn?: string; notes?: string | null; sourceKind?: string }>;
          };
          assert.equal(adminView.canAddEntry, true);
          assert.equal(adminView.events.length, 1);
          assert.equal(adminView.events[0].labelEn, 'Contacted the customer, no answer');
          assert.equal(adminView.events[0].notes, 'rang twice, then voicemail');
          assert.equal(adminView.events[0].sourceKind, 'staff');

          const clientView = (await clientOrders.getShippingMovement(await clientPrincipal(), f.orderId)) as {
            events: Array<{ title: string; labelEn?: string; notes: string | null }>;
          };
          assert.equal(clientView.events.length, 1);
          assert.equal(clientView.events[0].title, 'تم التواصل مع العميل ولم يتم الرد');
          assert.equal(clientView.events[0].labelEn, 'Contacted the customer, no answer');
          assert.equal(clientView.events[0].notes, null);
          assert.ok(!JSON.stringify(clientView).includes('voicemail'), 'the staff comment never reaches the client');

          // Before the order left the warehouse: refused.
          await prisma.omsOrder.update({ where: { id: f.orderId }, data: { status: 'ready_to_ship' } });
          await assert.rejects(
            orders.addMovementEntry(f.orderId, admin, { labelKey: 'contacted_no_answer', comment: 'too early' }),
            (e: { getStatus?: () => number; message?: string }) =>
              e.getStatus?.() === 409 && /only be added after the order left the warehouse/.test(String(e.message)),
          );
          assert.equal((await entries(f)).length, 1);
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'D-186 the carrier is changed: the steps of the old shipment leave the card and the lists, staff keep them under Carrier events',
      run: async () => {
        const f = await createOrder();
        try {
          const admin = await staff('super_admin');
          const client = await clientPrincipal();
          const old = await prisma.carrierShipment.findFirstOrThrow({ where: { outboundOrderId: f.outboundId } });
          const step = (shipmentId: string, status: string, normalizedStatus: string, at: Date) =>
            prisma.carrierShipmentEvent.create({
              data: {
                carrierShipmentId: shipmentId, omsOrderId: f.orderId, providerCode: FATIH, awb: f.awb, eventType: status, originalCarrierStatus: status,
                normalizedStatus, eventTimestamp: at, sourceType: 'webhook', payloadHash: randomUUID(), payload: {},
              },
            });
          const minutes = (n: number) => new Date(Date.now() + n * 60_000);
          const cancel = await step(old.id, 'cancelled', 'cancelled', minutes(-60));

          // As when staff save another carrier: the old shipment is deleted, a new one is made.
          await prisma.carrierShipment.delete({ where: { id: old.id } });
          assert.equal((await prisma.carrierShipmentEvent.findUniqueOrThrow({ where: { id: cancel.id } })).carrierShipmentId, null, 'the step lost its shipment');
          const next = await prisma.carrierShipment.create({
            data: { outboundOrderId: f.outboundId, providerId: old.providerId, providerCode: FATIH, externalAwb: `${f.awb}-2`, trackingNumber: `${f.awb}-2`, status: 'created' },
          });
          await orders.addMovementEntry(f.orderId, admin, { labelKey: 'arrived_delivery_city' });
          const late = await step(next.id, 'in_transit', 'in_transit', minutes(5));

          type View = { events: Array<{ labelEn?: string }> };
          const seen = async (view: Promise<unknown>) => ((await view) as View).events.map((e) => e.labelEn);
          assert.deepEqual(await seen(orders.getShippingMovement(f.orderId, admin, { savedOnly: true })), ['Arrived at the delivery city'], 'staff');
          assert.deepEqual(await seen(clientOrders.getShippingMovement(client, f.orderId, { savedOnly: true })), ['Arrived at the delivery city'], 'the shop');
          const latest = await tracking.latestStoredMovementFor([{ id: f.orderId, status: 'out_for_delivery', outboundOrderId: f.outboundId }]);
          assert.equal(latest.get(f.orderId)?.labelEn, 'Arrived at the delivery city', 'the lists');

          const kept = (await carrierEvents.list(f.orderId, admin)).events.map((e) => e.id);
          assert.ok(kept.includes(cancel.id) && kept.includes(late.id), 'nothing is deleted');

          // The new shipment's own cancellation is news and is shown.
          await step(next.id, 'cancelled', 'cancelled', minutes(10));
          assert.equal((await seen(orders.getShippingMovement(f.orderId, admin, { savedOnly: true }))).length, 2);
        } finally {
          await f.cleanup();
        }
      },
    },
  ];
}
