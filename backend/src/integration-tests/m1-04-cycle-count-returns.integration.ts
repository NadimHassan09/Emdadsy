/**
 * M1-04 — Cycle Count & Outbound Order Returns, verified against a real PostgreSQL database.
 *
 * Covers:
 * 1. Concurrent return order creation gets distinct RTN-YYYY-XXXXX numbers.
 * 2. Concurrent returns against the last remaining unit on a shipped outbound lock the row (1 succeeds, 1 fails).
 * 3. Strict OMS isolation: OMS-linked outbounds are blocked on public create/quota and excluded from eligible-outbounds.
 * 4. Lot-tracked product returned after outbound shipping (reservations released) resolves lotId from inventory_ledger.
 * 5. Cycle Count reality sync (10 -> 9), automatic default 30-day schedule, per-product schedule (3d @ 16:00), and staff notifications.
 *
 * Run: npm run test:integration:m1-04 (needs a migrated + seeded DB).
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';

import {
  LedgerRefType,
  MovementType,
  OutboundOrderStatus,
  Prisma,
  PrismaClient,
  ProductTrackingType,
  ProductUom,
  ReturnItemCondition,
  ReturnItemDisposition,
  UserRole,
} from '@prisma/client';

import { AuditLogService } from '../common/audit/audit-log.service';
import { AuthPrincipal } from '../common/auth/current-user.types';
import { CompanyAccessService } from '../common/company-access/company-access.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { AdjustmentsService } from '../modules/adjustments/adjustments.service';
import { CycleCountExecutionService } from '../modules/cycle-count/cycle-count-execution.service';
import { CycleCountLineMutationService } from '../modules/cycle-count/cycle-count-line-mutation.service';
import { CycleCountSnapshotService } from '../modules/cycle-count/cycle-count-snapshot.service';
import { CycleCountVarianceDetectionService } from '../modules/cycle-count/cycle-count-variance-detection.service';
import { CycleCountVarianceService } from '../modules/cycle-count/cycle-count-variance.service';
import { CycleCountService } from '../modules/cycle-count/cycle-count.service';
import { ExpectedReturnHoldService } from '../modules/inventory/expected-return-hold.service';
import { InventoryConsistencyService } from '../modules/inventory/inventory-consistency.service';
import { InventoryService } from '../modules/inventory/inventory.service';
import { LedgerIdempotencyService } from '../modules/inventory/ledger-idempotency.service';
import { StockHelpers } from '../modules/inventory/stock.helpers';
import { NotificationsService } from '../modules/notifications/notifications.service';
import { ReturnInventoryService } from '../modules/returns/return-inventory.service';
import { ReturnQuantityValidation } from '../modules/returns/return-quantity.validation';
import { ReturnWorkflowService } from '../modules/returns/return-workflow.service';
import { ReturnsService } from '../modules/returns/returns.service';

const raw = new PrismaClient();
const prisma = raw as unknown as PrismaService;
const noopRealtime = new Proxy(
  {},
  { get: () => () => undefined },
) as never;

const companyAccess = new CompanyAccessService(prisma);
const audit = new AuditLogService(prisma, noopRealtime);
const consistency = new InventoryConsistencyService(prisma, companyAccess);
const stock = new StockHelpers(consistency);
const ledger = new LedgerIdempotencyService(prisma);
const notifications = new NotificationsService(prisma, noopRealtime);

const adjustments = new AdjustmentsService(
  prisma,
  stock,
  companyAccess,
  audit,
  noopRealtime,
);
const ccSnapshot = new CycleCountSnapshotService(prisma);
const ccLineMutation = new CycleCountLineMutationService(prisma);
const ccVarianceDetection = new CycleCountVarianceDetectionService();
const ccVariances = new CycleCountVarianceService(
  prisma,
  companyAccess,
  adjustments,
  audit,
  noopRealtime,
);
const cycleCountService = new CycleCountService(
  prisma,
  companyAccess,
  ccSnapshot,
  ccLineMutation,
  ccVarianceDetection,
  ccVariances,
  audit,
  noopRealtime,
  notifications,
);
const cycleCountExecService = new CycleCountExecutionService(
  prisma,
  companyAccess,
  ccLineMutation,
  cycleCountService,
);
const expectedReturnHold = new ExpectedReturnHoldService(prisma);
const inventoryService = new InventoryService(
  prisma,
  stock,
  companyAccess,
  audit,
  noopRealtime,
  expectedReturnHold,
);

const returnQty = new ReturnQuantityValidation(prisma);
const returnInventory = new ReturnInventoryService(prisma, stock, ledger);
const returnWorkflow = new ReturnWorkflowService(
  prisma,
  companyAccess,
  returnInventory,
  audit,
  noopRealtime,
);
const returnsService = new ReturnsService(
  prisma,
  companyAccess,
  returnQty,
  returnWorkflow,
  audit,
  noopRealtime,
);

const tag = Date.now().toString(36).toUpperCase();
const createdReturnIds: string[] = [];
const createdCycleCountIds: string[] = [];
let adminUserId = '';
let companyId = '';
let warehouseId = '';
let locationId = '';
let location2Id = '';
let stdProductId = '';
let lotProductId = '';
let lotId = '';
let operatorUserId = '';
let operatorWorkerId = '';
let standaloneOutboundId = '';
let standaloneOutboundLineId = '';
let lotOutboundId = '';
let lotOutboundLineId = '';
let omsOutboundId = '';
let omsOrderId = '';

const adminPrincipal = (): AuthPrincipal => ({
  id: adminUserId,
  role: UserRole.super_admin,
  companyId: null,
  tenantScope: 'all',
  authorizedCompanyIds: [],
});

async function setUp() {
  const admin = await raw.user.findFirst({
    where: { role: UserRole.super_admin, status: 'active' },
    select: { id: true },
  });
  if (!admin) throw new Error('No active super_admin found; run npm run db:seed first.');
  adminUserId = admin.id;

  const company = await raw.company.create({
    data: {
      name: `M1-04 Test Co ${tag}`,
      contactEmail: `m104-${tag.toLowerCase()}@example.test`,
    },
  });
  companyId = company.id;

  const wh = await raw.warehouse.create({
    data: { name: `M1-04 WH ${tag}`, code: `M104-${tag}`, city: 'Aleppo' },
  });
  warehouseId = wh.id;

  const loc = await raw.location.create({
    data: {
      warehouseId,
      name: 'BIN-01',
      fullPath: `M104-${tag}/BIN-01`,
      barcode: `M104-${tag}-BIN01`,
      type: 'internal',
    },
  });
  locationId = loc.id;

  const loc2 = await raw.location.create({
    data: {
      warehouseId,
      name: 'BIN-02',
      fullPath: `M104-${tag}/BIN-02`,
      barcode: `M104-${tag}-BIN02`,
      type: 'internal',
    },
  });
  location2Id = loc2.id;

  const opUser = await raw.user.create({
    data: {
      email: `m104-op-${tag.toLowerCase()}@example.test`,
      passwordHash: '$2b$10$m104testonlyhash00000000000000000000000000000000000000',
      fullName: `M1-04 Operator ${tag}`,
      role: UserRole.wh_operator,
      status: 'active',
      companyId: null,
    },
  });
  operatorUserId = opUser.id;
  const opWorker = await raw.worker.create({
    data: {
      companyId,
      warehouseId,
      userId: operatorUserId,
      displayName: `M1-04 Operator ${tag}`,
      status: 'active',
    },
  });
  operatorWorkerId = opWorker.id;

  const stdProd = await raw.product.create({
    data: {
      companyId,
      name: `M1-04 Std Product ${tag}`,
      sku: `M104-STD-${tag}`,
      uom: ProductUom.piece,
      trackingType: ProductTrackingType.none,
    },
  });
  stdProductId = stdProd.id;

  const lotProd = await raw.product.create({
    data: {
      companyId,
      name: `M1-04 Lot Product ${tag}`,
      sku: `M104-LOT-${tag}`,
      uom: ProductUom.piece,
      trackingType: ProductTrackingType.lot,
    },
  });
  lotProductId = lotProd.id;

  const lot = await raw.lot.create({
    data: { productId: lotProductId, lotNumber: `LOT-M104-${tag}` },
  });
  lotId = lot.id;

  // Put 10 units of stdProduct in storage (simulating a completed inbound order)
  await raw.$executeRaw`
    INSERT INTO current_stock
      (company_id, product_id, location_id, warehouse_id, quantity_on_hand, quantity_reserved)
    VALUES
      (${companyId}::uuid, ${stdProductId}::uuid, ${locationId}::uuid, ${warehouseId}::uuid, 10, 0)
  `;

  // Create standalone shipped outbound (qty 1 of stdProduct)
  const ob1 = await raw.outboundOrder.create({
    data: {
      companyId,
      status: OutboundOrderStatus.shipped,
      destinationAddress: 'Aleppo Test Street',
      requiredShipDate: new Date(),
      shippedAt: new Date(),
      createdBy: adminUserId,
      lines: {
        create: [
          {
            productId: stdProductId,
            requestedQuantity: new Prisma.Decimal(1),
            pickedQuantity: new Prisma.Decimal(1),
            lineNumber: 1,
          },
        ],
      },
    },
    include: { lines: true },
  });
  standaloneOutboundId = ob1.id;
  standaloneOutboundLineId = ob1.lines[0]!.id;

  // Create standalone shipped outbound for lot-tracked product (reservations released; only ledger pick exists)
  const obLot = await raw.outboundOrder.create({
    data: {
      companyId,
      status: OutboundOrderStatus.shipped,
      destinationAddress: 'Aleppo Lot Street',
      requiredShipDate: new Date(),
      shippedAt: new Date(),
      createdBy: adminUserId,
      lines: {
        create: [
          {
            productId: lotProductId,
            requestedQuantity: new Prisma.Decimal(2),
            pickedQuantity: new Prisma.Decimal(2),
            lineNumber: 1,
          },
        ],
      },
    },
    include: { lines: true },
  });
  lotOutboundId = obLot.id;
  lotOutboundLineId = obLot.lines[0]!.id;

  await raw.inventoryLedger.create({
    data: {
      companyId,
      productId: lotProductId,
      lotId,
      fromLocationId: locationId,
      movementType: MovementType.outbound_pick,
      quantity: new Prisma.Decimal(2),
      referenceType: LedgerRefType.outbound_order,
      referenceId: lotOutboundId,
      operatorId: adminUserId,
    },
  });

  // Create OMS-linked shipped outbound order
  const obOms = await raw.outboundOrder.create({
    data: {
      companyId,
      status: OutboundOrderStatus.shipped,
      destinationAddress: 'Damascus OMS Street',
      requiredShipDate: new Date(),
      shippedAt: new Date(),
      createdBy: adminUserId,
      lines: {
        create: [
          {
            productId: stdProductId,
            requestedQuantity: new Prisma.Decimal(1),
            pickedQuantity: new Prisma.Decimal(1),
            lineNumber: 1,
          },
        ],
      },
    },
  });
  omsOutboundId = obOms.id;

  const oms = await raw.omsOrder.create({
    data: {
      companyId,
      status: 'shipped',
      requiredShipDate: new Date(),
      recipientName: 'M1-04 OMS Test',
      recipientPhone: '+963999000111',
      city: 'Aleppo',
      addressLine1: 'Test OMS Addr',
      outboundOrderId: omsOutboundId,
      createdBy: adminUserId,
      subtotal: new Prisma.Decimal(10),
      codAmount: new Prisma.Decimal(10),
      paymentMethod: 'COD',
    },
  });
  omsOrderId = oms.id;
}

async function tearDown() {
  try {
    if (createdCycleCountIds.length > 0) {
      await raw.notification.deleteMany({
        where: { referenceType: 'cycle_count', referenceId: { in: createdCycleCountIds } },
      });
    }
    await raw.notification.deleteMany({
      where: { type: 'cycle_count_due', body: { contains: `M104-${tag}` } },
    });
    await raw.stockAdjustmentLine.deleteMany({ where: { adjustment: { companyId } } });
    await raw.cycleCountVariance.deleteMany({ where: { companyId } });
    await raw.stockAdjustment.deleteMany({ where: { companyId } });
    await raw.cycleCountLine.deleteMany({ where: { cycleCount: { companyId } } });
    await raw.cycleCount.deleteMany({ where: { companyId } });
    await raw.cycleCountProductHistory.deleteMany({ where: { companyId } });
    await raw.cycleCountProductSchedule.deleteMany({ where: { companyId } });
    await raw.cycleCountSchedule.deleteMany({ where: { companyId } });
    await raw.returnOrderLine.deleteMany({ where: { returnOrder: { companyId } } });
    await raw.returnOrder.deleteMany({ where: { companyId } });
    if (omsOrderId) {
      await raw.omsOrder.deleteMany({ where: { id: omsOrderId } });
    }
    await raw.outboundOrderLine.deleteMany({ where: { order: { companyId } } });
    await raw.outboundOrder.deleteMany({ where: { companyId } });
    await raw.currentStock.deleteMany({ where: { companyId } });
    // audit_logs and inventory_ledger are append-only (DELETE forbidden by DB triggers)
    // and reference companies/products/lots/locations; deactivate the disposable test records
    // so they cannot interfere with future runs.
    await raw.company.updateMany({ where: { id: companyId }, data: { status: 'suspended' } });
    await raw.warehouse.updateMany({ where: { id: warehouseId }, data: { status: 'inactive' } });
    if (operatorWorkerId) {
      await raw.worker.updateMany({ where: { id: operatorWorkerId }, data: { status: 'inactive' } });
    }
    if (operatorUserId) {
      await raw.user.updateMany({ where: { id: operatorUserId }, data: { status: 'inactive' } });
    }
  } finally {
    await raw.$disconnect();
  }
}

async function runTests() {
  const user = adminPrincipal();

  // 1. Concurrent manual return creates get distinct sequential RTN numbers
  {
    const [r1, r2] = await Promise.all([
      returnsService.create(user, {
        companyId,
        warehouseId,
        notes: 'concurrent-1',
        lines: [{ productId: stdProductId, expectedQuantity: 1 }],
      }),
      returnsService.create(user, {
        companyId,
        warehouseId,
        notes: 'concurrent-2',
        lines: [{ productId: stdProductId, expectedQuantity: 1 }],
      }),
    ]);
    createdReturnIds.push(r1.id, r2.id);
    assert.ok(r1.orderNumber.startsWith('RTN-'), `Expected RTN prefix, got ${r1.orderNumber}`);
    assert.ok(r2.orderNumber.startsWith('RTN-'), `Expected RTN prefix, got ${r2.orderNumber}`);
    assert.notEqual(r1.orderNumber, r2.orderNumber, 'Concurrent returns must receive unique numbers');
    console.log('✓ 1. Concurrent manual return creates produce unique sequential RTN numbers');
  }

  // 2. Concurrent returns for the last 1 remaining unit on a standalone outbound: 1 succeeds, 1 fails
  {
    const results = await Promise.allSettled([
      returnsService.create(user, {
        companyId,
        warehouseId,
        originalOutboundOrderId: standaloneOutboundId,
        lines: [{ productId: stdProductId, outboundOrderLineId: standaloneOutboundLineId, expectedQuantity: 1 }],
      }),
      returnsService.create(user, {
        companyId,
        warehouseId,
        originalOutboundOrderId: standaloneOutboundId,
        lines: [{ productId: stdProductId, outboundOrderLineId: standaloneOutboundLineId, expectedQuantity: 1 }],
      }),
    ]);
    const fulfilled = results.filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled');
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    for (const f of fulfilled) createdReturnIds.push(f.value.id);
    assert.equal(fulfilled.length, 1, `Expected exactly 1 fulfilled, got ${fulfilled.length}`);
    assert.equal(rejected.length, 1, `Expected exactly 1 rejected, got ${rejected.length}`);
    assert.match(String(rejected[0]!.reason?.message ?? ''), /exceeds shipped quantity/i);
    console.log('✓ 2. Concurrent outbound return quota race prevented (1 succeeded, 1 rejected)');
  }

  // 3. Strict OMS isolation
  {
    await assert.rejects(
      () =>
        returnsService.create(user, {
          companyId,
          warehouseId,
          originalOutboundOrderId: omsOutboundId,
          lines: [{ productId: stdProductId, expectedQuantity: 1 }],
        }),
      /OMS Returns/i,
    );
    await assert.rejects(
      () => returnsService.getOutboundReturnQuota(user, omsOutboundId),
      /OMS Returns/i,
    );

    const eligible = await returnsService.listEligibleOutbounds(user, { companyId, warehouseId });
    const eligibleIds = eligible.map((o) => o.id);
    assert.ok(eligibleIds.includes(standaloneOutboundId), 'Standalone outbound should be eligible');
    assert.ok(eligibleIds.includes(lotOutboundId), 'Lot standalone outbound should be eligible');
    assert.ok(!eligibleIds.includes(omsOutboundId), 'OMS-linked outbound must be excluded');

    // Internal OMS path with allowOmsLinkedOutbound still works
    const internalOmsRet = await returnsService.create(
      user,
      {
        companyId,
        warehouseId,
        originalOutboundOrderId: omsOutboundId,
        clientReference: 'oms:OR-TEST-1',
        lines: [{ productId: stdProductId, expectedQuantity: 1 }],
      },
      { allowOmsLinkedOutbound: true },
    );
    createdReturnIds.push(internalOmsRet.id);

    // Outbound-only list excludes the OMS-linked return
    const outboundList = await returnsService.list(user, {
      companyId,
      source: 'outbound',
      limit: 50,
      offset: 0,
    });
    assert.ok(
      !outboundList.items.some((r) => r.id === internalOmsRet.id),
      'source=outbound list must exclude OMS-linked returns',
    );
    console.log('✓ 3. Strict OMS isolation verified (blocked on public API, excluded from eligible list & source=outbound)');
  }

  // 4. Lot-tracked product returned after outbound shipping resolves lotId from inventory_ledger
  {
    const lotRet = await returnsService.create(user, {
      companyId,
      warehouseId,
      originalOutboundOrderId: lotOutboundId,
      lines: [{ productId: lotProductId, outboundOrderLineId: lotOutboundLineId, expectedQuantity: 1 }],
    });
    createdReturnIds.push(lotRet.id);
    assert.equal(lotRet.lines[0]!.lotId, lotId, 'Expected lotId to resolve from outbound_pick ledger');

    await returnsService.confirm(user, lotRet.id);
    await returnsService.startReceiving(user, lotRet.id);
    await returnsService.receiveLine(user, lotRet.id, lotRet.lines[0]!.id, {
      quantity: 1,
      condition: ReturnItemCondition.good,
    });
    await returnsService.inspectLine(user, lotRet.id, lotRet.lines[0]!.id, {
      condition: ReturnItemCondition.good,
      disposition: ReturnItemDisposition.restock,
      targetLocationId: locationId,
    });
    await returnsService.applyDisposition(user, lotRet.id, lotRet.lines[0]!.id, {
      disposition: ReturnItemDisposition.restock,
      targetLocationId: locationId,
    });
    const completed = await returnsService.complete(user, lotRet.id);
    assert.equal(completed.status, 'completed');

    const restoredStock = await raw.currentStock.findFirst({
      where: { companyId, productId: lotProductId, locationId, lotId },
    });
    assert.equal(Number(restoredStock?.quantityOnHand ?? 0), 1);
    console.log('✓ 4. Lot-tracked return resolved lot from inventory_ledger and restocked Lot A');
  }

  // 5. Cycle Count: default 30d schedule (future nextRunAt), same-day Aleppo per-product schedule,
  //    multi-shelf Lot A split (BIN-01: 6, BIN-02: 4), unlocked employee editing & one-step confirm
  {
    await cycleCountService.ensureDefaultSchedulesForStockedPairs(adminUserId);
    const defaultSched = await raw.cycleCountSchedule.findUnique({
      where: { companyId_warehouseId: { companyId, warehouseId } },
    });
    assert.ok(defaultSched, 'Default schedule should be auto-provisioned');
    assert.equal(defaultSched.intervalDays, 30);
    assert.equal(defaultSched.runHour, 9);
    assert.equal(defaultSched.runMinute, 0);
    assert.ok(
      defaultSched.nextRunAt && defaultSched.nextRunAt.getTime() > Date.now(),
      'Default schedule must initialize with a future nextRunAt so it does not spuriously fire immediately',
    );

    // Put Lot A across TWO distinct shelves: BIN-01 (qty 6) and BIN-02 (qty 4)
    await raw.$executeRaw`
      UPDATE current_stock
         SET quantity_on_hand = 6
       WHERE company_id = ${companyId}::uuid
         AND product_id = ${lotProductId}::uuid
         AND location_id = ${locationId}::uuid
         AND lot_id = ${lotId}::uuid
    `;
    await raw.$executeRaw`
      INSERT INTO current_stock
        (company_id, product_id, location_id, warehouse_id, lot_id, quantity_on_hand, quantity_reserved)
      VALUES
        (${companyId}::uuid, ${lotProductId}::uuid, ${location2Id}::uuid, ${warehouseId}::uuid, ${lotId}::uuid, 4, 0)
    `;

    // Create a per-product schedule 2 minutes from now in Aleppo time -> must schedule TODAY!
    const twoMinAhead = new Date(Date.now() + 2 * 60_000);
    const aleppoFuture = new Date(twoMinAhead.getTime() + 180 * 60_000);
    const prodSched = await cycleCountService.upsertProductSchedule(user, {
      companyId,
      warehouseId,
      productId: lotProductId,
      intervalDays: 1,
      runHour: aleppoFuture.getUTCHours(),
      runMinute: aleppoFuture.getUTCMinutes(),
      enabled: true,
    });
    assert.ok(
      prodSched.nextRunAt && prodSched.nextRunAt.getTime() - Date.now() < 10 * 60_000,
      'Per-product schedule set 2 minutes ahead in Aleppo time must schedule TODAY, not tomorrow',
    );

    // Move nextRunAt slightly into the past to simulate clock reaching that Aleppo minute
    await raw.cycleCountProductSchedule.update({
      where: { id: prodSched.id },
      data: { nextRunAt: new Date(Date.now() - 5_000) },
    });
    const generatedProd = await cycleCountService.runDueSchedules(adminUserId);
    assert.ok(generatedProd >= 1, 'Expected due per-product schedule to generate a cycle count');

    const scheduledCount = await raw.cycleCount.findFirst({
      where: { companyId, warehouseId, source: 'scheduled' },
      include: { lines: true },
      orderBy: { createdAt: 'desc' },
    });
    assert.ok(scheduledCount, 'Scheduled product cycle count should exist');
    createdCycleCountIds.push(scheduledCount.id);
    assert.equal(
      scheduledCount.lines.length,
      2,
      'Lot A split across BIN-01 and BIN-02 must produce 2 distinct (lot, location) lines',
    );

    const notif = await raw.notification.findFirst({
      where: { type: 'cycle_count_due', referenceType: 'cycle_count', referenceId: scheduledCount.id },
    });
    assert.ok(notif, 'Staff notification must fire when scheduled product count is generated');

    const lineBin01 = scheduledCount.lines.find((l) => l.locationId === locationId)!;
    const lineBin02 = scheduledCount.lines.find((l) => l.locationId === location2Id)!;
    assert.equal(lineBin01.lotId, lotId);
    assert.equal(lineBin02.lotId, lotId);

    // Admin assigns employee -> auto-starts session & notifies employee
    const assigned = await cycleCountService.assignSession(user, scheduledCount.id, {
      assignedWorkerId: operatorWorkerId,
    });
    assert.equal(assigned.status, 'in_progress');
    const assignedNotif = await raw.notification.findFirst({
      where: {
        userId: operatorUserId,
        type: 'cycle_count_assigned',
        referenceType: 'cycle_count',
        referenceId: scheduledCount.id,
      },
    });
    assert.ok(assignedNotif, 'Assigned employee must receive a cycle_count_assigned notification');

    const opPrincipal: AuthPrincipal = {
      id: operatorUserId,
      role: UserRole.wh_operator,
      companyId: null,
      tenantScope: 'all',
      authorizedCompanyIds: [],
    };
    // Employee enters wrong qty 5 on BIN-01, then freely EDITS it to 4 before confirming!
    await cycleCountExecService.submitLineCount(opPrincipal, scheduledCount.id, lineBin01.id, {
      actualQuantity: '5',
    });
    await cycleCountExecService.submitLineCount(opPrincipal, scheduledCount.id, lineBin01.id, {
      actualQuantity: '4',
      countNotes: '2 units missing on BIN-01',
    });
    await cycleCountExecService.submitLineCount(opPrincipal, scheduledCount.id, lineBin02.id, {
      actualQuantity: '4',
    });

    // One-step confirm by employee -> syncs stock & completes immediately!
    const confirmed = await cycleCountExecService.finishTask(opPrincipal, scheduledCount.id);
    assert.equal(confirmed.status, 'completed');
    assert.equal(confirmed.variancesPosted, 1);

    // Post-confirm edit must be rejected (now locked!)
    await assert.rejects(
      () =>
        cycleCountExecService.submitLineCount(opPrincipal, scheduledCount.id, lineBin01.id, {
          actualQuantity: '6',
        }),
      /closed/i,
    );

    // Verify ONLY BIN-01 dropped 6 -> 4 while BIN-02 stayed 4!
    const stockBin01 = await raw.currentStock.findFirst({
      where: { companyId, productId: lotProductId, locationId, lotId },
    });
    const stockBin02 = await raw.currentStock.findFirst({
      where: { companyId, productId: lotProductId, locationId: location2Id, lotId },
    });
    assert.equal(Number(stockBin01?.quantityOnHand ?? 0), 4, 'BIN-01 must sync to 4');
    assert.equal(Number(stockBin02?.quantityOnHand ?? 0), 4, 'BIN-02 must remain 4');
    console.log('✓ 5. Cycle Count Aleppo same-day schedule, multi-shelf Lot A split, unlocked editing & one-step confirm verified');
  }

  // 6. Inventory Stock Movement: Adjustment appears as a movement type & OMS is differentiated from standalone Outbound
  {
    await raw.inventoryLedger.create({
      data: {
        companyId,
        productId: stdProductId,
        fromLocationId: locationId,
        movementType: MovementType.outbound_pick,
        quantity: new Prisma.Decimal(1),
        referenceType: LedgerRefType.outbound_order,
        referenceId: standaloneOutboundId,
        operatorId: adminUserId,
        idempotencyKey: `bm:outbound:${standaloneOutboundId}:${stdProductId}:m104`,
      },
    });
    await raw.inventoryLedger.create({
      data: {
        companyId,
        productId: stdProductId,
        fromLocationId: locationId,
        movementType: MovementType.outbound_pick,
        quantity: new Prisma.Decimal(1),
        referenceType: LedgerRefType.outbound_order,
        referenceId: omsOutboundId,
        operatorId: adminUserId,
        idempotencyKey: `bm:outbound:${omsOutboundId}:${stdProductId}:m104`,
      },
    });

    const adjRows = await inventoryService.ledger(user, {
      companyId,
      warehouseId,
      productId: lotProductId,
      movementType: 'adjustment',
      limit: 50,
      offset: 0,
    });
    assert.ok(
      adjRows.items.some(
        (r) => r.movementType === 'adjustment' && r.referenceType === 'cycle_count' && Number(r.quantityChange) === -2,
      ),
      'Cycle Count confirmation must appear as an adjustment (-2) in Stock Movement',
    );

    const omsRows = await inventoryService.ledger(user, {
      companyId,
      warehouseId,
      productId: stdProductId,
      movementType: 'oms',
      limit: 50,
      offset: 0,
    });
    assert.equal(omsRows.items.length, 1, 'OMS filter must return only the OMS outbound movement');
    assert.equal(omsRows.items[0]!.movementType, 'oms');
    assert.equal(omsRows.items[0]!.isOms, true);
    assert.equal(omsRows.items[0]!.omsOrderId, omsOrderId);

    const outRows = await inventoryService.ledger(user, {
      companyId,
      warehouseId,
      productId: stdProductId,
      movementType: 'outbound',
      limit: 50,
      offset: 0,
    });
    assert.equal(outRows.items.length, 1, 'Outbound filter must return only the standalone outbound movement');
    assert.equal(outRows.items[0]!.movementType, 'outbound');
    assert.equal(outRows.items[0]!.isOms, false);
    assert.equal(outRows.items[0]!.referenceId, standaloneOutboundId);
    console.log('✓ 6. Inventory Stock Movement Adjustment & OMS vs Outbound differentiation verified');
  }

  // 7. A return movement names its return (client report 2027-01-01: the screen showed an internal code,
  //    and its link opened the warehouse returns page, where an online-order return does not exist).
  {
    const omsReturn = await raw.omsReturn.create({
      data: { companyId, omsOrderId, status: 'completed', createdBy: adminUserId, reason: 'M1-04 return reference' },
      select: { id: true, returnNumber: true },
    });
    assert.match(omsReturn.returnNumber, /^OR-/);
    const omsOrder = await raw.omsOrder.findUniqueOrThrow({ where: { id: omsOrderId }, select: { orderNumber: true } });
    const warehouseReturn = await raw.returnOrder.findFirstOrThrow({
      where: { id: { in: createdReturnIds } },
      select: { id: true, orderNumber: true },
    });
    for (const referenceId of [omsReturn.id, warehouseReturn.id]) {
      await raw.inventoryLedger.create({
        data: {
          companyId,
          productId: stdProductId,
          toLocationId: locationId,
          movementType: MovementType.return_receive,
          quantity: new Prisma.Decimal(1),
          referenceType: LedgerRefType.return_order,
          referenceId,
          operatorId: adminUserId,
        },
      });
    }
    const fromOms = {
      source: 'oms',
      number: omsReturn.returnNumber,
      omsOrderId,
      omsOrderNumber: omsOrder.orderNumber,
    };
    const fromWarehouse = {
      source: 'warehouse',
      number: warehouseReturn.orderNumber,
      omsOrderId: null,
      omsOrderNumber: null,
    };

    const page = { companyId, warehouseId, productId: stdProductId, limit: 50, offset: 0 };
    const list = await inventoryService.ledger(user, { ...page, movementType: 'return' });
    const rowOf = (referenceId: string) => list.items.find((r) => r.referenceId === referenceId)!;
    assert.deepEqual(rowOf(omsReturn.id).returnReference, fromOms);
    assert.deepEqual(rowOf(warehouseReturn.id).returnReference, fromWarehouse);
    assert.equal(rowOf(omsReturn.id).isOms, false, 'a return stays a return, not an OMS sale');

    for (const [referenceId, expected] of [
      [omsReturn.id, fromOms],
      [warehouseReturn.id, fromWarehouse],
    ] as const) {
      const row = rowOf(referenceId);
      const entry = await inventoryService.ledgerEntry(user, {
        ledgerId: row.id,
        createdAt: new Date(row.createdAt).toISOString(),
        warehouseId,
      });
      assert.deepEqual(entry.lines[0]!.returnReference, expected, 'the movement page says the same');
    }

    const sales = await inventoryService.ledger(user, { ...page, movementType: 'oms' });
    assert.equal(sales.items[0]!.returnReference, null, 'only returns carry a return reference');

    // The numbers now shown can also be searched.
    for (const referenceSearch of [omsReturn.returnNumber, omsOrder.orderNumber]) {
      const found = await inventoryService.ledger(user, { ...page, movementType: 'return', referenceSearch });
      assert.deepEqual(found.items.map((r) => r.referenceId), [omsReturn.id], `search "${referenceSearch}"`);
    }
    console.log('✓ 7. Return movements carry the return and order numbers of the right kind of return');
  }
}

async function main() {
  try {
    await setUp();
    await runTests();
    console.log('ALL M1-04 DB INTEGRATION TESTS PASSED');
  } finally {
    await tearDown();
  }
}

main().catch((err) => {
  console.error('M1-04 DB integration test failed:', err);
  process.exit(1);
});
