/**
 * M1-01 / D-126 item 1 / D-127 (REMAINING-WORK-AGREED.md section 3): OMS `shipped` and
 * `failed_delivery` are no longer main statuses.
 *   (a) leaving the warehouse (outbound shipped) puts the OMS order on Out for delivery and fixes the
 *       shipping fee exactly once;
 *   (b) "record failed attempt" adds one movement entry and never changes the status;
 *   (c) the failedAttempt list filter returns that order and not a plain Out for delivery one;
 *   (d) a delivery revert lands on Out for delivery.
 * Every case calls the same services the buttons call. Case (a) runs in a transaction that is rolled
 * back; the others commit rows and remove them in `finally`.
 */
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { Prisma, PrismaClient, UserRole } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { CodRecordsService } from '../../modules/cod/cod-records.service';
import { OmsOrderEventsService } from '../../modules/oms/oms-order-events.service';
import { OmsOrdersService } from '../../modules/oms/oms-orders.service';
import { OmsOutboundSyncService } from '../../modules/oms/oms-outbound-sync.service';
import { OrderAllocationService } from '../../modules/oms/order-allocation.service';
import { ShippingFeeService } from '../../modules/shipping/shipping-fee.service';

import { FINANCE_TEST_COMPANY_ID, createDeliveredCodOrder, seedAdminId } from './finance-fixtures';

type Case = { name: string; run: () => Promise<void> };
const ROLLBACK = new Error('finance-m1-01 rollback');

export function m101Cases(prisma: PrismaClient): Case[] {
  const realtime = {
    emitOmsOrderEvent: () => undefined,
    emitAuditLogCreated: () => undefined,
    emitInventoryChanged: () => undefined,
    emitCodUpdated: () => undefined,
  } as never;
  const companyAccess = new CompanyAccessService(prisma as never);
  const events = new OmsOrderEventsService(prisma as never);
  const allocation = new OrderAllocationService({ get: () => 'false' } as never, events);

  // Counts how often the shipping fee is fixed (syncClientRate with lock), to prove "exactly once".
  const realFees = new ShippingFeeService(prisma as never);
  const feeCalls: Array<{ omsOrderId: string; lock: boolean }> = [];
  const countingFees = {
    syncClientRate: (tx: Prisma.TransactionClient, omsOrderId: string, opts?: { lock?: boolean }) => {
      feeCalls.push({ omsOrderId, lock: !!opts?.lock });
      return realFees.syncClientRate(tx, omsOrderId, opts as never);
    },
  } as never;

  const sync = new OmsOutboundSyncService(prisma as never, events, allocation, realtime, countingFees);
  const cod = new CodRecordsService(prisma as never, companyAccess, realtime, {} as never, { get: () => undefined } as never);
  const n = null as never;
  const autoReturn = { cancelUnconfirmedDraftReturns: async () => ({ cancelledIds: [] }) } as never;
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
    n, // shippingTracking
    n, // geo
    autoReturn,
    n, // shippingFees
    n, // billingAccess
    n, // omsReturns
    new AuditLogService(prisma as never, realtime),
  );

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

  async function refusedWith(p: Promise<unknown>, status: number, message: RegExp) {
    await assert.rejects(p, (e: { getStatus?: () => number; message?: string }) => {
      assert.equal(e.getStatus?.(), status, `expected HTTP ${status}, got ${e.getStatus?.()} (${e.message})`);
      assert.match(String(e.message), message);
      return true;
    });
  }

  /** An OMS order linked to an outbound order, in the given statuses, with one line. */
  async function createLinkedOrder(
    db: Prisma.TransactionClient | PrismaClient,
    opts: { omsStatus: 'ready_to_ship' | 'out_for_delivery'; outboundStatus: 'ready_to_ship' | 'shipped' },
  ) {
    const createdBy = await seedAdminId(prisma);
    const tag = randomUUID().slice(0, 8);
    const product = await db.product.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        name: `M1-01 product ${tag}`,
        sku: `M101-${tag}`,
        weightKg: new Prisma.Decimal('1'),
      },
      select: { id: true },
    });
    const outbound = await db.outboundOrder.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        destinationAddress: 'دمشق',
        requiredShipDate: new Date(),
        createdBy,
        status: opts.outboundStatus,
        ...(opts.outboundStatus === 'shipped' ? { shippedAt: new Date() } : {}),
      },
      select: { id: true },
    });
    const amount = new Prisma.Decimal('15');
    const order = await db.omsOrder.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        status: opts.omsStatus,
        requiredShipDate: new Date(),
        paymentMethod: 'COD',
        codAmount: amount,
        currency: 'USD',
        city: 'دمشق',
        district: 'دمشق',
        addressLine1: 'حي الروضة - دمشق',
        clientReference: `M101-${tag}`,
        createdBy,
        outboundOrderId: outbound.id,
        ...(opts.omsStatus === 'out_for_delivery' ? { outForDeliveryAt: new Date() } : {}),
        lines: {
          create: [{ productId: product.id, requestedQuantity: new Prisma.Decimal(1), lineNumber: 1, unitPrice: amount, lineTotal: amount }],
        },
      },
      select: { id: true, clientReference: true },
    });
    return {
      tag,
      orderId: order.id,
      clientReference: order.clientReference as string,
      outboundId: outbound.id,
      cleanup: async () => {
        // Movement entries are kept (SET NULL) when their order goes, so remove them first.
        await prisma.carrierShipmentEvent.deleteMany({ where: { omsOrderId: order.id } });
        await prisma.omsOrder.deleteMany({ where: { id: order.id } });
        await prisma.outboundOrder.deleteMany({ where: { id: outbound.id } });
        await prisma.product.deleteMany({ where: { id: product.id } });
      },
    };
  }

  async function entriesOf(orderId: string) {
    return prisma.carrierShipmentEvent.findMany({ where: { omsOrderId: orderId }, orderBy: { createdAt: 'asc' } });
  }

  async function eventCount(orderId: string, eventType: string) {
    return prisma.omsOrderEvent.count({ where: { omsOrderId: orderId, eventType } });
  }

  return [
    {
      name: 'M1-01 (a) the warehouse hand-over puts the OMS order on Out for delivery and fixes the fee once',
      run: async () => {
        feeCalls.length = 0;
        try {
          await prisma.$transaction(
            async (tx) => {
              const f = await createLinkedOrder(tx, { omsStatus: 'ready_to_ship', outboundStatus: 'shipped' });

              await sync.syncFromOutbound(tx, f.outboundId);
              const first = await tx.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
              assert.equal(first.status, 'out_for_delivery', 'D-127: dispatch goes straight to Out for delivery');
              assert.ok(first.outForDeliveryAt, 'the dispatch time is stamped');
              assert.equal(feeCalls.filter((c) => c.omsOrderId === f.orderId && c.lock).length, 1, 'the fee is fixed once');
              const shippedEvents = () =>
                tx.omsOrderEvent.count({ where: { omsOrderId: f.orderId, eventType: 'oms.shipped' } });
              assert.equal(await shippedEvents(), 1, 'the dispatch event is recorded once');
              // Owner 2026-12-12: the hand-over adds "Left the main warehouse" once, as a removable system entry.
              const autoMoves = () =>
                tx.carrierShipmentEvent.findMany({
                  where: { omsOrderId: f.orderId, isCarrierEvent: false, normalizedStatus: 'left_main_warehouse' },
                  select: { eventType: true, sourceType: true },
                });
              assert.deepEqual(await autoMoves(), [{ eventType: 'staff_entry', sourceType: 'system' }]);

              // A second sync with the same outbound status changes nothing.
              await sync.syncFromOutbound(tx, f.outboundId);
              const second = await tx.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
              assert.equal(second.status, 'out_for_delivery');
              assert.equal(second.outForDeliveryAt?.toISOString(), first.outForDeliveryAt?.toISOString(), 'dispatch time unchanged');
              assert.equal(feeCalls.filter((c) => c.omsOrderId === f.orderId && c.lock).length, 1, 'still fixed once');
              assert.equal(await shippedEvents(), 1);
              assert.equal((await autoMoves()).length, 1, 'the automatic movement is not repeated');

              // The outbound order keeps its own shipped status (finance reads it as "left the warehouse").
              const ob = await tx.outboundOrder.findUniqueOrThrow({ where: { id: f.outboundId } });
              assert.equal(ob.status, 'shipped');
              throw ROLLBACK;
            },
            { timeout: 60_000 },
          );
        } catch (e) {
          if (e !== ROLLBACK) throw e;
        }
      },
    },
    {
      name: 'M1-01 (b) recording a failed attempt keeps the status and adds exactly one movement entry',
      run: async () => {
        const f = await createLinkedOrder(prisma, { omsStatus: 'out_for_delivery', outboundStatus: 'shipped' });
        try {
          const admin = await staff();
          const before = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });

          const res = await orders.markFailedDelivery(f.orderId, admin, '  customer did not answer  ');
          assert.equal(res.status, 'out_for_delivery', 'the status never changes');

          const after = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
          assert.equal(after.status, 'out_for_delivery');
          assert.equal(after.deliveryFailedAt, null, 'new entries do not set deliveryFailedAt');
          assert.equal(after.outForDeliveryAt?.toISOString(), before.outForDeliveryAt?.toISOString());

          const rows = await entriesOf(f.orderId);
          assert.equal(rows.length, 1, 'exactly one movement entry');
          const [entry] = rows;
          assert.equal(entry.eventType, 'failed_attempt');
          assert.equal(entry.normalizedStatus, 'delivery_failed');
          assert.equal(entry.sourceType, 'staff');
          assert.equal(entry.isCarrierEvent, false);
          assert.equal(entry.providerCode, 'manual');
          assert.equal(entry.notes, 'customer did not answer', 'the comment is trimmed and kept as an internal note');
          assert.equal(await eventCount(f.orderId, 'order.failed_attempt'), 1, 'one order event');
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'M1-01 (b) a failed attempt is refused outside Out for delivery and nothing is written',
      run: async () => {
        const f = await createLinkedOrder(prisma, { omsStatus: 'ready_to_ship', outboundStatus: 'ready_to_ship' });
        try {
          await refusedWith(
            orders.markFailedDelivery(f.orderId, await staff(), 'too early'),
            409,
            /only be recorded while the order is out for delivery/i,
          );
          assert.equal((await entriesOf(f.orderId)).length, 0);
          assert.equal(await eventCount(f.orderId, 'order.failed_attempt'), 0);
          const order = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
          assert.equal(order.status, 'ready_to_ship');
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'M1-01 (c) the failedAttempt filter returns the order with a failed attempt and not a plain Out for delivery one',
      run: async () => {
        const failed = await createLinkedOrder(prisma, { omsStatus: 'out_for_delivery', outboundStatus: 'shipped' });
        const plain = await createLinkedOrder(prisma, { omsStatus: 'out_for_delivery', outboundStatus: 'shipped' });
        try {
          const admin = await staff();
          await orders.markFailedDelivery(failed.orderId, admin, 'no answer');

          const list = async (tag: string, failedAttempt?: boolean) =>
            (
              await orders.list(admin, {
                companyId: FINANCE_TEST_COMPANY_ID,
                orderSearch: tag,
                limit: 50,
                offset: 0,
                ...(failedAttempt ? { failedAttempt: true } : {}),
              } as never)
            ).items.map((i: { id: string }) => i.id);

          assert.deepEqual(await list(failed.tag, true), [failed.orderId], 'the order with a failed attempt is listed');
          assert.deepEqual(await list(plain.tag, true), [], 'a plain Out for delivery order is not');
          assert.deepEqual(await list(plain.tag), [plain.orderId], 'without the sub-filter it is listed');

          const counts = async (tag: string) =>
            (await orders.statusNavCounts(admin, { companyId: FINANCE_TEST_COMPANY_ID, orderSearch: tag, limit: 50, offset: 0 } as never))
              .byStatus;
          assert.equal((await counts(failed.tag)).out_for_delivery_failed_attempt, 1);
          assert.equal((await counts(failed.tag)).shipped, 1, 'the order is also in the Out for delivery card');
          assert.equal((await counts(plain.tag)).out_for_delivery_failed_attempt, 0);
        } finally {
          await failed.cleanup();
          await plain.cleanup();
        }
      },
    },
    {
      name: 'M1-01 (d) a delivery revert lands on Out for delivery',
      run: async () => {
        const f = await createDeliveredCodOrder(prisma, { codAmount: '22.00' });
        try {
          const res = await orders.revertDelivery(f.orderId, await staff('finance'), { reason: 'Delivered by mistake' });
          assert.equal(res.status, 'out_for_delivery');
          const order = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
          assert.equal(order.status, 'out_for_delivery');
          assert.equal(order.deliveredAt, null);
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'M1-01 (e) the migration moves shipped and failed delivery orders to Out for delivery, once',
      run: async () => {
        const shipped = await createDeliveredCodOrder(prisma, { codAmount: '11.00', status: 'out_for_delivery' });
        const failed = await createDeliveredCodOrder(prisma, { codAmount: '12.00', status: 'out_for_delivery' });
        const returning = await createDeliveredCodOrder(prisma, { codAmount: '13.00', status: 'out_for_delivery' });
        try {
          const failedAt = new Date('2026-11-20T10:00:00Z');
          await prisma.omsOrder.update({ where: { id: shipped.orderId }, data: { status: 'shipped' } });
          await prisma.omsOrder.update({ where: { id: failed.orderId }, data: { status: 'failed_delivery', deliveryFailedAt: failedAt } });
          await prisma.omsOrder.update({ where: { id: returning.orderId }, data: { status: 'return_pending_receipt' } });

          const sql = readFileSync(
            join(__dirname, '../../../prisma/migrations/20270202120000_m1_01_merge_shipped_failed/migration.sql'),
            'utf8',
          );
          const statements = sql
            .split(/;\s*\n/)
            .map((st) => st.replace(/^\s*--.*$/gm, '').trim())
            .filter(Boolean);
          for (let run = 0; run < 2; run++) {
            for (const st of statements) await prisma.$executeRawUnsafe(st);
          }

          const byId = async (id: string) => prisma.omsOrder.findUniqueOrThrow({ where: { id } });
          assert.equal((await byId(shipped.orderId)).status, 'out_for_delivery', 'shipped -> Out for delivery');
          const f = await byId(failed.orderId);
          assert.equal(f.status, 'out_for_delivery', 'failed delivery -> Out for delivery');
          assert.equal(f.deliveryFailedAt?.toISOString(), failedAt.toISOString(), 'deliveryFailedAt kept');
          assert.equal((await byId(returning.orderId)).status, 'return_pending_receipt', 'a started return is untouched');

          const entries = await prisma.carrierShipmentEvent.findMany({ where: { omsOrderId: failed.orderId } });
          assert.equal(entries.length, 1, 'exactly one failed-attempt entry, even after running twice');
          assert.equal(entries[0].normalizedStatus, 'delivery_failed');
          assert.equal(entries[0].isCarrierEvent, false);
          assert.equal(entries[0].eventTimestamp?.toISOString(), failedAt.toISOString());
          assert.equal(await prisma.carrierShipmentEvent.count({ where: { omsOrderId: shipped.orderId } }), 0, 'no entry for a plain shipped order');
        } finally {
          await prisma.carrierShipmentEvent.deleteMany({ where: { omsOrderId: { in: [shipped.orderId, failed.orderId, returning.orderId] } } });
          await shipped.cleanup();
          await failed.cleanup();
          await returning.cleanup();
        }
      },
    },
  ];
}
