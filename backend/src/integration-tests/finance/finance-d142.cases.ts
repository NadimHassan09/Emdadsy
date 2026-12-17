/**
 * D-142 (owner 2026-12-17): a delivered order whose product was broken keeps its Delivered status and
 * its stock; staff set its COD to 0 (the buyer gets the money back, the client still pays shipping).
 *   A super_admin sets COD to 0: COD record current amount 0 (one correction of minus the amount),
 *     order COD 0, status still Delivered, no return, shipping fee unchanged, audit row with reason and
 *     an order event. A second call is refused (already 0).
 *   B warehouse staff (wh_operator) may do it; client_admin and viewer may not.
 *   C refused: no reason, order not Delivered, COD already paid to the client (paid out; settled in the unit test).
 *   D every other correction still stays above 0 (D-027), and a client can never type a COD.
 * Rows are removed in `finally`.
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';

import { ForbiddenException } from '@nestjs/common';
import { Prisma, PrismaClient, UserRole } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { CodRecordsService } from '../../modules/cod/cod-records.service';
import { OmsOrderEventsService } from '../../modules/oms/oms-order-events.service';
import { OmsOrdersService } from '../../modules/oms/oms-orders.service';
import { OmsOutboundSyncService } from '../../modules/oms/oms-outbound-sync.service';
import { OrderAllocationService } from '../../modules/oms/order-allocation.service';

import { FINANCE_TEST_COMPANY_ID, seedAdminId } from './finance-fixtures';

type Case = { name: string; run: () => Promise<void> };

export function d142Cases(prisma: PrismaClient): Case[] {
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
    n,
    n,
    { cancelUnconfirmedDraftReturns: async () => ({ cancelledIds: [] }) } as never,
    n,
    n,
    n,
    audit,
  );

  async function principal(role: UserRole) {
    const isClient = role === 'client_admin' || role === 'client_staff';
    return {
      id: await seedAdminId(prisma),
      role,
      companyId: isClient ? FINANCE_TEST_COMPANY_ID : null,
      tenantScope: isClient ? 'company' : 'all',
      authorizedCompanyIds: isClient ? [FINANCE_TEST_COMPANY_ID] : [],
      email: 'finance-suite@emdad.example',
    } as never;
  }

  type Fixture = { orderId: string; codId: string; cleanup: () => Promise<void> };

  /** A delivered COD order (20 USD, shipping fee 4) with its Pending COD record. */
  async function delivered(): Promise<Fixture> {
    const createdBy = await seedAdminId(prisma);
    const tag = randomUUID().slice(0, 8);
    const order = await prisma.omsOrder.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        status: 'delivered',
        requiredShipDate: new Date(),
        paymentMethod: 'COD',
        codAmount: new Prisma.Decimal('20.00'),
        shippingFee: new Prisma.Decimal('4.00'),
        currency: 'USD',
        clientReference: `D142-${tag}`,
        deliveredAt: new Date(),
        createdBy,
      } as never,
      select: { id: true },
    });
    const rec = await cod.generateForDeliveredOrder(await principal('super_admin'), order.id);
    assert.ok(rec, 'the delivered order gets its COD record');
    return {
      orderId: order.id,
      codId: rec.id,
      cleanup: async () => {
        await prisma.codAdjustment.deleteMany({ where: { codRecordId: rec.id } });
        await prisma.omsOrderEvent.deleteMany({ where: { omsOrderId: order.id } });
        await prisma.codRecord.deleteMany({ where: { omsOrderId: order.id } });
        await prisma.omsOrder.deleteMany({ where: { id: order.id } });
      },
    };
  }

  const current = async (codId: string) => (await prisma.codRecord.findUniqueOrThrow({ where: { id: codId } })).originalAmount
    .plus((await prisma.codAdjustment.aggregate({ where: { codRecordId: codId }, _sum: { amount: true } }))._sum.amount ?? 0)
    .toString();

  async function refused(p: Promise<unknown>, pattern: RegExp, what: string) {
    await assert.rejects(p, (e: Error) => pattern.test(e.message), what);
  }

  return [
    {
      name: 'D-142 A: owner sets a delivered order COD to 0; order stays Delivered, fee kept, audited',
      run: async () => {
        const f = await delivered();
        try {
          const out = await cod.zeroAfterDelivery(f.codId, await principal('super_admin'), { reason: 'Product arrived broken' });
          assert.equal(Number(out.currentAmount), 0);
          assert.equal(Number(await current(f.codId)), 0);
          const o = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
          assert.equal(o.status, 'delivered');
          assert.equal(Number(o.codAmount), 0);
          assert.equal(Number(o.shippingFee), 4, 'the shipping fee is not touched');
          const adj = await prisma.codAdjustment.findMany({ where: { codRecordId: f.codId } });
          assert.equal(adj.length, 1);
          assert.equal(Number(adj[0].amount), -20);
          assert.equal(adj[0].reason, 'Product arrived broken');
          assert.equal(await prisma.omsReturn.count({ where: { omsOrderId: f.orderId } }), 0, 'no return is created');
          const ev = await prisma.omsOrderEvent.count({ where: { omsOrderId: f.orderId, eventType: 'cod.zeroed_after_delivery' } });
          assert.equal(ev, 1);
          const auditRows = await prisma.$queryRaw<{ new_state: Record<string, unknown> }[]>`
            SELECT new_state FROM audit_logs WHERE resource_id = ${f.codId}::uuid AND action = 'finance.cod.adjusted'`;
          assert.equal(auditRows.length, 1);
          assert.equal(auditRows[0].new_state.reason, 'Product arrived broken');
          assert.equal(auditRows[0].new_state.kind, 'zeroed_after_delivery');
          assert.equal(Number(auditRows[0].new_state.currentAmount), 0);
          await refused(cod.zeroAfterDelivery(f.codId, await principal('super_admin'), { reason: 'again' }), /already 0/, 'second call');
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'D-142 B: warehouse staff may set COD to 0; client and viewer may not',
      run: async () => {
        const f = await delivered();
        try {
          await assert.rejects(cod.zeroAfterDelivery(f.codId, await principal('client_admin'), { reason: 'broken' }), ForbiddenException);
          await assert.rejects(cod.zeroAfterDelivery(f.codId, await principal('viewer'), { reason: 'broken' }), ForbiddenException);
          assert.equal(Number(await current(f.codId)), 20, 'nothing changed after the refusals');
          const out = await cod.zeroAfterDelivery(f.codId, await principal('wh_operator'), { reason: 'Broken, checked in the warehouse' });
          assert.equal(Number(out.currentAmount), 0);
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'D-142 C: refused without a reason, before delivery, and once the COD was paid to the client',
      run: async () => {
        const f = await delivered();
        try {
          const admin = await principal('wh_manager');
          await refused(cod.zeroAfterDelivery(f.codId, admin, { reason: ' ' }), /reason is required/, 'no reason');
          await prisma.omsOrder.update({ where: { id: f.orderId }, data: { status: 'out_for_delivery' } });
          await refused(cod.zeroAfterDelivery(f.codId, admin, { reason: 'broken' }), /only on a delivered order/, 'not delivered');
          await prisma.omsOrder.update({ where: { id: f.orderId }, data: { status: 'delivered' } });
          // Paid out here; Settled is written only by its settlement (DB trigger), so the rule's unit test covers it.
          await prisma.codRecord.update({ where: { id: f.codId }, data: { status: 'paid_out' } });
          await refused(cod.zeroAfterDelivery(f.codId, admin, { reason: 'broken' }), /already paid to the client/, 'paid_out');
          assert.equal(Number(await current(f.codId)), 20);
          assert.equal(Number((await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } })).codAmount), 20);
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'D-142 D: other corrections still stay above 0 (D-027); a client never types a COD',
      run: async () => {
        const f = await delivered();
        try {
          await refused(
            cod.addManualAdjustment(f.codId, await principal('super_admin'), { amount: -20, reason: 'to zero' }),
            /must stay above 0/,
            'general correction to 0',
          );
          await assert.rejects(
            orders.update(f.orderId, await principal('client_admin'), { codAmount: 0 } as never),
            ForbiddenException,
          );
          assert.equal(Number(await current(f.codId)), 20);
        } finally {
          await f.cleanup();
        }
      },
    },
  ];
}
