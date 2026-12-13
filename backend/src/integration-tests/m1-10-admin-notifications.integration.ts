/**
 * M1-10 — Admin Notifications (4 events), verified against a real PostgreSQL database.
 *
 * Covers:
 * 1. Recipient scoping: ONLY active super_admin, wh_manager, wh_operator receive alerts
 *    (finance, inactive staff, and client users receive 0).
 * 2. Event 3 — New inbound order (`admin_inbound_pending_approval`): client portal submission
 *    notifies once (idempotent on retry), and cancelling the pending inbound order dismisses it.
 * 3. Event 4 — Orders needing approval (`admin_oms_pending_approval`):
 *    - Single confirm (`OmsOrdersService.confirm`) notifies once; re-confirm is idempotent.
 *    - Bulk confirm fast path (`OmsBulkService.confirmBulk`) notifies once per order; re-run creates 0 duplicates.
 *    - Approve, Reject, and Cancel each dismiss ONLY that order's unread pending-approval alerts.
 *    - RevertCancel back to `confirmed_waiting_for_admin_approval` re-notifies admins.
 * 4. Event 1 — Delivered (`admin_oms_order_delivered`):
 *    - Manual `markDelivered` notifies once; subsequent carrier delivered replay creates 0 duplicates.
 *    - Bulk `markDeliveredBulk` notifies once per order.
 *    - Carrier `handleCarrierDeliveredEvent` notifies once; replay creates 0 duplicates.
 *    - `revertDelivery` and `applyCarrierDeliveryCorrection` dismiss unread delivered alerts.
 * 5. Event 2 — Returned (`admin_oms_order_returned`):
 *    - `return_pending_receipt` (carrier return event & manual OmsReturnsService.create) fires 0 alerts!
 *    - Warehouse receipt confirmation (`confirmWarehouseReturnReceiptForOrder`) fires 1 alert; replay fires 0.
 *    - Express scan return (`scanExpressReturn`) fires 1 alert; re-scan fires 0.
 *    - `undoConfirmedReturn` dismisses unread returned alerts.
 * 6. Cross-event isolation: full lifecycle Confirm -> Approve -> Deliver -> Return keeps each event distinct.
 *
 * Run: npm run test:integration:m1-10 (needs a migrated + seeded DB).
 */
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as os from 'node:os';
import * as path from 'node:path';
import { NestFactory } from '@nestjs/core';

// Prevent BackupStorageService.onModuleInit from creating /var/lib/emdad-wms on non-root CI runners.
process.env.BACKUP_ENABLED = process.env.BACKUP_ENABLED ?? 'false';
process.env.BACKUP_STORAGE_PATH =
  process.env.BACKUP_STORAGE_PATH ?? path.join(os.tmpdir(), 'emdad-m10-backups');
import {
  OmsOrderStatus,
  OutboundOrderStatus,
  Prisma,
  PrismaClient,
  ProductStatus,
  ProductTrackingType,
  ProductUom,
  UserRole,
  UserStatus,
} from '@prisma/client';

import { AppModule } from '../app.module';
import { AuthPrincipal } from '../common/auth/current-user.types';
import { InboundService } from '../modules/inbound/inbound.service';
import {
  ADMIN_NOTIFICATION_TYPES,
  NotificationsService,
} from '../modules/notifications/notifications.service';
import { OmsBulkService } from '../modules/oms/oms-bulk.service';
import { OmsOrdersService } from '../modules/oms/oms-orders.service';
import { OmsReturnsService } from '../modules/oms-returns/oms-returns.service';
import { ShippingAutoReturnService } from '../modules/shipping/shipping-auto-return.service';

const prisma = new PrismaClient();
const RUN_TAG = `m1-10-${randomUUID().slice(0, 8)}`;

const createdOrderIds: string[] = [];
const createdOutboundIds: string[] = [];
const createdInboundIds: string[] = [];
const createdReturnIds: string[] = [];
const createdUserIds: string[] = [];
const createdProductIds: string[] = [];
const createdLocationIds: string[] = [];
const createdWarehouseIds: string[] = [];
const createdBillingPlanIds: string[] = [];
const createdCompanyIds: string[] = [];

async function cleanup() {
  const refIds = [...createdOrderIds, ...createdInboundIds, ...createdReturnIds];
  if (refIds.length > 0) {
    await prisma.notification
      .deleteMany({ where: { referenceId: { in: refIds } } })
      .catch(() => undefined);
  }
  for (const orderId of createdOrderIds) {
    await prisma.omsOrderCancellation.deleteMany({ where: { omsOrderId: orderId } }).catch(() => undefined);
    await prisma.codRecord.deleteMany({ where: { omsOrderId: orderId } }).catch(() => undefined);
    await prisma.omsOrderEvent.deleteMany({ where: { omsOrderId: orderId } }).catch(() => undefined);
    const rets = await prisma.omsReturn.findMany({
      where: { omsOrderId: orderId },
      select: { id: true },
    });
    for (const r of rets) {
      await prisma
        .$executeRaw`DELETE FROM expected_return_holds WHERE oms_return_id = ${r.id}::uuid`
        .catch(() => undefined);
      await prisma.inventoryLedger
        .deleteMany({ where: { referenceId: r.id } })
        .catch(() => undefined);
      await prisma.omsReturnLine.deleteMany({ where: { omsReturnId: r.id } }).catch(() => undefined);
      await prisma.omsReturn.delete({ where: { id: r.id } }).catch(() => undefined);
    }
    await prisma.omsOrderLine.deleteMany({ where: { omsOrderId: orderId } }).catch(() => undefined);
    await prisma.omsOrder.delete({ where: { id: orderId } }).catch(() => undefined);
  }
  for (const outId of createdOutboundIds) {
    await prisma.stockReservation.deleteMany({ where: { outboundOrderId: outId } }).catch(() => undefined);
    await prisma.outboundOrderLine.deleteMany({ where: { outboundOrderId: outId } }).catch(() => undefined);
    await prisma.outboundOrder.delete({ where: { id: outId } }).catch(() => undefined);
  }
  for (const inbId of createdInboundIds) {
    await prisma.inboundOrderLine.deleteMany({ where: { inboundOrderId: inbId } }).catch(() => undefined);
    await prisma.inboundOrder.delete({ where: { id: inbId } }).catch(() => undefined);
  }
  for (const prodId of createdProductIds) {
    await prisma.inventoryLedger.deleteMany({ where: { productId: prodId } }).catch(() => undefined);
    await prisma.currentStock.deleteMany({ where: { productId: prodId } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: prodId } }).catch(() => undefined);
  }
  for (const locId of createdLocationIds) {
    await prisma.location.delete({ where: { id: locId } }).catch(() => undefined);
  }
  for (const whId of createdWarehouseIds) {
    await prisma.location.deleteMany({ where: { warehouseId: whId } }).catch(() => undefined);
    await prisma.warehouse.delete({ where: { id: whId } }).catch(() => undefined);
  }
  if (createdUserIds.length > 0) {
    await prisma.notification
      .deleteMany({ where: { userId: { in: createdUserIds } } })
      .catch(() => undefined);
    await prisma.user
      .deleteMany({ where: { id: { in: createdUserIds } } })
      .catch(() => undefined);
  }
  for (const planId of createdBillingPlanIds) {
    await prisma.billingCycle.deleteMany({ where: { billingPlanId: planId } }).catch(() => undefined);
    await prisma.billingPlan.delete({ where: { id: planId } }).catch(() => undefined);
  }
  for (const compId of createdCompanyIds) {
    await prisma
      .$executeRaw`DELETE FROM audit_logs WHERE company_id = ${compId}::uuid`
      .catch(() => undefined);
    await prisma.company.delete({ where: { id: compId } }).catch(() => undefined);
  }
}

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error'],
  });

  try {
    const notifications = app.get(NotificationsService);
    const inboundService = app.get(InboundService);
    const omsOrders = app.get(OmsOrdersService);
    const omsBulk = app.get(OmsBulkService);
    const omsReturns = app.get(OmsReturnsService);
    const autoReturn = app.get(ShippingAutoReturnService);

    // 1. Create an isolated company with an active billing plan + resolve seeded warehouse & super_admin
    const company = await prisma.company.create({
      data: {
        name: `M1-10 Co ${RUN_TAG}`,
        contactEmail: `m10-${RUN_TAG}@test.local`,
        status: 'active',
      },
      select: { id: true, name: true },
    });
    createdCompanyIds.push(company.id);

    const billingPlan = await prisma.billingPlan.create({
      data: {
        companyId: company.id,
        active: true,
        cycleLengthDays: 30,
      },
      select: { id: true },
    });
    createdBillingPlanIds.push(billingPlan.id);

    const whCode = `WH-M10-${RUN_TAG.slice(-4).toUpperCase()}`;
    const warehouse = await prisma.warehouse.create({
      data: {
        name: `M1-10 Warehouse ${RUN_TAG}`,
        code: whCode,
        status: 'active',
      },
      select: { id: true, code: true },
    });
    createdWarehouseIds.push(warehouse.id);
    const superAdminRow = await prisma.user.findFirstOrThrow({
      where: { role: UserRole.super_admin, status: UserStatus.active },
      select: { id: true, email: true },
    });
    const adminPrincipal: AuthPrincipal = {
      id: superAdminRow.id,
      email: superAdminRow.email,
      role: UserRole.super_admin,
      companyId: null,
      tenantScope: 'all',
      authorizedCompanyIds: [],
    };

    // Create dedicated test users to prove exact role & status filtering:
    // - finance (active) -> MUST NOT receive
    // - wh_manager (inactive) -> MUST NOT receive
    // - client_admin (active) -> MUST NOT receive
    const financeUser = await prisma.user.create({
      data: {
        email: `finance-${RUN_TAG}@test.local`,
        passwordHash: 'not-used',
        fullName: 'Test Finance',
        role: UserRole.finance,
        status: UserStatus.active,
      },
      select: { id: true },
    });
    const inactiveManager = await prisma.user.create({
      data: {
        email: `inactive-mgr-${RUN_TAG}@test.local`,
        passwordHash: 'not-used',
        fullName: 'Test Inactive Mgr',
        role: UserRole.wh_manager,
        status: UserStatus.inactive,
      },
      select: { id: true },
    });
    const clientAdmin = await prisma.user.create({
      data: {
        email: `client-${RUN_TAG}@test.local`,
        passwordHash: 'not-used',
        fullName: 'Test Client',
        role: UserRole.client_admin,
        status: UserStatus.active,
        companyId: company.id,
      },
      select: { id: true, email: true },
    });
    createdUserIds.push(financeUser.id, inactiveManager.id, clientAdmin.id);

    const eligibleAdmins = await prisma.user.findMany({
      where: {
        status: UserStatus.active,
        role: { in: [UserRole.super_admin, UserRole.wh_manager, UserRole.wh_operator] },
      },
      select: { id: true },
    });
    const eligibleIds = new Set(eligibleAdmins.map((u) => u.id));
    assert.ok(eligibleIds.size >= 1, 'Expected at least 1 active eligible admin user in seeded DB');

    const excludedIds = [financeUser.id, inactiveManager.id, clientAdmin.id];

    // Create isolated test product + internal storage ("Returns") & input dock locations + ample stock
    const locName = 'Returns';
    const location = await prisma.location.create({
      data: {
        warehouseId: warehouse.id,
        name: locName,
        fullPath: `${warehouse.code}/${locName}`,
        barcode: `BC-RET-${RUN_TAG.slice(-6).toUpperCase()}`,
        type: 'internal',
        status: 'active',
      },
      select: { id: true },
    });
    const dockLocation = await prisma.location.create({
      data: {
        warehouseId: warehouse.id,
        name: 'Receiving Dock',
        fullPath: `${warehouse.code}/Receiving Dock`,
        barcode: `BC-DOCK-${RUN_TAG.slice(-6).toUpperCase()}`,
        type: 'input',
        status: 'active',
      },
      select: { id: true },
    });
    createdLocationIds.push(dockLocation.id, location.id);

    const product = await prisma.product.create({
      data: {
        companyId: company.id,
        sku: `SKU-${RUN_TAG.toUpperCase()}`,
        name: `Test Product ${RUN_TAG}`,
        uom: ProductUom.piece,
        trackingType: ProductTrackingType.none,
        status: ProductStatus.active,
        // Measured, so its orders can be approved (FIN-0011, owner 2026-12-13: unmeasured orders wait at approval).
        weightKg: 1,
        lengthCm: 10,
        widthCm: 10,
        heightCm: 10,
      },
      select: { id: true, sku: true },
    });
    createdProductIds.push(product.id);

    await prisma.$executeRaw`
      INSERT INTO current_stock (id, company_id, warehouse_id, location_id, product_id, quantity_on_hand, quantity_reserved, status)
      VALUES (${randomUUID()}::uuid, ${company.id}::uuid, ${warehouse.id}::uuid, ${location.id}::uuid, ${product.id}::uuid, 500, 0, 'available')
    `;

    async function getNotifications(referenceId: string, type: string) {
      return prisma.notification.findMany({
        where: { referenceId, type },
        select: { id: true, userId: true, isRead: true, referenceType: true, title: true, body: true },
      });
    }

    function assertExactEligibleRecipients(
      rows: Array<{ userId: string | null }>,
      context: string,
    ) {
      assert.equal(
        rows.length,
        eligibleIds.size,
        `${context}: expected ${eligibleIds.size} rows (1 per active super_admin/wh_manager/wh_operator), got ${rows.length}`,
      );
      const gotIds = new Set(rows.map((r) => r.userId));
      for (const id of eligibleIds) {
        assert.ok(gotIds.has(id), `${context}: missing eligible admin ${id}`);
      }
      for (const badId of excludedIds) {
        assert.ok(!gotIds.has(badId), `${context}: excluded user ${badId} must NOT receive notification`);
      }
    }

    async function seedOmsOrder(opts: {
      status: OmsOrderStatus;
      withOutbound?: OutboundOrderStatus;
      trackingNumber?: string;
      paymentMethod?: 'COD' | 'PREPAID';
    }) {
      let outboundOrderId: string | null = null;
      if (opts.withOutbound) {
        const ob = await prisma.outboundOrder.create({
          data: {
            companyId: company.id,
            status: opts.withOutbound,
            destinationAddress: 'Damascus, Mazzeh',
            requiredShipDate: new Date(),
            executionPlan: { warehouseId: warehouse.id },
            createdBy: superAdminRow.id,
            lines: {
              create: [
                {
                  productId: product.id,
                  requestedQuantity: new Prisma.Decimal(1),
                  pickedQuantity: new Prisma.Decimal(1),
                  lineNumber: 1,
                },
              ],
            },
          },
          select: { id: true },
        });
        outboundOrderId = ob.id;
        createdOutboundIds.push(ob.id);
      }

      const order = await prisma.omsOrder.create({
        data: {
          companyId: company.id,
          outboundOrderId,
          status: opts.status,
          destinationAddress: 'Damascus, Mazzeh',
          city: 'Damascus',
          district: 'Mazzeh',
          addressLine1: 'Main St 1',
          recipientName: 'Test Recipient',
          recipientPhone: '+963991234567',
          requiredShipDate: new Date(),
          paymentMethod: opts.paymentMethod ?? 'COD',
          subtotal: new Prisma.Decimal(25),
          shippingFee: new Prisma.Decimal(5),
          codAmount: (opts.paymentMethod ?? 'COD') === 'COD' ? new Prisma.Decimal(20) : null,
          currency: 'USD',
          trackingNumber: opts.trackingNumber ?? null,
          createdBy: superAdminRow.id,
          lines: {
            create: [
              {
                productId: product.id,
                requestedQuantity: new Prisma.Decimal(1),
                unitPrice: new Prisma.Decimal(20),
                lineTotal: new Prisma.Decimal(20),
                lineNumber: 1,
              },
            ],
          },
        },
        select: { id: true, orderNumber: true, outboundOrderId: true },
      });
      createdOrderIds.push(order.id);
      return order;
    }

    // =========================================================================
    // TEST 1 — Event 3: New inbound order (client portal submission + cancel dismiss)
    // =========================================================================
    console.log('1) Testing Event 3: New inbound order + idempotency + cancel dismissal...');
    const clientPrincipal: AuthPrincipal = {
      id: clientAdmin.id,
      email: clientAdmin.email,
      role: UserRole.client_admin,
      companyId: company.id,
      tenantScope: 'restricted',
      authorizedCompanyIds: [company.id],
    };
    const inbound = await inboundService.create(
      clientPrincipal,
      {
        companyId: company.id,
        expectedArrivalDate: new Date().toISOString().slice(0, 10),
        lines: [{ productId: product.id, expectedQuantity: 5 }],
      },
      { pendingClientApproval: true },
    );
    createdInboundIds.push(inbound.id);

    const inbRows = await getNotifications(inbound.id, 'admin_inbound_pending_approval');
    assertExactEligibleRecipients(inbRows, 'New client inbound order');
    assert.ok(inbRows.every((r) => r.referenceType === 'inbound_order' && !r.isRead));

    // Re-calling notifyAdminsPendingApproval for the same inbound order must not duplicate
    await notifications.notifyAdminsPendingApproval({
      companyId: company.id,
      companyName: company.name,
      orderType: 'inbound',
      orderId: inbound.id,
      orderNumber: inbound.orderNumber,
    });
    const inbRowsAfterRetry = await getNotifications(inbound.id, 'admin_inbound_pending_approval');
    assert.equal(inbRowsAfterRetry.length, eligibleIds.size, 'Inbound pending approval must be idempotent');

    // Cancelling the pending inbound order must dismiss unread notifications
    await inboundService.cancel(inbound.id, adminPrincipal);
    const inbRowsAfterCancel = await getNotifications(inbound.id, 'admin_inbound_pending_approval');
    assert.ok(
      inbRowsAfterCancel.every((r) => r.isRead),
      'Cancelling a pending_approval inbound order must dismiss unread notifications',
    );

    // =========================================================================
    // TEST 2 — Event 4: OMS orders needing approval (single, bulk fast path, dismiss, revertCancel)
    // =========================================================================
    console.log('2) Testing Event 4: OMS orders needing approval (single, bulk, dismiss, revertCancel)...');
    const singleOrder = await seedOmsOrder({ status: OmsOrderStatus.waiting_for_confirmation });
    await omsOrders.confirm(singleOrder.id, adminPrincipal);
    const singleApprRows = await getNotifications(
      singleOrder.id,
      ADMIN_NOTIFICATION_TYPES.omsPendingApproval,
    );
    assertExactEligibleRecipients(singleApprRows, 'Single OMS confirm');
    assert.ok(singleApprRows.every((r) => r.referenceType === 'oms_order' && !r.isRead));

    // Idempotent re-confirm must produce 0 extra notifications
    await omsOrders.confirm(singleOrder.id, adminPrincipal);
    assert.equal(
      (await getNotifications(singleOrder.id, ADMIN_NOTIFICATION_TYPES.omsPendingApproval)).length,
      eligibleIds.size,
      'Re-confirm must not duplicate',
    );

    // Bulk confirm fast path (3 orders) -> 1 notification per order per eligible admin
    const bulkOrders = [
      await seedOmsOrder({ status: OmsOrderStatus.waiting_for_confirmation }),
      await seedOmsOrder({ status: OmsOrderStatus.waiting_for_confirmation }),
      await seedOmsOrder({ status: OmsOrderStatus.waiting_for_confirmation }),
    ];
    const bulkConfirmRes = await omsBulk.confirmBulk(
      adminPrincipal,
      bulkOrders.map((o) => o.id),
    );
    assert.equal(bulkConfirmRes.confirmed, 3, 'Bulk confirm should confirm all 3 orders');
    for (const bo of bulkOrders) {
      const rows = await getNotifications(bo.id, ADMIN_NOTIFICATION_TYPES.omsPendingApproval);
      assertExactEligibleRecipients(rows, `Bulk confirm ${bo.orderNumber}`);
    }

    // Approve order 0 -> dismisses ONLY order 0's pending-approval notifications
    await omsOrders.approve(bulkOrders[0].id, adminPrincipal, { shippingFee: 5 });
    const afterApprove0 = await getNotifications(
      bulkOrders[0].id,
      ADMIN_NOTIFICATION_TYPES.omsPendingApproval,
    );
    assert.ok(afterApprove0.every((r) => r.isRead), 'Approve must dismiss pending-approval notification');
    const order1StillUnread = await getNotifications(
      bulkOrders[1].id,
      ADMIN_NOTIFICATION_TYPES.omsPendingApproval,
    );
    assert.ok(
      order1StillUnread.every((r) => !r.isRead),
      'Approving order 0 must not dismiss order 1 notification',
    );

    // Reject order 1 -> dismisses order 1's pending-approval notifications
    await omsOrders.reject(bulkOrders[1].id, adminPrincipal, { reason: 'Test reject reason' });
    const afterReject1 = await getNotifications(
      bulkOrders[1].id,
      ADMIN_NOTIFICATION_TYPES.omsPendingApproval,
    );
    assert.ok(afterReject1.every((r) => r.isRead), 'Reject must dismiss pending-approval notification');

    // Cancel order 2 -> dismisses order 2's pending-approval notifications
    await omsOrders.cancel(bulkOrders[2].id, adminPrincipal, { reason: 'Test cancel reason' });
    const afterCancel2 = await getNotifications(
      bulkOrders[2].id,
      ADMIN_NOTIFICATION_TYPES.omsPendingApproval,
    );
    assert.ok(afterCancel2.every((r) => r.isRead), 'Cancel must dismiss pending-approval notification');

    // RevertCancel on order 2 back to confirmed_waiting_for_admin_approval -> re-notifies admins
    await omsOrders.revertCancel(bulkOrders[2].id, adminPrincipal, {
      reason: 'Customer asked to restore order',
    });
    const afterRevertCancel2 = await getNotifications(
      bulkOrders[2].id,
      ADMIN_NOTIFICATION_TYPES.omsPendingApproval,
    );
    assert.equal(
      afterRevertCancel2.filter((r) => !r.isRead).length,
      eligibleIds.size,
      'RevertCancel back to waiting-for-approval must create fresh unread alerts',
    );

    // =========================================================================
    // TEST 3 — Event 1: Delivered (manual, bulk, carrier + revert dismissal)
    // =========================================================================
    console.log('3) Testing Event 1: Delivered (manual, bulk, carrier, idempotency, revert dismissal)...');
    const delManual = await seedOmsOrder({
      status: OmsOrderStatus.shipped,
      withOutbound: OutboundOrderStatus.shipped,
    });
    await omsOrders.markDelivered(delManual.id, adminPrincipal);
    const delManualRows = await getNotifications(
      delManual.id,
      ADMIN_NOTIFICATION_TYPES.omsOrderDelivered,
    );
    assertExactEligibleRecipients(delManualRows, 'Manual markDelivered');

    // Carrier delivered replay on already-delivered order -> 0 duplicates
    await autoReturn.handleCarrierDeliveredEvent({
      omsOrderId: delManual.id,
      awb: 'AWB-DEL-MANUAL',
    });
    assert.equal(
      (await getNotifications(delManual.id, ADMIN_NOTIFICATION_TYPES.omsOrderDelivered)).length,
      eligibleIds.size,
      'Carrier replay after manual deliver must not duplicate',
    );

    // Revert delivery -> dismisses unread delivered notifications
    await omsOrders.revertDelivery(delManual.id, adminPrincipal, {
      reason: 'Wrong package marked delivered',
    });
    const afterRevertDel = await getNotifications(
      delManual.id,
      ADMIN_NOTIFICATION_TYPES.omsOrderDelivered,
    );
    assert.ok(
      afterRevertDel.every((r) => r.isRead),
      'revertDelivery must dismiss unread delivered notifications',
    );

    // Bulk markDelivered (2 orders) -> 1 per order per eligible admin
    const delBulk1 = await seedOmsOrder({
      status: OmsOrderStatus.out_for_delivery,
      withOutbound: OutboundOrderStatus.out_for_delivery,
    });
    const delBulk2 = await seedOmsOrder({
      status: OmsOrderStatus.out_for_delivery,
      withOutbound: OutboundOrderStatus.out_for_delivery,
    });
    const bulkDelRes = await omsBulk.deliveredBulk(adminPrincipal, [delBulk1.id, delBulk2.id]);
    assert.equal(bulkDelRes.completed, 2);
    assertExactEligibleRecipients(
      await getNotifications(delBulk1.id, ADMIN_NOTIFICATION_TYPES.omsOrderDelivered),
      'Bulk deliver 1',
    );
    assertExactEligibleRecipients(
      await getNotifications(delBulk2.id, ADMIN_NOTIFICATION_TYPES.omsOrderDelivered),
      'Bulk deliver 2',
    );

    // Carrier delivered event on fresh shipped order + carrier delivery correction dismissal
    const delCarrier = await seedOmsOrder({
      status: OmsOrderStatus.out_for_delivery,
      withOutbound: OutboundOrderStatus.out_for_delivery,
    });
    await autoReturn.handleCarrierDeliveredEvent({
      omsOrderId: delCarrier.id,
      awb: 'AWB-DEL-CARRIER',
    });
    assertExactEligibleRecipients(
      await getNotifications(delCarrier.id, ADMIN_NOTIFICATION_TYPES.omsOrderDelivered),
      'Carrier delivered',
    );
    // Polling replay -> 0 duplicates
    await autoReturn.handleCarrierDeliveredEvent({
      omsOrderId: delCarrier.id,
      awb: 'AWB-DEL-CARRIER',
    });
    assert.equal(
      (await getNotifications(delCarrier.id, ADMIN_NOTIFICATION_TYPES.omsOrderDelivered)).length,
      eligibleIds.size,
      'Carrier delivered replay must not duplicate',
    );
    // Carrier delivery correction -> dismisses unread delivered alert
    const corr = await autoReturn.applyCarrierDeliveryCorrection({
      omsOrderId: delCarrier.id,
      awb: 'AWB-DEL-CARRIER',
      target: 'out_for_delivery',
      carrierStatus: 'OFD_RETRY',
      eventTimestamp: new Date(),
    });
    assert.equal(corr.applied, true);
    const afterCarrierCorr = await getNotifications(
      delCarrier.id,
      ADMIN_NOTIFICATION_TYPES.omsOrderDelivered,
    );
    assert.ok(
      afterCarrierCorr.every((r) => r.isRead),
      'Carrier delivery correction must dismiss unread delivered notifications',
    );

    // =========================================================================
    // TEST 4 — Event 2: Returned (ONLY on `returned`, NEVER `return_pending_receipt`, undo dismisses)
    // =========================================================================
    console.log('4) Testing Event 2: Returned (no alert on pending receipt, warehouse confirm, express scan, undo dismissal)...');
    const retCarrierOrder = await seedOmsOrder({
      status: OmsOrderStatus.out_for_delivery,
      withOutbound: OutboundOrderStatus.out_for_delivery,
      trackingNumber: `AWB-RET-${RUN_TAG}`,
    });
    // Step 4a: carrier return event -> return_pending_receipt => MUST NOT notify!
    await autoReturn.processCarrierReturnEvent({
      omsOrderId: retCarrierOrder.id,
      awb: `AWB-RET-${RUN_TAG}`,
      stage: 'returning_to_sender',
    });
    assert.equal(
      (await getNotifications(retCarrierOrder.id, ADMIN_NOTIFICATION_TYPES.omsOrderReturned)).length,
      0,
      'return_pending_receipt from carrier must NOT trigger admin_oms_order_returned',
    );

    // Step 4b: warehouse confirms physical receipt -> order reaches `returned` => MUST notify once!
    await autoReturn.confirmWarehouseReturnReceiptForOrder(adminPrincipal, retCarrierOrder.id);
    assertExactEligibleRecipients(
      await getNotifications(retCarrierOrder.id, ADMIN_NOTIFICATION_TYPES.omsOrderReturned),
      'Warehouse return receipt confirm',
    );

    // Step 4c: carrier webhook replay after returned -> 0 duplicates
    await autoReturn.processCarrierReturnEvent({
      omsOrderId: retCarrierOrder.id,
      awb: `AWB-RET-${RUN_TAG}`,
      stage: 'returned_to_sender',
    });
    assert.equal(
      (await getNotifications(retCarrierOrder.id, ADMIN_NOTIFICATION_TYPES.omsOrderReturned)).length,
      eligibleIds.size,
      'Carrier replay after confirmed return must not duplicate',
    );

    // Step 4d: undoConfirmedReturn -> dismisses unread returned notifications!
    await autoReturn.undoConfirmedReturn(adminPrincipal, retCarrierOrder.id);
    const afterUndoReturn = await getNotifications(
      retCarrierOrder.id,
      ADMIN_NOTIFICATION_TYPES.omsOrderReturned,
    );
    assert.ok(
      afterUndoReturn.every((r) => r.isRead),
      'undoConfirmedReturn must dismiss unread returned notifications',
    );

    // Step 4e: Manual OmsReturnsService.create (return_pending_receipt) => 0 alerts!
    const retManualOrder = await seedOmsOrder({
      status: OmsOrderStatus.delivered,
      withOutbound: OutboundOrderStatus.delivered,
    });
    const createdManualRet = await omsReturns.create(adminPrincipal, {
      omsOrderId: retManualOrder.id,
      reason: 'Customer refused',
      lines: [{ productId: product.id, quantity: 1 }],
    });
    createdReturnIds.push(createdManualRet.id);
    assert.equal(
      (await getNotifications(retManualOrder.id, ADMIN_NOTIFICATION_TYPES.omsOrderReturned)).length,
      0,
      'OmsReturnsService.create (return_pending_receipt) must NOT trigger admin_oms_order_returned',
    );

    // Step 4f: Express scan return -> immediately `returned` => notifies once, idempotent on re-scan!
    const scanOrder = await seedOmsOrder({
      status: OmsOrderStatus.shipped,
      withOutbound: OutboundOrderStatus.shipped,
      trackingNumber: `SCAN-${RUN_TAG}`,
      paymentMethod: 'PREPAID',
    });
    await omsReturns.confirmReturnByScan(adminPrincipal, scanOrder.orderNumber);
    const scanOrderAfter = await prisma.omsOrder.findUniqueOrThrow({
      where: { id: scanOrder.id },
      select: { status: true },
    });
    assert.equal(scanOrderAfter.status, OmsOrderStatus.returned, 'Express scan must mark order returned');
    assertExactEligibleRecipients(
      await getNotifications(scanOrder.id, ADMIN_NOTIFICATION_TYPES.omsOrderReturned),
      'Express scan return',
    );
    // Re-scanning the same code must not create duplicate notifications
    await omsReturns.confirmReturnByScan(adminPrincipal, scanOrder.orderNumber);
    assert.equal(
      (await getNotifications(scanOrder.id, ADMIN_NOTIFICATION_TYPES.omsOrderReturned)).length,
      eligibleIds.size,
      'Express re-scan must not duplicate',
    );

    // =========================================================================
    // TEST 5 — Cross-event isolation across full order lifecycle
    // =========================================================================
    console.log('5) Testing cross-event isolation across full order lifecycle...');
    const lifecycleOrder = await seedOmsOrder({ status: OmsOrderStatus.waiting_for_confirmation });
    await omsOrders.confirm(lifecycleOrder.id, adminPrincipal);
    const approvedLifecycle = await omsOrders.approve(lifecycleOrder.id, adminPrincipal, {
      shippingFee: 5,
    });
    // Advance order & its linked outbound to shipped so we can deliver then express-return
    await prisma.omsOrder.update({
      where: { id: lifecycleOrder.id },
      data: { status: OmsOrderStatus.shipped },
    });
    if (approvedLifecycle.outboundOrderId) {
      createdOutboundIds.push(approvedLifecycle.outboundOrderId);
      await prisma.outboundOrder.update({
        where: { id: approvedLifecycle.outboundOrderId },
        data: { status: OutboundOrderStatus.shipped },
      });
      await prisma.outboundOrderLine.updateMany({
        where: { outboundOrderId: approvedLifecycle.outboundOrderId },
        data: { pickedQuantity: new Prisma.Decimal(1) },
      });
    }
    await omsOrders.markDelivered(lifecycleOrder.id, adminPrincipal);
    await autoReturn.processCarrierReturnEvent({
      omsOrderId: lifecycleOrder.id,
      awb: `AWB-LC-${RUN_TAG}`,
      stage: 'returned_to_sender',
    });
    await autoReturn.confirmWarehouseReturnReceiptForOrder(adminPrincipal, lifecycleOrder.id);

    const lcPending = await getNotifications(
      lifecycleOrder.id,
      ADMIN_NOTIFICATION_TYPES.omsPendingApproval,
    );
    const lcDelivered = await getNotifications(
      lifecycleOrder.id,
      ADMIN_NOTIFICATION_TYPES.omsOrderDelivered,
    );
    const lcReturned = await getNotifications(
      lifecycleOrder.id,
      ADMIN_NOTIFICATION_TYPES.omsOrderReturned,
    );
    assert.equal(lcPending.length, eligibleIds.size);
    assert.ok(lcPending.every((r) => r.isRead), 'Pending-approval alert should be dismissed after approve');
    assert.equal(lcDelivered.length, eligibleIds.size);
    assert.ok(lcDelivered.every((r) => !r.isRead), 'Delivered alert should remain intact');
    assert.equal(lcReturned.length, eligibleIds.size);
    assert.ok(lcReturned.every((r) => !r.isRead), 'Returned alert should remain intact');

    console.log('✅ M1-10 Admin Notifications integration suite passed all assertions.');
  } finally {
    await cleanup();
    await app.close();
    await prisma.$disconnect();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ M1-10 integration test failed:', err);
    process.exit(1);
  });
