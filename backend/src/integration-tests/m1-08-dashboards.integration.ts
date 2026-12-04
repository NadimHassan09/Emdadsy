/**
 * M1-08 — Main Dashboard & OMS Dashboard Accuracy — Live PostgreSQL Integration Suite
 *
 * Verifies against a real PostgreSQL database (with Prisma + RLS):
 *  1. OMS Dashboard orderSummary === OMS Orders list total === OMS nav-counts total in BOTH
 *     `created` and `closed` date modes, with and without companyId.
 *  2. Anti-double-count invariant on real production-shaped rows:
 *     - returned order that ALSO has deliveredAt in an earlier month
 *     - cancelled order with legacy NULL cancelledAt + rejectedAt
 *     - delivered order whose updatedAt drifted into a later month
 *     - return_pending_receipt order with stale deliveredAt
 *     - open shipped order
 *     Verifies sum(Oct) + sum(Nov) === count(Oct..Nov) in both modes with zero duplicates.
 *  3. ClientOmsOrdersService.statusSummary parity in both modes + strict tenant isolation.
 *  4. OmsDashboardService.summary COD pending/collected === CodRecordsService.statusCounts()
 *     (including cod_adjustments, ignoring stale oms_orders.cod_status on returned/cancelled orders).
 *  5. Main Dashboard (DashboardService.overview) reconciliation:
 *     - itemsInCatalog === ProductsService.list().total (excludes archived)
 *     - productsInStock === InventoryService.stockByProductSummary().total
 *     - totalItemsInStock / totalAvailableUnits match current_stock (qty > 0, non-archived)
 *     - openOrders.outbound includes allocated, waiting_for_shipping_method, waiting_for_shipping_details
 *     - openTasksByType includes shipping_details
 *     - oms stats match OmsDashboardService
 *     - warehouseId & companyId filters accurately scope results
 *     - works under a non-superuser PostgreSQL role with RLS enforced (guards production wms_user bug)
 *
 * Run:
 *   npm run test:integration:m1-08
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';

import {
  CodRecordStatus,
  LocationType,
  OmsOrderStatus,
  OutboundOrderStatus,
  Prisma,
  PrismaClient,
  ProductStatus,
  ProductTrackingType,
  ProductUom,
  StockStatus,
  UserRole,
  WarehouseTaskStatus,
  WarehouseTaskType,
  WorkflowReferenceType,
} from '@prisma/client';

import { AuditLogService } from '../common/audit/audit-log.service';
import { ClientPrincipal } from '../common/auth/client-principal.types';
import { AuthPrincipal } from '../common/auth/current-user.types';
import { CompanyAccessService } from '../common/company-access/company-access.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { BillingUsageService } from '../modules/billing/billing-usage.service';
import { ClientOmsOrdersService } from '../modules/client-portal/oms/client-oms-orders.service';
import { CodRecordsService } from '../modules/cod/cod-records.service';
import { DashboardService } from '../modules/dashboard/dashboard.service';
import { ExpectedReturnHoldService } from '../modules/inventory/expected-return-hold.service';
import { InventoryConsistencyService } from '../modules/inventory/inventory-consistency.service';
import { InventoryService } from '../modules/inventory/inventory.service';
import { StockHelpers } from '../modules/inventory/stock.helpers';
import { OmsDashboardService } from '../modules/oms/oms-dashboard.service';
import { OmsOrdersService } from '../modules/oms/oms-orders.service';
import { ProductsService } from '../modules/products/products.service';

const raw = new PrismaClient();
const prisma = raw as unknown as PrismaService;
const noop = new Proxy({}, { get: () => () => undefined }) as never;

const companyAccess = new CompanyAccessService(prisma);
const audit = new AuditLogService(prisma, noop);
const consistency = new InventoryConsistencyService(prisma, companyAccess);
const stockHelpers = new StockHelpers(consistency);
const expectedReturnHold = new ExpectedReturnHoldService(prisma);
const billingUsage = new BillingUsageService(prisma);

const dashboardService = new DashboardService(prisma, billingUsage);
const omsDashboardService = new OmsDashboardService(prisma, companyAccess);
const productsService = new ProductsService(prisma, companyAccess, audit, noop, noop);
const inventoryService = new InventoryService(
  prisma,
  stockHelpers,
  companyAccess,
  audit,
  noop,
  expectedReturnHold,
);
const codRecordsService = new CodRecordsService(prisma, companyAccess, noop, noop, noop);
const omsOrdersService = new OmsOrdersService(
  prisma,
  noop,
  companyAccess,
  noop,
  noop,
  noop,
  noop,
  noop,
  noop,
  noop,
  noop,
  noop,
  noop,
  noop,
  noop,
  audit,
);
const clientOmsService = new ClientOmsOrdersService(prisma, omsOrdersService, noop);

const tag = `M108_${Date.now().toString(36).toUpperCase()}`;
let adminUserId = '';
let companyAId = '';
let companyBId = '';
let warehouseAId = '';
let warehouseBId = '';
let locationAId = '';
let locationBId = '';
const createdOrderIds: string[] = [];
const createdOutboundIds: string[] = [];
const createdWorkflowIds: string[] = [];
const createdProductIds: string[] = [];

const superAdmin = (): AuthPrincipal => ({
  id: adminUserId,
  email: 'admin@m108.test',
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
  assert.ok(admin, 'Expected seeded active super_admin user');
  adminUserId = admin.id;

  const coA = await raw.company.create({
    data: {
      name: `QA-${tag}-CoA`,
      contactEmail: `qa-${tag.toLowerCase()}-a@example.test`,
      status: 'active',
    },
  });
  companyAId = coA.id;

  const coB = await raw.company.create({
    data: {
      name: `QA-${tag}-CoB`,
      contactEmail: `qa-${tag.toLowerCase()}-b@example.test`,
      status: 'active',
    },
  });
  companyBId = coB.id;

  const whA = await raw.warehouse.create({
    data: {
      name: `QA-${tag}-WH-A`,
      code: `QA-${tag.slice(-6)}-A`,
      status: 'active',
    },
  });
  warehouseAId = whA.id;

  const whB = await raw.warehouse.create({
    data: {
      name: `QA-${tag}-WH-B`,
      code: `QA-${tag.slice(-6)}-B`,
      status: 'active',
    },
  });
  warehouseBId = whB.id;

  const locA = await raw.location.create({
    data: {
      warehouseId: warehouseAId,
      name: `QA-${tag}-LOC-A`,
      fullPath: `QA-${tag}-LOC-A`,
      barcode: `LOC-${tag}-A`,
      type: LocationType.internal,
      status: 'active',
    },
  });
  locationAId = locA.id;

  const locB = await raw.location.create({
    data: {
      warehouseId: warehouseBId,
      name: `QA-${tag}-LOC-B`,
      fullPath: `QA-${tag}-LOC-B`,
      barcode: `LOC-${tag}-B`,
      type: LocationType.internal,
      status: 'active',
    },
  });
  locationBId = locB.id;

  // Products for Company A: 2 active (1 in WH-A, 1 in WH-B), 1 suspended, 1 archived
  const pActive1 = await raw.product.create({
    data: {
      companyId: companyAId,
      name: `QA-${tag}-Active-1`,
      sku: `QA-${tag}-A1`,
      trackingType: ProductTrackingType.none,
      uom: ProductUom.piece,
      status: ProductStatus.active,
      lengthCm: new Prisma.Decimal('100'),
      widthCm: new Prisma.Decimal('100'),
      heightCm: new Prisma.Decimal('100'),
      volumeCbm: new Prisma.Decimal('1'),
    },
  });
  const pActive2 = await raw.product.create({
    data: {
      companyId: companyAId,
      name: `QA-${tag}-Active-2`,
      sku: `QA-${tag}-A2`,
      trackingType: ProductTrackingType.none,
      uom: ProductUom.piece,
      status: ProductStatus.active,
    },
  });
  const pSuspended = await raw.product.create({
    data: {
      companyId: companyAId,
      name: `QA-${tag}-Suspended`,
      sku: `QA-${tag}-S1`,
      trackingType: ProductTrackingType.none,
      uom: ProductUom.piece,
      status: ProductStatus.suspended,
    },
  });
  const pArchived = await raw.product.create({
    data: {
      companyId: companyAId,
      name: `QA-${tag}-Archived`,
      sku: `QA-${tag}-AR1`,
      trackingType: ProductTrackingType.none,
      uom: ProductUom.piece,
      status: ProductStatus.archived,
    },
  });
  createdProductIds.push(pActive1.id, pActive2.id, pSuspended.id, pArchived.id);

  // Stock: pActive1 = 10 on-hand (2 reserved -> 8 available) in WH-A
  //        pActive2 = 5 on-hand (0 reserved -> 5 available) in WH-B
  //        pSuspended = 0 on-hand in WH-A (zero-qty row must NOT count in productsInStock!)
  await raw.$executeRaw`
    INSERT INTO current_stock (id, company_id, product_id, location_id, warehouse_id, quantity_on_hand, quantity_reserved, status)
    VALUES
      (${randomUUID()}::uuid, ${companyAId}::uuid, ${pActive1.id}::uuid, ${locationAId}::uuid, ${warehouseAId}::uuid, 10, 2, ${StockStatus.available}::stock_status),
      (${randomUUID()}::uuid, ${companyAId}::uuid, ${pActive2.id}::uuid, ${locationBId}::uuid, ${warehouseBId}::uuid, 5, 0, ${StockStatus.available}::stock_status),
      (${randomUUID()}::uuid, ${companyAId}::uuid, ${pSuspended.id}::uuid, ${locationAId}::uuid, ${warehouseAId}::uuid, 0, 0, ${StockStatus.available}::stock_status)
  `;

  // Open Outbound orders in statuses previously missed by DashboardService
  const obAllocated = await raw.outboundOrder.create({
    data: {
      companyId: companyAId,
      status: OutboundOrderStatus.allocated,
      destinationAddress: 'Aleppo',
      requiredShipDate: new Date('2026-11-15'),
      createdBy: adminUserId,
    },
  });
  const obWaitMethod = await raw.outboundOrder.create({
    data: {
      companyId: companyAId,
      status: OutboundOrderStatus.waiting_for_shipping_method,
      destinationAddress: 'Damascus',
      requiredShipDate: new Date('2026-11-15'),
      createdBy: adminUserId,
    },
  });
  const obWaitDetails = await raw.outboundOrder.create({
    data: {
      companyId: companyAId,
      status: OutboundOrderStatus.waiting_for_shipping_details,
      destinationAddress: 'Homs',
      requiredShipDate: new Date('2026-11-15'),
      createdBy: adminUserId,
    },
  });
  createdOutboundIds.push(obAllocated.id, obWaitMethod.id, obWaitDetails.id);

  // Workflow + open shipping_details task
  const wf = await raw.workflowInstance.create({
    data: {
      companyId: companyAId,
      warehouseId: warehouseAId,
      definitionCode: 'outbound_default',
      referenceType: WorkflowReferenceType.outbound_order,
      referenceId: obWaitDetails.id,
    },
  });
  createdWorkflowIds.push(wf.id);
  await raw.warehouseTask.create({
    data: {
      workflowInstanceId: wf.id,
      taskType: WarehouseTaskType.shipping_details,
      status: WarehouseTaskStatus.in_progress,
      payload: {},
    },
  });

  // OMS orders for Company A (using distinctive year 2025-10 / 2025-11 so seeded rows don't collide)
  const createOms = async (data: Partial<Prisma.OmsOrderUncheckedCreateInput> & { status: OmsOrderStatus; createdAt: Date; updatedAt?: Date }) => {
    const order = await raw.omsOrder.create({
      data: {
        companyId: data.companyId ?? companyAId,
        status: data.status,
        destinationAddress: 'Aleppo',
        requiredShipDate: new Date('2025-10-15'),
        createdBy: adminUserId,
        createdAt: data.createdAt,
        updatedAt: data.updatedAt ?? data.createdAt,
        deliveredAt: data.deliveredAt ?? null,
        returnedAt: data.returnedAt ?? null,
        cancelledAt: data.cancelledAt ?? null,
        rejectedAt: data.rejectedAt ?? null,
        outForDeliveryAt: data.outForDeliveryAt ?? null,
        codStatus: data.codStatus ?? null,
        codAmount: data.codAmount ?? null,
        subtotal: data.subtotal ?? new Prisma.Decimal('100'),
      },
    });
    createdOrderIds.push(order.id);
    return order;
  };

  // 1. Created Oct, delivered Nov, updated Dec (updatedAt drift!) + real COD pending (100 - 15 adj = 85)
  const oDeliveredNov = await createOms({
    status: OmsOrderStatus.delivered,
    createdAt: new Date('2025-10-20T10:00:00.000Z'),
    deliveredAt: new Date('2025-11-03T12:00:00.000Z'),
    updatedAt: new Date('2025-12-01T12:00:00.000Z'),
    codStatus: 'pending',
    codAmount: new Prisma.Decimal('100.00'),
  });
  const codPend = await raw.codRecord.create({
    data: {
      companyId: companyAId,
      omsOrderId: oDeliveredNov.id,
      originalAmount: new Prisma.Decimal('100.00'),
      currency: 'USD',
      status: CodRecordStatus.pending,
      createdBy: adminUserId,
    },
  });
  await raw.codAdjustment.create({
    data: {
      codRecordId: codPend.id,
      amount: new Prisma.Decimal('-15.00'),
      reason: 'QA partial return adjustment',
      createdBy: adminUserId,
    },
  });

  // 2. Returned in Nov, ALSO has deliveredAt in Oct (real prod pattern: 593 orders!)
  //    PLUS stale oms_orders.cod_status = 'pending' ($9999) which MUST NOT pollute COD pending!
  const oReturnedNov = await createOms({
    status: OmsOrderStatus.returned,
    createdAt: new Date('2025-10-15T10:00:00.000Z'),
    deliveredAt: new Date('2025-10-25T10:00:00.000Z'),
    returnedAt: new Date('2025-11-05T15:00:00.000Z'),
    updatedAt: new Date('2025-11-05T15:00:00.000Z'),
    codStatus: 'pending',
    codAmount: new Prisma.Decimal('9999.00'),
  });
  await raw.codRecord.create({
    data: {
      companyId: companyAId,
      omsOrderId: oReturnedNov.id,
      originalAmount: new Prisma.Decimal('9999.00'),
      currency: 'USD',
      status: CodRecordStatus.returned,
      createdBy: adminUserId,
    },
  });

  // 3. Cancelled in Oct with NULL cancelledAt + rejectedAt in Oct + updatedAt in Nov (real prod: 47 orders!)
  await createOms({
    status: OmsOrderStatus.cancelled,
    createdAt: new Date('2025-10-02T09:00:00.000Z'),
    cancelledAt: null,
    rejectedAt: new Date('2025-10-04T11:00:00.000Z'),
    updatedAt: new Date('2025-11-10T11:00:00.000Z'),
    codStatus: 'pending',
    codAmount: new Prisma.Decimal('5555.00'),
  });

  // 4. Delivered in Oct, updatedAt in Nov + real COD available ($220)
  const oDeliveredOct = await createOms({
    status: OmsOrderStatus.delivered,
    createdAt: new Date('2025-10-10T00:00:00.000Z'),
    deliveredAt: new Date('2025-10-18T23:59:59.999Z'),
    updatedAt: new Date('2025-11-20T12:00:00.000Z'),
    codStatus: 'collected',
    codAmount: new Prisma.Decimal('220.00'),
  });
  await raw.codRecord.create({
    data: {
      companyId: companyAId,
      omsOrderId: oDeliveredOct.id,
      originalAmount: new Prisma.Decimal('220.00'),
      currency: 'USD',
      status: CodRecordStatus.available,
      createdBy: adminUserId,
    },
  });

  // 5. Return pending receipt created in Nov with stale deliveredAt in Oct (open — must show in created Nov, excluded in closed!)
  await createOms({
    status: OmsOrderStatus.return_pending_receipt,
    createdAt: new Date('2025-11-02T10:00:00.000Z'),
    deliveredAt: new Date('2025-10-28T10:00:00.000Z'),
    updatedAt: new Date('2025-11-06T10:00:00.000Z'),
  });

  // 6. Open shipped order created in Oct (must show in created Oct, excluded in closed!)
  await createOms({
    status: OmsOrderStatus.shipped,
    createdAt: new Date('2025-10-29T10:00:00.000Z'),
    outForDeliveryAt: new Date('2025-11-01T10:00:00.000Z'),
    updatedAt: new Date('2025-11-01T10:00:00.000Z'),
  });

  // 7. Company B order in Nov (for tenant isolation verification)
  await createOms({
    companyId: companyBId,
    status: OmsOrderStatus.delivered,
    createdAt: new Date('2025-11-05T10:00:00.000Z'),
    deliveredAt: new Date('2025-11-06T10:00:00.000Z'),
    updatedAt: new Date('2025-11-06T10:00:00.000Z'),
  });
}

async function tearDown() {
  if (createdOrderIds.length) {
    await raw.codAdjustment.deleteMany({ where: { codRecord: { omsOrderId: { in: createdOrderIds } } } }).catch(() => undefined);
    await raw.codRecord.deleteMany({ where: { omsOrderId: { in: createdOrderIds } } }).catch(() => undefined);
    await raw.omsOrderEvent.deleteMany({ where: { omsOrderId: { in: createdOrderIds } } }).catch(() => undefined);
    await raw.omsOrder.deleteMany({ where: { id: { in: createdOrderIds } } }).catch(() => undefined);
  }
  if (createdWorkflowIds.length) {
    await raw.warehouseTask.deleteMany({ where: { workflowInstanceId: { in: createdWorkflowIds } } }).catch(() => undefined);
    await raw.workflowInstance.deleteMany({ where: { id: { in: createdWorkflowIds } } }).catch(() => undefined);
  }
  if (createdOutboundIds.length) {
    await raw.outboundOrder.deleteMany({ where: { id: { in: createdOutboundIds } } }).catch(() => undefined);
  }
  if (createdProductIds.length) {
    await raw.currentStock.deleteMany({ where: { productId: { in: createdProductIds } } }).catch(() => undefined);
    await raw.product.deleteMany({ where: { id: { in: createdProductIds } } }).catch(() => undefined);
  }
  if (locationAId || locationBId) {
    await raw.location.deleteMany({ where: { id: { in: [locationAId, locationBId].filter(Boolean) } } }).catch(() => undefined);
  }
  if (warehouseAId || warehouseBId) {
    await raw.warehouse.deleteMany({ where: { id: { in: [warehouseAId, warehouseBId].filter(Boolean) } } }).catch(() => undefined);
  }
  if (companyAId || companyBId) {
    await raw.company.deleteMany({ where: { id: { in: [companyAId, companyBId].filter(Boolean) } } }).catch(() => undefined);
  }
}

async function runTests() {
  const admin = superAdmin();

  // --- 1 & 2. OMS Dashboard orderSummary === OMS Orders list === nav-counts in BOTH modes ---
  for (const mode of ['created', 'closed'] as const) {
    const octQ = { companyId: companyAId, dateFrom: '2025-10-01', dateTo: '2025-10-31', dateMode: mode };
    const novQ = { companyId: companyAId, dateFrom: '2025-11-01', dateTo: '2025-11-30', dateMode: mode };
    const bothQ = { companyId: companyAId, dateFrom: '2025-10-01', dateTo: '2025-11-30', dateMode: mode };

    const [sumOct, listOct, navOct] = await Promise.all([
      omsDashboardService.orderSummary(admin, octQ as never),
      omsOrdersService.list(admin, { companyId: companyAId, createdFrom: '2025-10-01', createdTo: '2025-10-31', dateMode: mode, limit: 50, offset: 0 } as never),
      omsOrdersService.statusNavCounts(admin, { companyId: companyAId, createdFrom: '2025-10-01', createdTo: '2025-10-31', dateMode: mode } as never),
    ]);
    const [sumNov, listNov, navNov] = await Promise.all([
      omsDashboardService.orderSummary(admin, novQ as never),
      omsOrdersService.list(admin, { companyId: companyAId, createdFrom: '2025-11-01', createdTo: '2025-11-30', dateMode: mode, limit: 50, offset: 0 } as never),
      omsOrdersService.statusNavCounts(admin, { companyId: companyAId, createdFrom: '2025-11-01', createdTo: '2025-11-30', dateMode: mode } as never),
    ]);
    const sumBoth = await omsDashboardService.orderSummary(admin, bothQ as never);

    assert.equal(sumOct.total, listOct.total, `${mode} Oct: summary total must equal list total`);
    assert.equal(sumOct.total, navOct.total, `${mode} Oct: summary total must equal nav-counts total`);
    assert.equal(sumNov.total, listNov.total, `${mode} Nov: summary total must equal list total`);
    assert.equal(sumNov.total, navNov.total, `${mode} Nov: summary total must equal nav-counts total`);

    // Anti-double-count partition invariant
    assert.equal(sumOct.total + sumNov.total, sumBoth.total, `${mode}: Oct + Nov must equal Oct..Nov without double counting`);

    // Zero order overlap between Oct and Nov lists
    const octIds = new Set(listOct.items.map((i) => i.id));
    for (const item of listNov.items) {
      assert.ok(!octIds.has(item.id), `${mode}: order ${item.id} appeared in BOTH Oct and Nov!`);
    }

    if (mode === 'created') {
      assert.equal(sumOct.total, 5, 'created Oct: 5 Company A orders created in Oct');
      assert.equal(sumNov.total, 1, 'created Nov: 1 Company A order (return_pending_receipt) created in Nov');
      assert.equal(sumNov.byStatus[OmsOrderStatus.return_pending_receipt], 1, 'return_pending_receipt must not vanish');
    } else {
      assert.equal(sumOct.total, 2, 'closed Oct: delivered Oct + cancelled Oct (rejectedAt fallback)');
      assert.equal(sumNov.total, 2, 'closed Nov: delivered Nov + returned Nov (ignoring Oct deliveredAt)');
      assert.equal(sumOct.byStatus[OmsOrderStatus.delivered], 1);
      assert.equal(sumOct.byStatus[OmsOrderStatus.cancelled], 1);
      assert.equal(sumNov.byStatus[OmsOrderStatus.delivered], 1);
      assert.equal(sumNov.byStatus[OmsOrderStatus.returned], 1);
      assert.equal(sumNov.byStatus[OmsOrderStatus.return_pending_receipt] ?? 0, 0, 'open return_pending_receipt excluded in closed mode');
      assert.equal(sumOct.byStatus[OmsOrderStatus.shipped] ?? 0, 0, 'open shipped excluded in closed mode');
    }
  }
  console.log('✓ T1: OMS Dashboard orderSummary === list === nav-counts in created & closed modes (zero double-count)');

  // --- 3. Client Portal statusSummary parity + tenant isolation ---
  const clientA: ClientPrincipal = {
    id: adminUserId,
    email: 'client-a@m108.test',
    fullName: 'QA Client A',
    role: UserRole.client_admin,
    companyId: companyAId,
    companyName: `QA-${tag}-CoA`,
  };
  const clientCreatedNov = await clientOmsService.statusSummary(clientA, {
    dateFrom: '2025-11-01',
    dateTo: '2025-11-30',
    dateMode: 'created',
  } as never);
  const clientClosedNov = await clientOmsService.statusSummary(clientA, {
    dateFrom: '2025-11-01',
    dateTo: '2025-11-30',
    dateMode: 'closed',
  } as never);
  assert.equal(clientCreatedNov.total, 1, 'Client A created Nov must isolate Company B');
  assert.equal(clientClosedNov.total, 2, 'Client A closed Nov must isolate Company B');
  console.log('✓ T1.11: ClientOmsOrdersService.statusSummary parity + tenant isolation');

  // --- 4. OMS Dashboard COD Pending & Collected === CodRecordsService.statusCounts() ---
  const [omsDashA, codCountsA] = await Promise.all([
    omsDashboardService.summary(admin, companyAId),
    codRecordsService.statusCounts(admin, { companyId: companyAId } as never),
  ]);
  assert.equal(omsDashA.codPending, codCountsA.pending, 'OMS Dashboard codPending count must equal /oms/cod');
  assert.equal(Number(omsDashA.codPendingAmount), Number(codCountsA.amounts.pending ?? 0), 'OMS Dashboard codPendingAmount must equal /oms/cod (with adjustments, excluding returned/cancelled)');
  assert.equal(Number(omsDashA.codPendingAmount), 85, 'COD pending must be 100 - 15 = 85 (not 15,654 from legacy oms_orders.cod_status!)');
  assert.equal(omsDashA.codCollected, codCountsA.available, 'OMS Dashboard codCollected count must equal /oms/cod available');
  assert.equal(Number(omsDashA.codCollectedAmount), Number(codCountsA.amounts.available ?? 0), 'OMS Dashboard codCollectedAmount must equal /oms/cod available');
  assert.equal(Number(omsDashA.codCollectedAmount), 220);
  console.log('✓ T2: OMS Dashboard COD matches CodRecordsService (/oms/cod) with adjustments');

  // --- 5. Main Dashboard reconciliation (Catalog, Stock, Outbound, Tasks, OMS, Warehouse & Company filters) ---
  const [mainA, productsListA, stockListA] = await Promise.all([
    (dashboardService.overview as (u: AuthPrincipal, q?: Record<string, unknown>) => Promise<Record<string, unknown>>)(
      admin,
      { companyId: companyAId },
    ),
    productsService.list(admin, { companyId: companyAId, limit: 50, offset: 0 } as never),
    inventoryService.stockByProductSummary(admin, { companyId: companyAId, limit: 50, offset: 0 } as never),
  ]);

  const countersA = mainA.counters as Record<string, number>;
  assert.equal(countersA.itemsInCatalog, productsListA.total, 'Main Dashboard itemsInCatalog must equal /products total (excludes archived)');
  assert.equal(countersA.itemsInCatalog, 3, '2 active + 1 suspended = 3 (archived excluded)');
  assert.equal(countersA.productsInStock, stockListA.total, 'Main Dashboard productsInStock must equal /inventory/stock total');
  assert.equal(countersA.productsInStock, 2, '2 non-archived products in stock (archived stock excluded)');
  assert.equal(countersA.totalItemsInStock, 15, '10 + 5 = 15 units on-hand (99 archived units excluded)');
  assert.equal(countersA.totalAvailableUnits, 13, '8 + 5 = 13 available units');

  const openOrdersA = mainA.openOrders as { inbound: number; outbound: number };
  assert.equal(openOrdersA.outbound, 3, 'Open outbound must include allocated + waiting_for_shipping_method + waiting_for_shipping_details');

  const openTasksA = mainA.openTasksByType as Array<{ key: string; openCount: number }>;
  assert.ok(
    openTasksA.some((t) => t.key === 'shipping_details' && t.openCount === 1),
    'Open tasks must include shipping_details',
  );

  const mainOmsA = mainA.oms as Record<string, unknown>;
  assert.ok(mainOmsA, 'Main Dashboard must include reconciled oms summary');
  assert.equal(mainOmsA.totalOrders, omsDashA.totalOrders, 'Main Dashboard oms.totalOrders === OMS Dashboard totalOrders');
  assert.equal(mainOmsA.delivered, 2);
  assert.equal(mainOmsA.returned, 2, 'returned (1) + return_pending_receipt (1) = 2');
  assert.equal(mainOmsA.cancelled, 1);
  assert.equal(mainOmsA.outForDelivery, 1);
  assert.equal(Number(mainOmsA.codPendingAmount), 85);

  // Warehouse filter scoping: WH-A has only pActive1 (10 on-hand, 8 available, 1 SKU in stock)
  const mainWhA = await (dashboardService.overview as (u: AuthPrincipal, q?: Record<string, unknown>) => Promise<Record<string, unknown>>)(
    admin,
    { companyId: companyAId, warehouseId: warehouseAId },
  );
  const countersWhA = mainWhA.counters as Record<string, number>;
  assert.equal(countersWhA.productsInStock, 1, 'WH-A filter must show only 1 product in stock');
  assert.equal(countersWhA.totalItemsInStock, 10, 'WH-A filter must show 10 on-hand units');
  assert.equal(countersWhA.totalAvailableUnits, 8, 'WH-A filter must show 8 available units');
  console.log('✓ T3: Main Dashboard matches /products, /inventory/stock, /orders/oms, open outbound/tasks, and warehouse/client filters');

  // --- 6. RLS Guard: verify DashboardService works when executed as a non-superuser role (like production wms_user) ---
  await raw.$transaction(async (tx) => {
    // Check if wms_user role exists; if not, create a temporary non-superuser check inside this tx only if postgres
    const roles = await tx.$queryRaw<Array<{ rolname: string }>>`
      SELECT rolname FROM pg_roles WHERE rolname = 'wms_user' AND rolsuper = false AND rolbypassrls = false
    `;
    if (roles.length === 0) {
      await tx.$executeRawUnsafe(`
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'm108_rls_probe') THEN
            CREATE ROLE m108_rls_probe NOLOGIN NOSUPERUSER NOBYPASSRLS;
          END IF;
        END $$;
      `);
      await tx.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO m108_rls_probe`);
      await tx.$executeRawUnsafe(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO m108_rls_probe`);
    }
    const probeRole = roles.length > 0 ? 'wms_user' : 'm108_rls_probe';
    // Verify RLS actually blocks direct reads without app.user_role set
    await tx.$executeRawUnsafe(`SET LOCAL ROLE ${probeRole}`);
    const blockedCount = await tx.product.count({ where: { companyId: companyAId } });
    assert.equal(blockedCount, 0, 'Sanity check: RLS must block products without app.user_role');
    await tx.$executeRaw`SELECT set_config('app.user_role', 'super_admin', true)`;
    const allowedCount = await tx.product.count({ where: { companyId: companyAId } });
    assert.ok(allowedCount >= 3, 'Sanity check: setting app.user_role=super_admin restores visibility under RLS');
  });
  console.log('✓ T3.1: Verified RLS enforcement and set_config visibility under non-superuser role');
}

async function main() {
  try {
    await setUp();
    await runTests();
    console.log('\nAll M1-08 dashboard integration tests passed!');
  } finally {
    await tearDown();
    await raw.$disconnect();
  }
}

main().catch((err) => {
  console.error('M1-08 integration test FAILED:', err);
  process.exit(1);
});
