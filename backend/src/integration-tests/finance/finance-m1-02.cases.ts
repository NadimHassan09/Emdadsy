/**
 * M1-02 / D-126 (REMAINING-WORK-AGREED.md section 4): "Revert delivery" is refused while the order's
 * COD is Available, with "Move the COD back to Pending first" (same pattern as D-011), for every role;
 * only finance writers (D-007) may revert; the revert lands on Out for delivery (M1-01 moved dispatch and revert together, D-127). Every case calls the services behind the buttons: `OmsOrdersService.revertDelivery`
 * (order page "Revert delivery"), `CodRecordsService.setStatus` (COD status buttons) and
 * `CodRecordsService.voidForDeliveryRevert`.
 */
import { strict as assert } from 'node:assert';

import { PrismaClient, UserRole } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { CodRecordsService } from '../../modules/cod/cod-records.service';
import { OmsOrderEventsService } from '../../modules/oms/oms-order-events.service';
import { OmsOrdersService } from '../../modules/oms/oms-orders.service';
import { OmsOutboundSyncService } from '../../modules/oms/oms-outbound-sync.service';
import { OrderAllocationService } from '../../modules/oms/order-allocation.service';

import { createDeliveredCodOrder, seedAdminId } from './finance-fixtures';

type Case = { name: string; run: () => Promise<void> };

export function m102Cases(prisma: PrismaClient): Case[] {
  const realtime = {
    emitOmsOrderEvent: () => undefined,
    emitAuditLogCreated: () => undefined,
    emitInventoryChanged: () => undefined,
    emitCodUpdated: () => undefined,
  } as never;
  const companyAccess = new CompanyAccessService(prisma as never);
  const events = new OmsOrderEventsService(prisma as never);
  const allocation = new OrderAllocationService({ get: () => 'false' } as never, events);
  const sync = new OmsOutboundSyncService(prisma as never, events, allocation, realtime);
  const cod = new CodRecordsService(prisma as never, companyAccess, realtime, {} as never, { get: () => undefined } as never);
  const n = null as never;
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
    n, // autoReturn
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

  async function revertEvents(orderId: string) {
    return prisma.omsOrderEvent.count({ where: { omsOrderId: orderId, eventType: 'oms.delivery_reverted' } });
  }

  return [
    {
      name: 'M1-02 revert delivery is refused while the COD is Available, and nothing changes',
      run: async () => {
        const f = await createDeliveredCodOrder(prisma, { codAmount: '25.00' });
        try {
          const admin = await staff();
          await cod.setStatus(f.codRecordId, admin, 'available');
          const before = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });

          await refusedWith(
            orders.revertDelivery(f.orderId, admin, { reason: 'Delivered by mistake' }),
            409,
            /Move the COD back to Pending first/,
          );

          const after = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
          assert.equal(after.status, 'delivered', 'the order stays Delivered');
          assert.equal(after.deliveredAt?.toISOString(), before.deliveredAt?.toISOString(), 'delivery time kept');
          const rec = await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codRecordId } });
          assert.equal(rec.status, 'available', 'the COD stays Available');
          assert.equal(rec.invalidatedAt, null);
          assert.equal(await revertEvents(f.orderId), 0, 'no revert event');
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'M1-02 after the COD goes back to Pending a finance user reverts; the order is Out for delivery again',
      run: async () => {
        const f = await createDeliveredCodOrder(prisma, { codAmount: '26.00' });
        try {
          const admin = await staff();
          await cod.setStatus(f.codRecordId, admin, 'available');
          await cod.setStatus(f.codRecordId, admin, 'pending');

          const res = await orders.revertDelivery(f.orderId, await staff('finance'), { reason: 'Delivered by mistake' });
          assert.equal(res.status, 'out_for_delivery');

          const order = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
          // M1-01 (D-126 item 1, D-127): the revert target moved from Shipped to Out for delivery.
          assert.equal(order.status, 'out_for_delivery', 'the revert target is Out for delivery');
          assert.equal(order.deliveredAt, null, 'delivery time cleared');
          const rec = await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codRecordId } });
          assert.equal(rec.status, 'invalidated', 'the Pending COD is invalidated (FIN-0044)');
          assert.equal(rec.invalidationReason, 'Delivered by mistake');
          assert.equal(await revertEvents(f.orderId), 1);
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'M1-02 D-126 a wh_operator may not revert a delivery (403) and nothing changes',
      run: async () => {
        const f = await createDeliveredCodOrder(prisma, { codAmount: '24.00' });
        try {
          const operator = await staff('wh_operator');
          await refusedWith(orders.revertDelivery(f.orderId, operator, { reason: 'Delivered by mistake' }), 403, /finance action/);
          await refusedWith(cod.voidForDeliveryRevert(operator, f.orderId, 'reverted'), 403, /finance action/);
          const order = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
          assert.equal(order.status, 'delivered');
          const rec = await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codRecordId } });
          assert.equal(rec.status, 'pending', 'the COD is untouched');
          assert.equal(await revertEvents(f.orderId), 0);
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'M1-02 voidForDeliveryRevert itself refuses an Available COD',
      run: async () => {
        const f = await createDeliveredCodOrder(prisma, { codAmount: '27.00' });
        try {
          const admin = await staff();
          await cod.setStatus(f.codRecordId, admin, 'available');
          await refusedWith(cod.voidForDeliveryRevert(admin, f.orderId, 'reverted'), 409, /Move the COD back to Pending first/);
          const rec = await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codRecordId } });
          assert.equal(rec.status, 'available');
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'M1-02 a Paid out COD still locks the revert (D-010)',
      run: async () => {
        const f = await createDeliveredCodOrder(prisma, { codAmount: '28.00' });
        try {
          const admin = await staff();
          await prisma.codRecord.update({ where: { id: f.codRecordId }, data: { status: 'paid_out' } });
          await refusedWith(orders.revertDelivery(f.orderId, admin, { reason: 'Delivered by mistake' }), 409, /paid out/i);
          const order = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
          assert.equal(order.status, 'delivered');
          assert.equal(await revertEvents(f.orderId), 0);
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'M1-02 an order that is not Delivered cannot be reverted and its COD is untouched',
      run: async () => {
        const f = await createDeliveredCodOrder(prisma, { codAmount: '29.00' });
        try {
          const admin = await staff();
          await prisma.omsOrder.update({ where: { id: f.orderId }, data: { status: 'out_for_delivery' } });
          await assert.rejects(orders.revertDelivery(f.orderId, admin, { reason: 'Delivered by mistake' }));
          const rec = await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codRecordId } });
          assert.equal(rec.status, 'pending', 'the COD is not voided');
        } finally {
          await f.cleanup();
        }
      },
    },
  ];
}
