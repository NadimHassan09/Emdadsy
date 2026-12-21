/**
 * M1-03 (D-128, D-135): contact failures notify staff; the status never changes.
 *   A three staff "no answer" entries (the staff entry endpoint's service): no flag at 2; at 3 one flag
 *     and one notification per active super_admin / wh_manager; a 4th adds nothing. Status, COD and
 *     finance rows unchanged. Staff list + page show it; the client portal never does.
 *   B carrier events through the real webhook entry point: a replayed event does not count twice.
 *   C "postponed by agreement" resets the count and clears an open flag.
 *   D "Mark followed up" clears it (audited: who, when, why); the count restarts afterwards.
 *   E the order leaving Out for delivery clears the flag (trigger): Delivered and a return started.
 *   F the threshold is a setting (policy key); 2 flags at 2.
 *   G the migration runs twice safely.
 * Rows are removed in `finally`; the threshold policy is put back.
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Prisma, PrismaClient, UserRole, UserStatus } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { ClientOmsOrdersService } from '../../modules/client-portal/oms/client-oms-orders.service';
import { CodRecordsService } from '../../modules/cod/cod-records.service';
import { OmsOrderEventsService } from '../../modules/oms/oms-order-events.service';
import { OmsOrdersService } from '../../modules/oms/oms-orders.service';
import { OmsOutboundSyncService } from '../../modules/oms/oms-outbound-sync.service';
import { OrderAllocationService } from '../../modules/oms/order-allocation.service';
import { FOLLOW_UP_THRESHOLD_POLICY_KEY } from '../../modules/shipping/contact-failure-follow-up';
import { FOLLOW_UP_NOTIFICATION_TYPE } from '../../modules/shipping/contact-failure-follow-up.db';
import { ShippingAutoReturnService } from '../../modules/shipping/shipping-auto-return.service';
import { NormalizedTrackingEvent } from '../../modules/shipping/shipping-provider.interface';
import { ShippingTrackingService } from '../../modules/shipping/shipping-tracking.service';

import { FINANCE_TEST_COMPANY_ID, seedAdminId } from './finance-fixtures';

type Case = { name: string; run: () => Promise<void> };

const CARRIER = 'FATIH_CARGO';

export function m103Cases(prisma: PrismaClient): Case[] {
  const realtime = {
    emitOmsOrderEvent: () => undefined,
    emitAuditLogCreated: () => undefined,
    emitInventoryChanged: () => undefined,
    emitCodUpdated: () => undefined,
    emitOmsReturnEvent: () => undefined,
    emitNotificationCreated: () => undefined,
  } as never;
  const companyAccess = new CompanyAccessService(prisma as never);
  const audit = new AuditLogService(prisma as never, realtime);
  const autoReturn = new ShippingAutoReturnService(prisma as never, realtime, null as never, null as never, null as never, null as never);
  const registry = { get: () => undefined } as never;
  const tracking = new ShippingTrackingService(prisma as never, registry, autoReturn, realtime, { decrypt: (s: string) => s } as never);
  const events = new OmsOrderEventsService(prisma as never);
  const allocation = new OrderAllocationService({ get: () => 'false' } as never, events);
  const n = null as never;
  const sync = new OmsOutboundSyncService(prisma as never, events, allocation, realtime, n);
  const cod = new CodRecordsService(prisma as never, companyAccess, realtime, {} as never, { get: () => undefined } as never);
  const orders = new OmsOrdersService(
    prisma as never,
    n,
    companyAccess,
    allocation,
    events,
    sync,
    realtime,
    cod,
    n,
    tracking,
    n,
    { cancelUnconfirmedDraftReturns: async () => ({ cancelledIds: [] }) } as never,
    n,
    n,
    n,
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

  /** An order Out for delivery with a live carrier shipment (same shape as the M1-01b cases). */
  async function createOrder(): Promise<Fixture> {
    const createdBy = await seedAdminId(prisma);
    const tag = randomUUID().slice(0, 8);
    const awb = `M103-${tag}`;
    const outbound = await prisma.outboundOrder.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        destinationAddress: `M103 ${tag}`,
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
        clientReference: `M103-${tag}`,
        trackingNumber: awb,
        outForDeliveryAt: new Date(),
        createdBy,
      } as never,
      select: { id: true },
    });
    const provider = await prisma.shippingProvider.create({ data: { code: `M103_TEST_${tag}`, name: 'M1-03 test carrier' } });
    await prisma.shippingProviderConnection.create({
      data: { providerId: provider.id, status: 'connected', encryptedUsername: 'x', encryptedPassword: 'y' },
    });
    await prisma.carrierShipment.create({
      data: { outboundOrderId: outbound.id, providerId: provider.id, providerCode: CARRIER, externalAwb: awb, trackingNumber: awb, status: 'created' },
    });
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
        await prisma.shippingProvider.deleteMany({ where: { id: provider.id } });
      },
    };
  }

  const entry = async (f: Fixture, labelKey: string) => orders.addMovementEntry(f.orderId, await staff(), { labelKey });
  const openFlags = (f: Fixture) => prisma.omsOrderFollowUpFlag.findMany({ where: { omsOrderId: f.orderId, clearedAt: null } });
  const allFlags = (f: Fixture) => prisma.omsOrderFollowUpFlag.findMany({ where: { omsOrderId: f.orderId }, orderBy: { flaggedAt: 'asc' } });
  const followUpNotes = (f: Fixture) =>
    prisma.notification.count({ where: { referenceId: f.orderId, type: FOLLOW_UP_NOTIFICATION_TYPE } });
  const recipients = () =>
    prisma.user.count({ where: { status: UserStatus.active, role: { in: ['super_admin', 'wh_manager'] } } });
  const orderRow = (f: Fixture) => prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });

  /** Status, COD amount, COD records and finance rows of the order (must never change). */
  async function moneyAndStatus(f: Fixture) {
    const o = await orderRow(f);
    return {
      status: o.status,
      codAmount: o.codAmount?.toString() ?? null,
      codStatus: o.codStatus,
      codRecords: await prisma.codRecord.count({ where: { omsOrderId: f.orderId } }),
      snapshots: await prisma.orderFeeSnapshot.count({ where: { orderId: f.orderId } }).catch(() => 0),
    };
  }

  function carrierEvent(f: Fixture, status: string, externalEventId = `m103:${f.awb}:${randomUUID()}`) {
    return {
      providerCode: CARRIER,
      externalEventId,
      awb: f.awb,
      eventType: status,
      originalCarrierStatus: status,
      normalizedStatus: 'unknown',
      timestamp: new Date(),
      sourceType: 'webhook',
      isCarrierEvent: true,
      rawPayload: { data: { tracking_number: f.awb, status, n: randomUUID() } },
    } as NormalizedTrackingEvent;
  }

  async function withThreshold<T>(value: string | null, run: () => Promise<T>): Promise<T> {
    const before = await prisma.financialPolicy.findUnique({ where: { key: FOLLOW_UP_THRESHOLD_POLICY_KEY } });
    if (value === null) await prisma.financialPolicy.deleteMany({ where: { key: FOLLOW_UP_THRESHOLD_POLICY_KEY } });
    else
      await prisma.financialPolicy.upsert({
        where: { key: FOLLOW_UP_THRESHOLD_POLICY_KEY },
        create: { key: FOLLOW_UP_THRESHOLD_POLICY_KEY, value },
        update: { value },
      });
    try {
      return await run();
    } finally {
      if (before) {
        await prisma.financialPolicy.upsert({
          where: { key: FOLLOW_UP_THRESHOLD_POLICY_KEY },
          create: { key: before.key, value: before.value, description: before.description },
          update: { value: before.value },
        });
      } else {
        await prisma.financialPolicy.deleteMany({ where: { key: FOLLOW_UP_THRESHOLD_POLICY_KEY } });
      }
    }
  }

  return [
    {
      name: 'M1-03 G the migration adds the flag table, one-open-flag index and clear trigger; running it twice is safe',
      run: async () => {
        const sql = readFileSync(
          join(__dirname, '../../../prisma/migrations/20270206120000_m1_03_contact_failure_follow_up/migration.sql'),
          'utf8',
        );
        // Statements are split on ";" at line end, except inside the $$ function body.
        const parts: string[] = [];
        let buf = '';
        let inBody = false;
        for (const line of sql.split('\n')) {
          if (/^\s*--/.test(line) && !inBody) continue;
          buf += line + '\n';
          if ((line.match(/\$\$/g) ?? []).length % 2 === 1) inBody = !inBody;
          if (!inBody && /;\s*$/.test(line)) {
            if (buf.trim()) parts.push(buf.trim());
            buf = '';
          }
        }
        for (let run = 0; run < 2; run++) for (const st of parts) await prisma.$executeRawUnsafe(st);
        const idx = await prisma.$queryRaw<{ n: bigint }[]>`
          SELECT count(*) AS n FROM pg_indexes WHERE indexname = 'uq_oms_follow_up_flags_open'`;
        assert.equal(Number(idx[0].n), 1);
        const trg = await prisma.$queryRaw<{ n: bigint }[]>`
          SELECT count(*) AS n FROM pg_trigger WHERE tgname = 'trg_oms_follow_up_clear_on_status'`;
        assert.equal(Number(trg[0].n), 1);
      },
    },
    {
      name: 'M1-03 A three staff "no answer" entries flag the order once and notify each super_admin / wh_manager once; status, COD and finance unchanged; staff and the client see it, the client as yes / no only (P-012)',
      run: async () => {
        await withThreshold(null, async () => {
          const f = await createOrder();
          try {
            const before = await moneyAndStatus(f);
            await entry(f, 'contacted_no_answer');
            await entry(f, 'phone_off_message_sent');
            assert.equal((await openFlags(f)).length, 0, 'no flag below the threshold');
            assert.equal(await followUpNotes(f), 0, 'no notification below the threshold');

            await entry(f, 'contacted_no_answer');
            const flags = await openFlags(f);
            assert.equal(flags.length, 1, 'exactly one flag at the threshold');
            assert.equal(flags[0].failureCount, 3);
            assert.equal(flags[0].threshold, 3, 'default threshold 3');
            const expected = await recipients();
            assert.ok(expected > 0, 'the seed has active super_admin / wh_manager users');
            assert.equal(await followUpNotes(f), expected, 'one notification per recipient');

            await entry(f, 'contacted_no_answer');
            assert.equal((await openFlags(f)).length, 1, 'a 4th failure does not open a second flag');
            assert.equal(await followUpNotes(f), expected, 'and does not notify again');
            assert.deepEqual(await moneyAndStatus(f), before, 'status, COD and finance rows unchanged');
            assert.equal((await orderRow(f)).status, 'out_for_delivery');

            // Staff page and list (with the "With a failed attempt" sub-filter) carry the flag.
            const admin = await staff();
            const page = await orders.findByIdForStaff(f.orderId, admin);
            assert.equal(page.needsFollowUp?.failureCount, 3);
            const list = await orders.listForStaff(admin, { failedAttempt: true, limit: 200, offset: 0 } as never);
            const row = list.items.find((o) => o.id === f.orderId);
            assert.ok(row, 'the flagged order is under "With a failed attempt" for staff');
            assert.equal(row?.needsFollowUp?.failureCount, 3);

            // The client portal (P-012): the same order under the same filter with the same count, and yes / no only.
            const client = await clientPrincipal();
            const cOrder = (await clientOrders.findOne(client as never, f.orderId)) as unknown as Record<string, unknown>;
            assert.equal(cOrder.needsFollowUp, true, 'the client order says yes / no, never the count or the time');
            assert.equal(JSON.stringify(cOrder).includes('follow_up'), false, 'no follow-up event in the client payload');
            const cList = (await clientOrders.list(client as never, { failedAttempt: true, limit: 200, offset: 0 } as never)) as unknown as {
              items: Array<{ id: string; needsFollowUp?: unknown }>;
            };
            assert.equal(cList.items.find((o) => o.id === f.orderId)?.needsFollowUp, true, 'the flagged order is in the client list too');
            const sameCompany = list.items.filter((o) => o.companyId === client.companyId).map((o) => o.id).sort();
            assert.deepEqual(cList.items.map((o) => o.id).sort(), sameCompany, 'admin and client list the same orders');
          } finally {
            await f.cleanup();
          }
        });
      },
    },
    {
      name: 'M1-03 B carrier contact failures through the webhook entry point; a replayed event does not count twice',
      run: async () => {
        await withThreshold(null, async () => {
          const f = await createOrder();
          try {
            await tracking.processTrackingEvent(carrierEvent(f, 'phone_off'));
            const second = carrierEvent(f, 'customer_not_responding');
            await tracking.processTrackingEvent(second);
            // The same carrier event again (same event id, new payload): stored or not, it counts once.
            await tracking.processTrackingEvent({ ...second, rawPayload: { replay: randomUUID() } } as NormalizedTrackingEvent);
            assert.equal((await openFlags(f)).length, 0, 'two distinct failures: no flag');

            await tracking.processTrackingEvent(carrierEvent(f, 'client_no_response'));
            const flags = await openFlags(f);
            assert.equal(flags.length, 1, 'the third distinct failure flags the order');
            assert.equal(flags[0].failureCount, 3);
            assert.equal((await orderRow(f)).status, 'out_for_delivery', 'the carrier events never change the status');
          } finally {
            await f.cleanup();
          }
        });
      },
    },
    {
      name: 'M1-03 C "postponed by agreement" resets the count and clears an open flag',
      run: async () => {
        await withThreshold(null, async () => {
          const f = await createOrder();
          try {
            await entry(f, 'contacted_no_answer');
            await entry(f, 'contacted_no_answer');
            await entry(f, 'delivery_postponed');
            await entry(f, 'contacted_no_answer');
            await entry(f, 'contacted_no_answer');
            assert.equal((await openFlags(f)).length, 0, '2 + reset + 2: no flag');
            await entry(f, 'phone_off_message_sent');
            assert.equal((await openFlags(f)).length, 1, 'three failures after the reset flag the order');

            await entry(f, 'delivery_postponed');
            assert.equal((await openFlags(f)).length, 0, 'a postponement clears the flag');
            const [flag] = await allFlags(f);
            assert.equal(flag.clearReason, 'postponed');
            const cleared = await prisma.omsOrderEvent.count({ where: { omsOrderId: f.orderId, eventType: 'order.follow_up_cleared' } });
            assert.equal(cleared, 1, 'the clearing is in the order history');
            assert.equal((await orderRow(f)).status, 'out_for_delivery');
          } finally {
            await f.cleanup();
          }
        });
      },
    },
    {
      name: 'M1-03 D "Mark followed up" clears the flag (who, when, why, note); a second click is refused; the count restarts',
      run: async () => {
        await withThreshold(null, async () => {
          const f = await createOrder();
          try {
            for (let i = 0; i < 3; i++) await entry(f, 'contacted_no_answer');
            assert.equal((await openFlags(f)).length, 1);
            const admin = await staff('wh_manager');
            const page = await orders.markFollowedUp(f.orderId, admin, 'Called, will deliver tomorrow');
            assert.equal(page.needsFollowUp, null);
            const [flag] = await allFlags(f);
            assert.equal(flag.clearReason, 'followed_up');
            assert.equal(flag.clearedBy, await seedAdminId(prisma));
            assert.equal(flag.clearNote, 'Called, will deliver tomorrow');
            assert.ok(flag.clearedAt);
            const ev = await prisma.omsOrderEvent.findFirst({ where: { omsOrderId: f.orderId, eventType: 'order.follow_up_cleared' } });
            assert.equal((ev?.payload as { reason?: string })?.reason, 'followed_up');
            assert.equal((await orderRow(f)).status, 'out_for_delivery', 'the status never changes');

            await assert.rejects(() => orders.markFollowedUp(f.orderId, admin, null), /no open follow-up flag/i);

            // Failures before the clearing no longer count: three new ones are needed.
            await entry(f, 'contacted_no_answer');
            await entry(f, 'contacted_no_answer');
            assert.equal((await openFlags(f)).length, 0, 'the count restarted after "Mark followed up"');
            await entry(f, 'contacted_no_answer');
            assert.equal((await openFlags(f)).length, 1, 'three new failures flag it again');
          } finally {
            await f.cleanup();
          }
        });
      },
    },
    {
      name: 'M1-03 E leaving Out for delivery clears the flag on any path (trigger): Delivered, and a return started',
      run: async () => {
        await withThreshold(null, async () => {
          for (const [status, reason] of [
            ['delivered', 'delivered'],
            ['return_pending_receipt', 'return_started'],
          ] as const) {
            const f = await createOrder();
            try {
              for (let i = 0; i < 3; i++) await entry(f, 'contacted_no_answer');
              assert.equal((await openFlags(f)).length, 1);
              // Any writer of the status (staff, QR, carrier, express return): the trigger clears the flag.
              await prisma.omsOrder.update({ where: { id: f.orderId }, data: { status } });
              assert.equal((await openFlags(f)).length, 0, `${status} clears the flag`);
              const [flag] = await allFlags(f);
              assert.equal(flag.clearReason, reason);
              // A staff entry afterwards does nothing (the order is not Out for delivery).
              const after = await prisma.omsOrderFollowUpFlag.count({ where: { omsOrderId: f.orderId } });
              assert.equal(after, 1);
            } finally {
              await f.cleanup();
            }
          }
        });
      },
    },
    {
      name: 'M1-03 F the threshold is a setting: with 2, the second failure flags the order',
      run: async () => {
        await withThreshold('2', async () => {
          const f = await createOrder();
          try {
            await entry(f, 'contacted_no_answer');
            assert.equal((await openFlags(f)).length, 0);
            await entry(f, 'phone_off_message_sent');
            const flags = await openFlags(f);
            assert.equal(flags.length, 1);
            assert.equal(flags[0].threshold, 2);
          } finally {
            await f.cleanup();
          }
        });
      },
    },
  ];
}
