/**
 * Milestone 7: cancellation and revert (D-012, D-013, D-015, D-090..D-097; FIN-0181..FIN-0197, FIN-0204, FIN-0216).
 * Every case calls the services behind the buttons: `OmsOrdersService.cancel` (admin "Cancel order",
 * bulk cancel and the client portal cancel), `revertCancel` / `revertCancelPreview` ("Revert
 * cancellation"), `restoreCancelledStock` ("Goods are back"), `listCancelledLiveShipments` /
 * `markCancelShipmentHandled` (the live-shipment list), and `OmsOutboundSyncService.syncFromOutbound`
 * (the outbound "Cancel" button's OMS side).
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';

import { MovementType, Prisma, PrismaClient, UserRole } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { InventoryConsistencyService } from '../../modules/inventory/inventory-consistency.service';
import { LedgerIdempotencyService } from '../../modules/inventory/ledger-idempotency.service';
import { StockHelpers } from '../../modules/inventory/stock.helpers';
import { OmsCancellationService } from '../../modules/oms/oms-cancellation.service';
import { OmsOrderEventsService } from '../../modules/oms/oms-order-events.service';
import { OmsOrdersService } from '../../modules/oms/oms-orders.service';
import { OmsOutboundSyncService } from '../../modules/oms/oms-outbound-sync.service';
import { EligibilityService } from '../../modules/finance/eligibility/eligibility.service';
import { OrderAllocationService } from '../../modules/oms/order-allocation.service';

import { FINANCE_TEST_COMPANY_ID, seedAdminId } from './finance-fixtures';

type Case = { name: string; run: () => Promise<void> };

export function m7Cases(prisma: PrismaClient): Case[] {
  const realtime = {
    emitOmsOrderEvent: () => undefined,
    emitAuditLogCreated: () => undefined,
    emitInventoryChanged: () => undefined,
    emitCodUpdated: () => undefined,
  } as never;
  const companyAccess = new CompanyAccessService(prisma as never);
  const events = new OmsOrderEventsService(prisma as never);
  // Allocation on order create is off in the suite (no reservations to release).
  const allocation = new OrderAllocationService({ get: () => 'false' } as never, events);
  const ledger = new LedgerIdempotencyService(prisma as never);
  const cancellation = new OmsCancellationService(
    new StockHelpers(new InventoryConsistencyService(prisma as never, companyAccess)),
    ledger,
    events,
    allocation,
  );
  const sync = new OmsOutboundSyncService(prisma as never, events, allocation, realtime, undefined, cancellation);
  const carrierCalls: unknown[] = [];
  const shippingTracking = {
    requestSilaCancel: async (p: unknown) => {
      carrierCalls.push(p);
      return { outcome: 'sent' };
    },
  } as never;
  const n = null as never;
  const orders = new OmsOrdersService(
    prisma as never,
    n, // outbound
    companyAccess,
    allocation,
    events,
    sync,
    realtime,
    n, // cod
    n, // shipping
    shippingTracking,
    n, // geo
    n, // autoReturn
    n, // shippingFees
    n, // billingAccess
    n, // omsReturns
    new AuditLogService(prisma as never, realtime),
    undefined,
    cancellation,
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

  let clientUserId: string | null = null;
  async function client() {
    if (!clientUserId) {
      const u = await prisma.user.create({
        data: {
          companyId: FINANCE_TEST_COMPANY_ID,
          email: `m7-client-${randomUUID().slice(0, 8)}@emdad.test`,
          passwordHash: 'x',
          fullName: 'M7 client',
          role: 'client_admin',
        },
        select: { id: true },
      });
      clientUserId = u.id;
    }
    return {
      id: clientUserId,
      role: 'client_admin',
      companyId: FINANCE_TEST_COMPANY_ID,
      tenantScope: 'restricted' as const,
      authorizedCompanyIds: [FINANCE_TEST_COMPANY_ID],
    } as never;
  }

  async function refused(p: Promise<unknown>, status: number, message?: RegExp) {
    await assert.rejects(p, (e: { getStatus?: () => number; message?: string }) => {
      assert.equal(e.getStatus?.(), status, `HTTP ${status} expected, got ${e.getStatus?.()}: ${e.message}`);
      if (message) assert.match(e.message ?? '', message);
      return true;
    });
  }

  type F = {
    orderId: string;
    outboundId: string | null;
    productId: string;
    locationId: string;
    codId: string | null;
    cleanup: () => Promise<void>;
  };

  /**
   * An Acme COD order in the given stage. `outbound` links an outbound in that status; `picked`
   * writes an `outbound_pick` of that quantity (stock left the shelf); `live` adds a live Fatih shipment.
   */
  async function createOrder(opts: {
    status: string;
    outbound?: string;
    picked?: number;
    live?: boolean;
    cod?: string | null;
  }): Promise<F> {
    const createdBy = await seedAdminId(prisma);
    const tag = randomUUID().slice(0, 8);
    const amount = new Prisma.Decimal('15.00');
    const location = await prisma.location.findFirstOrThrow({ where: { status: 'active' }, select: { id: true } });
    const product = await prisma.product.create({
      data: { companyId: FINANCE_TEST_COMPANY_ID, name: `M7 product ${tag}`, sku: `M7-${tag}`, weightKg: new Prisma.Decimal('1') },
      select: { id: true },
    });
    const outbound = opts.outbound
      ? await prisma.outboundOrder.create({
          data: {
            companyId: FINANCE_TEST_COMPANY_ID,
            destinationAddress: `M7 ${tag}`,
            requiredShipDate: new Date(),
            createdBy,
            status: opts.outbound,
            lines: { create: [{ productId: product.id, requestedQuantity: new Prisma.Decimal(3), lineNumber: 1 }] },
          } as never,
          select: { id: true, orderNumber: true },
        })
      : null;
    const order = await prisma.omsOrder.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        status: opts.status,
        outboundOrderId: outbound?.id ?? null,
        requiredShipDate: new Date(),
        paymentMethod: 'COD',
        codAmount: amount,
        currency: 'USD',
        clientReference: `M7-${tag}`,
        createdBy,
        deliveredAt: opts.status === 'delivered' ? new Date() : null,
        lines: {
          create: [{ productId: product.id, requestedQuantity: new Prisma.Decimal(3), lineNumber: 1, unitPrice: amount, lineTotal: amount }],
        },
      } as never,
      select: { id: true },
    });
    if (opts.picked && outbound) {
      await prisma.inventoryLedger.create({
        data: {
          companyId: FINANCE_TEST_COMPANY_ID,
          productId: product.id,
          fromLocationId: location.id,
          movementType: 'outbound_pick',
          quantity: new Prisma.Decimal(opts.picked),
          referenceType: 'outbound_order',
          referenceId: outbound.id,
          operatorId: createdBy,
          idempotencyKey: `m7-test:${outbound.id}:pick:${tag}`,
        },
      });
    }
    let providerId: string | null = null;
    if (opts.live && outbound) {
      const provider = await prisma.shippingProvider.create({ data: { code: `M7_TEST_${tag}`, name: 'M7 test carrier' } });
      providerId = provider.id;
      await prisma.carrierShipment.create({
        data: {
          outboundOrderId: outbound.id,
          providerId: provider.id,
          providerCode: 'FATIH_CARGO',
          externalAwb: `M7-${tag}`,
          trackingNumber: `M7-${tag}`,
          status: 'created',
        },
      });
    }
    const cod = opts.cod
      ? await prisma.codRecord.create({
          data: {
            companyId: FINANCE_TEST_COMPANY_ID,
            omsOrderId: order.id,
            originalAmount: amount,
            currency: 'USD',
            status: opts.cod as never,
            accountAmount: amount,
            createdBy,
            ...(opts.cod === 'available' ? { availableAt: new Date() } : {}),
          } as never,
          select: { id: true },
        })
      : null;
    return {
      orderId: order.id,
      outboundId: outbound?.id ?? null,
      productId: product.id,
      locationId: location.id,
      codId: cod?.id ?? null,
      cleanup: async () => {
        await prisma.codRecord.deleteMany({ where: { omsOrderId: order.id } });
        await prisma.omsOrder.deleteMany({ where: { id: order.id } });
        if (outbound) {
          await prisma.carrierShipment.deleteMany({ where: { outboundOrderId: outbound.id } });
          await prisma.stockReservation.deleteMany({ where: { outboundOrderId: outbound.id } });
          await prisma.outboundOrder.deleteMany({ where: { id: outbound.id } });
        }
        if (providerId) await prisma.shippingProvider.deleteMany({ where: { id: providerId } });
        await prisma.currentStock.deleteMany({ where: { productId: product.id } });
        // inventory_ledger is append-only: a product with ledger rows stays (as in the sprint2 suite).
        const rows = await prisma.inventoryLedger.count({ where: { productId: product.id } });
        if (rows === 0) await prisma.product.deleteMany({ where: { id: product.id } });
      },
    };
  }

  const recordOf = (orderId: string) =>
    prisma.omsOrderCancellation.findFirstOrThrow({ where: { omsOrderId: orderId }, orderBy: { createdAt: 'desc' } });
  const movements = (f: F, type: string) =>
    prisma.inventoryLedger.findMany({ where: { referenceType: 'outbound_order', referenceId: f.outboundId!, movementType: type as MovementType } });
  const onHand = async (f: F) => {
    const agg = await prisma.currentStock.aggregate({
      where: { productId: f.productId, locationId: f.locationId },
      _sum: { quantityOnHand: true },
    });
    return Number(agg._sum.quantityOnHand?.toString() ?? '0');
  };

  async function within(f: F, fn: () => Promise<void>) {
    try {
      await fn();
    } finally {
      await f.cleanup();
    }
  }

  return [
    {
      name: 'FIN-0181 FIN-0196 a staff cancel needs a reason; the reason, the actor and the before-state are recorded',
      run: async () => {
        const f = await createOrder({ status: 'confirmed_waiting_for_admin_approval' });
        await within(f, async () => {
          await refused(orders.cancel(f.orderId, await staff(), { reason: 'ab' }), 400, /reason is required/i);
          assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } })).status, 'confirmed_waiting_for_admin_approval');
          assert.equal(await prisma.omsOrderCancellation.count({ where: { omsOrderId: f.orderId } }), 0);

          await orders.cancel(f.orderId, await staff(), { reason: '  customer changed address  ' });
          const o = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
          assert.equal(o.status, 'cancelled');
          assert.equal(o.cancellationReason, 'customer changed address');
          const r = await recordOf(f.orderId);
          assert.equal(r.actorKind, 'staff');
          assert.equal(r.source, 'cancel');
          assert.equal(r.reason, 'customer changed address');
          assert.equal(r.omsStatusBefore, 'confirmed_waiting_for_admin_approval');
          assert.equal(r.stockState, 'none');
          const ev = await prisma.omsOrderEvent.findFirstOrThrow({ where: { omsOrderId: f.orderId, eventType: 'oms.cancelled' } });
          assert.equal((ev.payload as { reason: string }).reason, 'customer changed address');
        });
      },
    },
    {
      name: 'FIN-0187 a client cancels before approval without a reason; after approval the client is refused',
      run: async () => {
        const a = await createOrder({ status: 'waiting_for_confirmation' });
        const b = await createOrder({ status: 'processing', outbound: 'confirmed' });
        await within(a, () =>
          within(b, async () => {
            await orders.cancel(a.orderId, await client(), {});
            const r = await recordOf(a.orderId);
            assert.equal(r.actorKind, 'client');
            assert.equal(r.reason, null);
            assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: a.orderId } })).status, 'cancelled');
            await refused(orders.cancel(b.orderId, await client(), { reason: 'please cancel' }), 409, /Only warehouse admin/);
            assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: b.orderId } })).status, 'processing');
          }),
        );
      },
    },
    {
      name: 'FIN-0193 FIN-0197 a cancel without a live shipment puts the picked stock back at once, once, without calling the carrier',
      run: async () => {
        const f = await createOrder({ status: 'processing', outbound: 'picking', picked: 3 });
        await within(f, async () => {
          const before = await onHand(f);
          carrierCalls.length = 0;
          await orders.cancel(f.orderId, await staff(), { reason: 'stock damaged' });
          const r = await recordOf(f.orderId);
          assert.equal(r.stockState, 'restored');
          assert.ok(r.stockRestoredAt);
          const back = await movements(f, 'return_receive');
          assert.equal(back.length, 1);
          assert.equal(back[0].quantity.toString(), '3');
          assert.equal(back[0].toLocationId, f.locationId);
          assert.equal(await onHand(f), before + 3);
          assert.equal((await prisma.outboundOrder.findUniqueOrThrow({ where: { id: f.outboundId! } })).status, 'cancelled');
          assert.equal(carrierCalls.length, 0, 'an internal cancel never waits for or calls the carrier (D-092)');
          assert.equal(await ledger.dispatchAttempt(prisma as never, f.outboundId!), 1, 'FIN-0194: the next dispatch gets its own key');
        });
      },
    },
    {
      name: 'FIN-0193 FIN-0188 with a live shipment the stock waits; it is listed; only managers put it back, once',
      run: async () => {
        const f = await createOrder({ status: 'shipped', outbound: 'shipped', picked: 2, live: true });
        await within(f, async () => {
          await orders.cancel(f.orderId, await staff(), { reason: 'customer refused on the phone' });
          const r = await recordOf(f.orderId);
          assert.equal(r.stockState, 'awaiting_return');
          assert.equal(r.liveShipment, true);
          assert.equal((await movements(f, 'return_receive')).length, 0);

          const listed = await orders.listCancelledLiveShipments(await staff());
          assert.ok(listed.some((x) => x.orderId === f.orderId), 'the cancelled order with a live shipment is listed');

          await refused(orders.restoreCancelledStock(f.orderId, await staff('wh_operator')), 403);
          await orders.restoreCancelledStock(f.orderId, await staff('wh_manager'));
          assert.equal((await movements(f, 'return_receive')).length, 1);
          assert.equal((await recordOf(f.orderId)).stockState, 'restored');
          await refused(orders.restoreCancelledStock(f.orderId, await staff()), 409, /No stock is waiting/);
          assert.equal((await movements(f, 'return_receive')).length, 1, 'never restored twice');

          await refused(orders.markCancelShipmentHandled(f.orderId, await staff('finance'), 'called the carrier'), 403);
          await orders.markCancelShipmentHandled(f.orderId, await staff(), 'called the carrier');
          const after = await orders.listCancelledLiveShipments(await staff());
          assert.ok(!after.some((x) => x.orderId === f.orderId), 'a handled shipment leaves the list');
        });
      },
    },
    {
      name: 'FIN-0186 the carrier cost of a cancelled order is listed for staff to review and never charged by itself',
      run: async () => {
        const f = await createOrder({ status: 'shipped', outbound: 'shipped', picked: 2, live: true, cod: 'pending' });
        await within(f, async () => {
          await prisma.carrierShipment.updateMany({
            where: { outboundOrderId: f.outboundId! },
            data: { shippingCost: new Prisma.Decimal('3.50'), currency: 'USD' },
          });
          const txBefore = await prisma.financialTransaction.count({ where: { companyId: FINANCE_TEST_COMPANY_ID } });
          await orders.cancel(f.orderId, await staff(), { reason: 'customer refused on the phone' });
          const mine = (await orders.listCancelledLiveShipments(await staff())).find((x) => x.orderId === f.orderId)!;
          assert.equal((mine as { carrierCostUsd?: string | null }).carrierCostUsd, '3.50');
          const theirs = (await orders.listCancelledLiveShipments(await client())).find((x) => x.orderId === f.orderId)!;
          assert.ok(!('carrierCostUsd' in theirs), 'a client never receives the carrier cost');
          assert.equal(await prisma.financialTransaction.count({ where: { companyId: FINANCE_TEST_COMPANY_ID } }), txBefore);
          const eligibility = new EligibilityService(prisma as never, {} as never);
          assert.ok(!(await eligibility.listEligibleItems(FINANCE_TEST_COMPANY_ID)).some((i) => i.sourceId === f.orderId));
          assert.equal(await prisma.settlementLine.count({ where: { sourceId: f.orderId } }), 0);
        });
      },
    },
    {
      name: 'FIN-0204 a cancel invalidates the COD with "Order cancelled"; the revert puts it back; a paid out COD refuses the cancel',
      run: async () => {
        const f = await createOrder({ status: 'confirmed_waiting_for_admin_approval', cod: 'pending' });
        const locked = await createOrder({ status: 'confirmed_waiting_for_admin_approval', cod: 'paid_out' });
        await within(f, () =>
          within(locked, async () => {
            await orders.cancel(f.orderId, await staff(), { reason: 'duplicate order' });
            let cod = await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codId! } });
            assert.equal(cod.status, 'invalidated');
            assert.equal(cod.invalidationReason, 'Order cancelled');
            const r = await recordOf(f.orderId);
            assert.equal(r.codInvalidated, true);
            assert.equal(r.codStatusBefore, 'pending');

            await orders.revertCancel(f.orderId, await staff(), { reason: 'not a duplicate after all' });
            cod = await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codId! } });
            assert.equal(cod.status, 'pending');
            assert.equal(cod.invalidationReason, null);
            assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } })).status, 'confirmed_waiting_for_admin_approval');
            assert.ok((await recordOf(f.orderId)).revertedAt);

            await refused(orders.cancel(locked.orderId, await staff(), { reason: 'too late' }), 409, /cannot be cancelled/);
            assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: locked.orderId } })).status, 'confirmed_waiting_for_admin_approval');
          }),
        );
      },
    },
    {
      name: 'FIN-0216 staff cancel a Delivered order (stock waits, COD invalidated); a client may not',
      run: async () => {
        const f = await createOrder({ status: 'delivered', outbound: 'delivered', picked: 1, cod: 'available' });
        await within(f, async () => {
          await refused(orders.cancel(f.orderId, await client(), {}), 409);
          await orders.cancel(f.orderId, await staff(), { reason: 'customer paid twice, goods to be collected' });
          const r = await recordOf(f.orderId);
          assert.equal(r.deliveredBefore, true);
          assert.equal(r.stockState, 'awaiting_return', 'the goods are with the customer');
          assert.equal(r.codStatusBefore, 'available');
          assert.equal((await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codId! } })).status, 'invalidated');
          assert.equal((await movements(f, 'return_receive')).length, 0);

          // D-094: a cancelled Delivered order is not reverted.
          assert.equal((await orders.findById(f.orderId, await staff())).canRevertCancel, false);
          await refused(orders.revertCancel(f.orderId, await staff(), { reason: 'customer wants it after all' }), 409);
          assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } })).status, 'cancelled');
        });
      },
    },
    {
      name: 'FIN-0216 FIN-0204 an order on a Draft settlement cannot be cancelled until its line is removed',
      run: async () => {
        const f = await createOrder({ status: 'delivered', outbound: 'delivered', cod: 'available' });
        const admin = await seedAdminId(prisma);
        const settlement = await prisma.settlement.create({
          data: { companyId: FINANCE_TEST_COMPANY_ID, number: `M7-${randomUUID().slice(0, 8)}`, createdBy: admin },
        });
        const line = await prisma.settlementLine.create({
          data: {
            settlementId: settlement.id,
            companyId: FINANCE_TEST_COMPANY_ID,
            lineType: 'oms_order',
            sourceType: 'oms_order',
            sourceId: f.orderId,
            description: 'M7 test line',
            createdBy: admin,
          },
        });
        await within(f, async () => {
          try {
            await refused(orders.cancel(f.orderId, await staff(), { reason: 'wrong customer' }), 409, new RegExp(`settlement ${settlement.number} \\(draft\\)`));
            assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } })).status, 'delivered');
            assert.equal((await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codId! } })).status, 'available', 'nothing changed');
            await prisma.settlementLine.update({ where: { id: line.id }, data: { removedAt: new Date(), removedBy: admin } });
            await orders.cancel(f.orderId, await staff(), { reason: 'wrong customer' });
            assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } })).status, 'cancelled');
          } finally {
            await prisma.settlement.update({
              where: { id: settlement.id },
              data: { status: 'cancelled', cancelledAt: new Date(), cancelledBy: admin, cancelReason: 'M7 test cleanup' },
            });
          }
        });
      },
    },
    {
      name: 'FIN-0185 a revert lists every blocker and changes nothing; once clear it takes the stock again',
      run: async () => {
        const f = await createOrder({ status: 'processing', outbound: 'picking', picked: 3, cod: 'pending' });
        await within(f, async () => {
          await orders.cancel(f.orderId, await staff(), { reason: 'customer cancelled by phone' });
          // Meanwhile: the restored stock was used elsewhere and someone changed the COD.
          await prisma.currentStock.updateMany({ where: { productId: f.productId, locationId: f.locationId }, data: { quantityOnHand: 0 } });
          await prisma.codRecord.update({ where: { id: f.codId! }, data: { invalidationReason: 'Delivery reverted' } });

          const preview = await orders.revertCancelPreview(f.orderId, await staff());
          assert.equal(preview.canRevert, false);
          assert.deepEqual(preview.blockers.map((b) => b.code).sort(), ['COD_CHANGED', 'STOCK_NOT_AVAILABLE']);
          await refused(orders.revertCancel(f.orderId, await staff(), { reason: 'customer called back' }), 409, /cannot be reverted/);
          assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } })).status, 'cancelled');
          await refused(orders.revertCancel(f.orderId, await staff(), { reason: '' }), 400);

          await prisma.currentStock.updateMany({ where: { productId: f.productId, locationId: f.locationId }, data: { quantityOnHand: 3 } });
          await prisma.codRecord.update({ where: { id: f.codId! }, data: { invalidationReason: 'Order cancelled' } });
          const ok = await orders.revertCancelPreview(f.orderId, await staff());
          assert.equal(ok.canRevert, true);
          assert.equal(ok.stockRowsToTakeAgain, 1);
          await orders.revertCancel(f.orderId, await staff(), { reason: 'customer called back' });
          assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } })).status, 'processing');
          const again = (await movements(f, 'outbound_pick')).filter((m) => m.idempotencyKey?.startsWith('m7:cancel-revert:'));
          assert.equal(again.length, 1);
          assert.equal(await onHand(f), 0);
          assert.equal((await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codId! } })).status, 'pending');
          assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } })).cancellationReason, null);
        });
      },
    },
    {
      name: "FIN-0192 a client undoes its own cancel only; a warehouse cancel stays for the warehouse",
      run: async () => {
        const own = await createOrder({ status: 'waiting_for_confirmation' });
        const theirs = await createOrder({ status: 'waiting_for_confirmation' });
        await within(own, () =>
          within(theirs, async () => {
            await orders.cancel(own.orderId, await client(), { reason: 'wrong size' });
            await orders.revertCancel(own.orderId, await client(), {});
            assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: own.orderId } })).status, 'waiting_for_confirmation');

            await orders.cancel(theirs.orderId, await staff(), { reason: 'out of stock' });
            await refused(orders.revertCancel(theirs.orderId, await client(), {}), 409, /cancelled by the warehouse team/);
            assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: theirs.orderId } })).status, 'cancelled');
          }),
        );
      },
    },
    {
      name: 'FIN-0182 cancelling the outbound cancels its OMS order with a system reason naming the outbound and the user',
      run: async () => {
        const f = await createOrder({ status: 'processing', outbound: 'picking', picked: 2 });
        await within(f, async () => {
          const admin = await seedAdminId(prisma);
          const ob = await prisma.outboundOrder.findUniqueOrThrow({ where: { id: f.outboundId! }, select: { orderNumber: true } });
          await prisma.$transaction(async (tx) => {
            await tx.outboundOrder.update({ where: { id: f.outboundId! }, data: { status: 'cancelled', cancelledAt: new Date(), cancelledBy: admin } });
            await sync.syncFromOutbound(tx, f.outboundId!, admin, { outboundStatusBefore: 'picking' });
          });
          const o = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
          assert.equal(o.status, 'cancelled');
          assert.match(o.cancellationReason ?? '', new RegExp(`Outbound order ${ob.orderNumber} was cancelled by`));
          const r = await recordOf(f.orderId);
          assert.equal(r.actorKind, 'system');
          assert.equal(r.source, 'outbound_cancel');
          assert.equal(r.outboundStatusBefore, 'picking');
          assert.equal(r.stockState, 'restored');
          assert.equal((await movements(f, 'return_receive')).length, 1);
        });
      },
    },
    {
      name: 'FIN-0184 (Milestone 7 side) a cancelled order keeps no live COD: the cancel invalidates it',
      run: async () => {
        const f = await createOrder({ status: 'shipped', outbound: 'shipped', cod: 'pending' });
        await within(f, async () => {
          await orders.cancel(f.orderId, await staff(), { reason: 'customer refused' });
          const cod = await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codId! } });
          assert.equal(cod.status, 'invalidated', 'an invalidated COD is never pending or available again by itself');
          assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } })).status, 'cancelled');
        });
      },
    },
    {
      name: 'FIN-0184 an order with an open cancellation record is never listed as eligible, even if its status is written back',
      run: async () => {
        const f = await createOrder({ status: 'shipped', outbound: 'shipped', cod: 'pending' });
        await within(f, async () => {
          await orders.cancel(f.orderId, await staff(), { reason: 'customer refused' });
          // Something else writes a delivered status and an Available COD over the cancel.
          await prisma.omsOrder.update({ where: { id: f.orderId }, data: { status: 'delivered', deliveredAt: new Date() } });
          await prisma.outboundOrder.update({ where: { id: f.outboundId! }, data: { status: 'delivered' } });
          await prisma.codRecord.update({ where: { id: f.codId! }, data: { status: 'available', availableAt: new Date() } });
          const eligibility = new EligibilityService(prisma as never, {} as never);
          const listed = await eligibility.listEligibleItems(FINANCE_TEST_COMPANY_ID);
          assert.ok(!listed.some((i) => i.sourceId === f.orderId), 'the open cancellation record excludes the order');
          await prisma.omsOrderCancellation.updateMany({ where: { omsOrderId: f.orderId }, data: { revertedAt: new Date() } });
          const after = await eligibility.listEligibleItems(FINANCE_TEST_COMPANY_ID);
          assert.ok(after.some((i) => i.sourceId === f.orderId), 'once reverted the rule no longer excludes it');
        });
      },
    },
  ];
}
