/**
 * Milestone 14: permanent deletion of cancelled OMS orders (FIN-0189, FIN-0190, FIN-0191; D-014, D-040).
 * Every case calls `OmsOrderDeletionService`, the exact service behind the admin "Delete permanently"
 * button (`GET /oms/orders/:id/delete-check`, `DELETE /oms/orders/:id`).
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';

import { Prisma, PrismaClient, UserRole } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { OmsOrderDeletionService } from '../../modules/oms/oms-order-deletion.service';
import { OutboundService } from '../../modules/outbound/outbound.service';

import { FINANCE_TEST_COMPANY_ID, seedAdminId } from './finance-fixtures';

type Case = { name: string; run: () => Promise<void> };

export function m14Cases(prisma: PrismaClient): Case[] {
  const realtime = { emitOmsOrderEvent: () => undefined, emitAuditLogCreated: () => undefined } as never;
  const deletion = new OmsOrderDeletionService(
    prisma as never,
    new CompanyAccessService(prisma as never),
    new AuditLogService(prisma as never, realtime),
    realtime,
  );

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

  type Cancelled = {
    orderId: string;
    outboundId: string | null;
    productId: string;
    locationId: string;
    cleanup: () => Promise<void>;
  };

  /**
   * A cancelled COD order the way the cancel button leaves it: status cancelled with who and when,
   * an `oms.cancelled` event, and optionally a cancelled outbound and a COD record.
   */
  async function createCancelledOrder(
    opts: { status?: string; outbound?: boolean; cod?: string | null; cancelReason?: string } = {},
  ): Promise<Cancelled> {
    const createdBy = await seedAdminId(prisma);
    const tag = randomUUID().slice(0, 8);
    const amount = new Prisma.Decimal('12.00');
    const status = (opts.status ?? 'cancelled') as never;
    const location = await prisma.location.findFirstOrThrow({ where: { status: 'active' }, select: { id: true } });
    const product = await prisma.product.create({
      data: { companyId: FINANCE_TEST_COMPANY_ID, name: `M14 product ${tag}`, sku: `M14-${tag}`, weightKg: new Prisma.Decimal('1') },
      select: { id: true },
    });
    const outbound = opts.outbound
      ? await prisma.outboundOrder.create({
          data: {
            companyId: FINANCE_TEST_COMPANY_ID,
            destinationAddress: `M14 ${tag}`,
            requiredShipDate: new Date(),
            createdBy,
            status: 'cancelled',
            cancelledAt: new Date(),
            cancelledBy: createdBy,
            lines: { create: [{ productId: product.id, requestedQuantity: new Prisma.Decimal(3), lineNumber: 1 }] },
          } as never,
          select: { id: true },
        })
      : null;
    const order = await prisma.omsOrder.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        status,
        outboundOrderId: outbound?.id ?? null,
        requiredShipDate: new Date(),
        paymentMethod: 'COD',
        codAmount: amount,
        currency: 'USD',
        clientReference: `M14-${tag}`,
        createdBy,
        cancelledAt: status === 'cancelled' ? new Date() : null,
        cancelledBy: status === 'cancelled' ? createdBy : null,
        cancelledFromStatus: status === 'cancelled' ? 'processing' : null,
        lines: {
          create: [{ productId: product.id, requestedQuantity: new Prisma.Decimal(3), lineNumber: 1, unitPrice: amount, lineTotal: amount }],
        },
        omsEvents: {
          create: [
            {
              companyId: FINANCE_TEST_COMPANY_ID,
              eventType: 'oms.cancelled',
              createdBy,
              outboundOrderId: outbound?.id ?? null,
              payload: { previousStatus: 'processing', reason: opts.cancelReason ?? 'customer ordered twice' },
            },
          ],
        },
      } as never,
      select: { id: true },
    });
    if (opts.cod) {
      const rec = await prisma.codRecord.create({
        data: {
          companyId: FINANCE_TEST_COMPANY_ID,
          omsOrderId: order.id,
          originalAmount: amount,
          currency: 'USD',
          status: opts.cod as never,
          accountAmount: amount,
          createdBy,
        },
        select: { id: true },
      });
      await prisma.codAdjustment.create({
        data: { codRecordId: rec.id, amount: new Prisma.Decimal('-1'), reason: 'M14 test', createdBy },
      });
    }
    return {
      orderId: order.id,
      outboundId: outbound?.id ?? null,
      productId: product.id,
      locationId: location.id,
      cleanup: async () => {
        const ids = [order.id, ...(outbound ? [outbound.id] : [])];
        const items = await prisma.invoiceOrderItem.findMany({ where: { orderId: { in: ids } }, select: { invoiceId: true } });
        await prisma.invoice.deleteMany({ where: { id: { in: items.map((i) => i.invoiceId) } } });
        await prisma.omsReturn.deleteMany({ where: { omsOrderId: order.id } });
        await prisma.omsOrder.deleteMany({ where: { id: order.id } });
        if (outbound) await prisma.outboundOrder.deleteMany({ where: { id: outbound.id } });
        // inventory_ledger is append-only: a product with ledger rows stays (as in the sprint2 suite).
        const ledger = await prisma.inventoryLedger.count({ where: { productId: product.id } });
        if (ledger === 0) await prisma.product.deleteMany({ where: { id: product.id } });
      },
    };
  }

  async function ledgerRow(f: Cancelled, dir: 'out' | 'in', qty = '3') {
    await prisma.inventoryLedger.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        productId: f.productId,
        fromLocationId: dir === 'out' ? f.locationId : null,
        toLocationId: dir === 'in' ? f.locationId : null,
        movementType: dir === 'out' ? 'outbound_pick' : 'return_receive',
        quantity: new Prisma.Decimal(qty),
        referenceType: 'outbound_order',
        referenceId: f.outboundId!,
        operatorId: await seedAdminId(prisma),
        idempotencyKey: `m14:${f.outboundId}:${dir}:${randomUUID()}`,
      },
    });
  }

  async function archiveRows(orderId: string) {
    return prisma.omsDeletedOrderArchive.findMany({ where: { omsOrderId: orderId } });
  }

  async function audits(orderId: string) {
    return prisma.$queryRaw<{ new_state: Record<string, unknown>; actor_role: string }[]>`
      SELECT new_state, actor_role FROM audit_logs
      WHERE resource_id = ${orderId}::uuid AND action = 'OMS_ORDER_DELETED_PERMANENTLY'`;
  }

  async function stillThere(orderId: string) {
    assert.equal(await prisma.omsOrder.count({ where: { id: orderId } }), 1, 'the order is still there');
    assert.equal((await archiveRows(orderId)).length, 0, 'no archive row');
  }

  // ---- FIN-0191 ------------------------------------------------------------------------------

  async function onlyManagersDelete() {
    const f = await createCancelledOrder({ cod: 'pending' });
    try {
      for (const role of ['finance', 'wh_operator', 'inventory_controller', 'viewer'] as const) {
        await refused(deletion.deletePermanently(f.orderId, await staff(role), 'duplicate order'), 403);
        const check = await deletion.check(f.orderId, await staff(role));
        assert.equal(check.allowedRole, false, `${role} is not offered the delete`);
        assert.equal(check.deletable, false);
      }
      await stillThere(f.orderId);
      const check = await deletion.check(f.orderId, await staff('wh_manager'));
      assert.equal(check.allowedRole, true);
      assert.equal(check.deletable, true);
    } finally {
      await f.cleanup();
    }
  }

  async function reasonRequired() {
    const f = await createCancelledOrder();
    try {
      const admin = await staff('super_admin');
      await refused(deletion.deletePermanently(f.orderId, admin, undefined), 400, /reason/);
      await refused(deletion.deletePermanently(f.orderId, admin, '  x '), 400, /reason/);
      await stillThere(f.orderId);
    } finally {
      await f.cleanup();
    }
  }

  // ---- FIN-0189 ------------------------------------------------------------------------------

  async function eachConditionBlocks() {
    const admin = await staff('super_admin');
    const conditions: Array<{
      code: string;
      message: RegExp;
      setup?: Parameters<typeof createCancelledOrder>[0];
      apply?: (f: Cancelled) => Promise<void>;
    }> = [
      { code: 'not_cancelled', message: /Only cancelled orders/, setup: { status: 'waiting_for_confirmation' } },
      {
        code: 'on_invoice_or_settlement',
        message: /invoice or settlement/,
        setup: { outbound: true },
        apply: async (f) => {
          // A removed (inactive) and uncharged line still blocks: "including removed lines".
          const inv = await prisma.invoice.create({ data: { companyId: FINANCE_TEST_COMPANY_ID }, select: { id: true } });
          await prisma.invoiceOrderItem.create({
            data: {
              invoiceId: inv.id,
              companyId: FINANCE_TEST_COMPANY_ID,
              orderKind: 'outbound',
              orderId: f.outboundId!,
              orderNumber: 'M14',
              orderStatus: 'cancelled',
              charged: false,
              active: false,
            },
          });
        },
      },
      { code: 'cod_paid_or_settled', message: /COD was paid out/, setup: { cod: 'paid_out' } },
      {
        code: 'has_return',
        message: /has a return/,
        apply: async (f) => {
          await prisma.omsReturn.create({
            data: { companyId: FINANCE_TEST_COMPANY_ID, omsOrderId: f.orderId, createdBy: await seedAdminId(prisma) } as never,
          });
        },
      },
      {
        code: 'live_carrier_shipment',
        message: /live carrier shipment \(M14-AWB\)/,
        setup: { outbound: true },
        apply: async (f) => {
          const provider =
            (await prisma.shippingProvider.findFirst({ select: { id: true, code: true } })) ??
            (await prisma.shippingProvider.create({ data: { code: 'm14_test', name: 'M14 test carrier' }, select: { id: true, code: true } }));
          await prisma.carrierShipment.create({
            data: { outboundOrderId: f.outboundId!, providerId: provider.id, providerCode: provider.code, status: 'created', externalAwb: 'M14-AWB' },
          });
        },
      },
      {
        code: 'stock_not_restored',
        message: /Stock was taken/,
        setup: { outbound: true },
        apply: async (f) => {
          await ledgerRow(f, 'out', '3');
          await ledgerRow(f, 'in', '2');
        },
      },
    ];
    for (const c of conditions) {
      const f = await createCancelledOrder(c.setup);
      try {
        await c.apply?.(f);
        const check = await deletion.check(f.orderId, admin);
        assert.deepEqual(check.blockers.map((b) => b.code), [c.code], `only ${c.code} is reported`);
        assert.equal(check.deletable, false);
        await refused(deletion.deletePermanently(f.orderId, admin, 'duplicate order'), 409, c.message);
        await stillThere(f.orderId);
      } finally {
        await f.cleanup();
      }
    }
  }

  async function restoredStockMayBeDeleted() {
    const f = await createCancelledOrder({ outbound: true });
    try {
      await ledgerRow(f, 'out', '3');
      await ledgerRow(f, 'in', '3');
      const admin = await staff('wh_manager');
      assert.equal((await deletion.check(f.orderId, admin)).deletable, true, 'exactly restored stock does not block (Q-31)');
      const res = await deletion.deletePermanently(f.orderId, admin, 'entered by mistake');
      assert.equal(res.outboundDeleted, false, 'the outbound stays because it has ledger rows');
      assert.equal(await prisma.omsOrder.count({ where: { id: f.orderId } }), 0, 'the order is gone');
      const outbound = await prisma.outboundOrder.findUniqueOrThrow({ where: { id: f.outboundId! } });
      assert.equal(outbound.status, 'cancelled', 'the outbound stays cancelled');
      assert.equal(
        await prisma.inventoryLedger.count({ where: { referenceType: 'outbound_order', referenceId: f.outboundId! } }),
        2,
        'the ledger is untouched',
      );
      const [archive] = await archiveRows(f.orderId);
      assert.equal(archive.outboundOrderId, f.outboundId);
      assert.equal(archive.outboundDeleted, false);
    } finally {
      await f.cleanup();
    }
  }

  // ---- FIN-0190 ------------------------------------------------------------------------------

  async function deletionArchivesAndRemovesCod() {
    const f = await createCancelledOrder({ outbound: true, cod: 'pending', cancelReason: 'client asked to cancel' });
    try {
      const cod = await prisma.codRecord.findUniqueOrThrow({ where: { omsOrderId: f.orderId } });
      const admin = await staff('super_admin');
      const res = await deletion.deletePermanently(f.orderId, admin, '  created twice by mistake ');
      assert.equal(res.ok, true);
      assert.equal(res.outboundDeleted, true, 'an outbound with no stock, shipment or document goes too');

      // No row points at the deleted order any more.
      assert.equal(await prisma.omsOrder.count({ where: { id: f.orderId } }), 0);
      assert.equal(await prisma.omsOrderLine.count({ where: { omsOrderId: f.orderId } }), 0);
      assert.equal(await prisma.omsOrderEvent.count({ where: { omsOrderId: f.orderId } }), 0);
      assert.equal(await prisma.codRecord.count({ where: { omsOrderId: f.orderId } }), 0, 'the COD is removed with the order');
      assert.equal(await prisma.codAdjustment.count({ where: { codRecordId: cod.id } }), 0);
      assert.equal(await prisma.omsBatchOrder.count({ where: { omsOrderId: f.orderId } }), 0);
      assert.equal(await prisma.inboundSourceAllocation.count({ where: { omsOrderId: f.orderId } }), 0);
      assert.equal(await prisma.outboundOrder.count({ where: { id: f.outboundId! } }), 0);

      const rows = await archiveRows(f.orderId);
      assert.equal(rows.length, 1, 'one archive row');
      const a = rows[0];
      assert.equal(a.status, 'cancelled');
      assert.equal(a.cancelledFromStatus, 'processing');
      assert.equal(a.cancellationReason, 'client asked to cancel');
      assert.equal(a.deletionReason, 'created twice by mistake');
      assert.equal(a.deletedByRole, 'super_admin');
      const snap = a.snapshot as unknown as { order: { id: string }; lines: unknown[]; cod: { id: string; adjustments: unknown[] }; events: unknown[] };
      assert.equal(snap.order.id, f.orderId);
      assert.equal(snap.lines.length, 1);
      assert.equal(snap.cod.id, cod.id);
      assert.equal(snap.cod.adjustments.length, 1);
      assert.ok(snap.events.length >= 1, 'events are kept in the snapshot');

      const logged = await audits(f.orderId);
      assert.equal(logged.length, 1, 'one audit entry');
      assert.equal(logged[0].new_state.reason, 'created twice by mistake');
      assert.equal(logged[0].new_state.archiveId, a.id);
      assert.equal(logged[0].actor_role, 'super_admin');

      await refused(deletion.deletePermanently(f.orderId, admin, 'again'), 404);
    } finally {
      await f.cleanup();
    }
  }

  async function archiveIsAppendOnly() {
    const f = await createCancelledOrder();
    try {
      await deletion.deletePermanently(f.orderId, await staff('super_admin'), 'duplicate order');
      const [a] = await archiveRows(f.orderId);
      await assert.rejects(
        prisma.omsDeletedOrderArchive.update({ where: { id: a.id }, data: { deletionReason: 'changed' } }),
        /append-only/,
      );
      await assert.rejects(prisma.omsDeletedOrderArchive.delete({ where: { id: a.id } }), /append-only/);
      assert.equal((await archiveRows(f.orderId))[0].deletionReason, 'duplicate order');
    } finally {
      await f.cleanup();
    }
  }

  async function outboundOfOmsOrderNotDeletable() {
    const f = await createCancelledOrder({ outbound: true });
    try {
      const outbound = new OutboundService(
        prisma as never, null as never, null as never, null as never, null as never, null as never,
        realtime, null as never, new CompanyAccessService(prisma as never),
        new AuditLogService(prisma as never, realtime), null as never, null as never,
      );
      await refused(outbound.remove(f.outboundId!, await staff('super_admin')), 409, /belongs to OMS order .*Delete the OMS order permanently/);
      assert.equal(await prisma.outboundOrder.count({ where: { id: f.outboundId! } }), 1, 'the outbound is still there');
      assert.equal(await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } }).then((o) => o.outboundOrderId), f.outboundId);
    } finally {
      await f.cleanup();
    }
  }

  return [
    { name: 'FIN-0189 an outbound linked to an OMS order cannot be deleted on its own; the refusal names the OMS order', run: outboundOfOmsOrderNotDeletable },
    { name: 'FIN-0191 only super_admin and wh_manager may delete permanently; other roles are refused and nothing changes', run: onlyManagersDelete },
    { name: 'FIN-0191 a permanent deletion without a reason is refused', run: reasonRequired },
    { name: 'FIN-0189 each blocking condition refuses the deletion and is named', run: eachConditionBlocks },
    { name: 'FIN-0189 an order whose stock was exactly put back may be deleted; its outbound and ledger stay', run: restoredStockMayBeDeleted },
    { name: 'FIN-0190 deletion writes one archive row and one audit entry and removes the order with its COD', run: deletionArchivesAndRemovesCod },
    { name: 'FIN-0190 the deleted-order archive is append-only', run: archiveIsAppendOnly },
  ];
}
