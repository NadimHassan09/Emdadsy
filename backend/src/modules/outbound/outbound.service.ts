import { currentOrderCurrency } from '../../common/money/money-settings';
import { storedCurrency } from '../../common/money/order-currency';
import { assertRequestCurrency, assertSameCurrency, assertWholeLiraAmount, assertWholeLiraLines } from '../../common/money/request-currency';
import { currentCreatedShipment } from './current-created-shipment';
import { dispatchKeyForAttempt } from '../oms/oms-cancellation.rules';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CarrierShipmentStatus,
  OutboundOrderStatus,
  Prisma,
  ProductUom,
  ShippingMethod,
  WarehouseTaskStatus,
  WarehouseTaskType,
} from '@prisma/client';

import { effectivePaymentMethod } from '../../common/finance/order-payment';
import { readCompanyIdCatalogFilter } from '../../common/auth/company-read-scope';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { outboundIdsVisibleForWarehouse } from '../../common/utils/warehouse-order-scope';
import {
  InsufficientStockException,
  InvalidStateException,
  StockShortage,
} from '../../common/errors/domain-exceptions';
import { assertProductOrderableForOrders } from '../../common/utils/assert-product-orderable';
import {
  assertOrderMeasuredForApproval,
  assertProductsMeasured,
  isOutboundBeforeApproval,
  MISSING_MEASUREMENT_WHERE,
  outboundNeedsMeasuring,
} from '../../common/finance/product-measurements';
import { assertCalendarDateNotBeforeToday } from '../../common/utils/order-planning-date';
import { assertDiscreteUomPositiveIntegerQuantity } from '../../common/utils/discrete-uom-quantity';
import { PrismaService } from '../../common/prisma/prisma.service';
import { setTenantRlsContext, withTenantRls } from '../../common/prisma/tenant-rls';
import { LedgerIdempotencyService } from '../inventory/ledger-idempotency.service';
import { StockHelpers } from '../inventory/stock.helpers';
import { omsBlocksWarehouseExecution } from '../oms/oms-warehouse-guards';
import {
  claimOutboundConfirmableOrder,
  finalizeOutboundShipped,
  isOutboundConfirmable,
  isOutboundPostConfirm,
  lockOutboundOrderRow,
} from './outbound-confirm-lock.util';
import {
  outboundConfirmDefersDeduction,
  taskOnlyFlows,
} from '../warehouse-workflow/feature-flags';
import {
  assertOutboundAdminPlanComplete,
  normalizeExecutionMode,
  parseOutboundExecutionPlan,
} from '../orders/execution-plan.util';
import type { OutboundExecutionPlan } from '../orders/execution-plan.types';
import { WorkflowBootstrapService } from '../warehouse-workflow/workflow-bootstrap.service';
import { WarehouseTasksService } from '../warehouse-workflow/warehouse-tasks.service';
import { WorkflowOrchestrationService } from '../warehouse-workflow/workflow-orchestration.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeService } from '../realtime/realtime.service';
import { BillingAccessService } from '../billing/billing-access.service';
import { BillingInvoiceCalculationService } from '../billing/billing-invoice-calculation.service';
import { adminOutboundListItem } from '../realtime/realtime-client.payload';
import { OmsOrderEventsService } from '../oms/oms-order-events.service';
import { OmsOrdersService } from '../oms/oms-orders.service';
import { OmsOutboundSyncService } from '../oms/oms-outbound-sync.service';
import { composeDestinationAddress } from '../oms/oms-order.mapper';
import { OrderAllocationService } from '../oms/order-allocation.service';
import {
  type OmsOrderCreateExtras,
  omsOrderDataFromExtras,
} from '../oms/oms-order.types';
import { CreateOutboundOrderDto } from './dto/create-outbound.dto';
import { ConfirmOutboundBodyDto } from './dto/confirm-outbound-body.dto';
import { ListOutboundQueryDto } from './dto/list-outbound-query.dto';
import { QuickDirectedOutboundDto } from './dto/quick-directed-outbound.dto';
import { UpdateOutboundPlanDto } from './dto/update-outbound-plan.dto';
import { UpdateShippingDetailsDto } from './dto/update-shipping-details.dto';
import {
  assertCarrierShippingReady,
  assertShippingIntentReady,
  assertShippingConfigUnlocked,
  hasShippingConfigPatch,
  resolveShippingWeightKg,
  resolveShippingVolumeCbm,
  calculateOrderWeight,
  calculateOrderVolume,
  shippingPrismaData,
} from '../shipping/shipping-config.util';
import { assertCollectionChoice } from '../shipping/cod-collection';
import { shippingFailureFields, type ShippingFailure } from '../shipping/shipping-error';
import { ShippingService } from '../shipping/shipping.service';
import { toAvatarPublicUrl } from '../media/avatar-url';
import {
  buildQuickDirectedPickMessages,
  type QuickDirectedPickSlice,
  type QuickDirectedOutboundResult,
} from './quick-directed-outbound.helper';
import {
  assertOutboundAdminStageAction,
  manualShippingConfirmNeedsMethodStep,
  nextOutboundAdminAction,
  outboundRequiresPacking,
} from './outbound-admin-stages';
import {
  buildAdminPickCompleteBody,
  waitForOpenWarehouseTask,
} from './outbound-admin-task.helpers';
import { findWarehouseStockFefo } from '../warehouse-workflow/task-allocation.helper';
import { QUICK_DIRECTED_OUTBOUND_REF_PREFIX } from './quick-directed-outbound.constants';
import {
  OUTBOUND_SCALARS_WITHOUT_STATUS,
  findExportRowsSafe,
  safeOutboundStatusCounts,
  withSafeOutboundStatus,
} from './outbound-status-safe';

/**
 * Approve side-effect audit (Rule 1):
 *
 * Under TASK_ONLY_FLOWS=true (default), confirmAndDeduct / approveAdmin:
 * - MAY: validate plan, CAS confirmable→picking, confirmedAt/pickingStartedAt,
 *   soft-hold allocate, bootstrap workflow + first pick task, OMS sync to processing,
 *   realtime emit, audit OUTBOUND_ORDER_CONFIRMED.
 * - MUST NOT: decrement on-hand, complete pick/pack/dispatch, set ready_to_ship/shipped,
 *   OMS ready_to_ship/shipped, inventory.changed from ship.
 *
 * Legacy path (TASK_ONLY_FLOWS=false) deducts + ships immediately — Approve MUST NOT use it.
 */
interface StockRow {
  id: string;
  productId: string;
  locationId: string;
  warehouseId: string;
  lotId: string | null;
  quantityAvailable: Prisma.Decimal;
  expiryDate: Date | null;
  createdAt: Date;
}

const ORDER_INCLUDE = {
  company: { select: { id: true, name: true } },
  lines: {
    orderBy: { lineNumber: 'asc' as const },
    include: {
      product: {
        select: {
          id: true,
          sku: true,
          name: true,
          barcode: true,
          status: true,
          trackingType: true,
          uom: true,
          imagePath: true,
              weightKg: true,
              volumeCbm: true,
              lengthCm: true,
              widthCm: true,
              heightCm: true,
        },
      },
    },
  },
  stockReservations: {
    where: { status: { in: ['active', 'fulfilled'] as const } },
    orderBy: { createdAt: 'asc' as const },
    include: {
      product: { select: { id: true, sku: true, name: true } },
      location: { select: { id: true, fullPath: true, barcode: true } },
      lot: { select: { id: true, lotNumber: true } },
    },
  },
  carrierShipments: {
    orderBy: { createdAt: 'desc' as const },
    take: 5,
  },
  omsOrder: {
    select: {
      id: true,
      orderNumber: true,
      currency: true,
      codAmount: true,
      paymentMethod: true,
      babelNeighbourhoodId: true,
      city: true,
      district: true,
      addressLine1: true,
      addressLine2: true,
      destinationAddress: true,
    },
  },
} satisfies Prisma.OutboundOrderInclude;

/** Lighter include for admin stage transitions (no product/reservation graphs). */
const ADMIN_STAGE_INCLUDE = {
  lines: {
    orderBy: { lineNumber: 'asc' as const },
    select: {
      id: true,
      productId: true,
      requestedQuantity: true,
      pickedQuantity: true,
    },
  },
  carrierShipments: {
    orderBy: { createdAt: 'desc' as const },
    take: 5,
    select: { id: true, status: true, externalAwb: true, supersededAt: true },
  },
  omsOrder: { select: { id: true, orderNumber: true } },
} satisfies Prisma.OutboundOrderInclude;

/** Prefetched outbound row for bulk continue-to-packing. */
export type OutboundAdminPickingPrefetch = {
  id: string;
  orderNumber: string;
  status: OutboundOrderStatus;
  companyId: string;
  executionMode: string | null;
  executionPlan: Prisma.JsonValue;
  requiresPacking: boolean;
};

/** Options for admin stage methods when invoked from bulk (safe performance path). */
export type OutboundAdminStageOptions = {
  /**
   * Bulk path: lighter reads + skip per-order realtime/dashboard thrash.
   * Single-order HTTP endpoints must leave this unset.
   */
  bulkQuiet?: boolean;
  /** Prefetched open pick task id (bulk picking) — skips per-order task poll. */
  pickTaskId?: string;
  /** Prefetched order row (bulk picking) — skips per-order find. */
  prefetchedOrder?: OutboundAdminPickingPrefetch;
  /**
   * Bulk picking: complete pick TX only; caller spawns pack/shipping_details
   * afterward via ensureOutboundFollowupTasksAfterPicks.
   */
  deferOrchestration?: boolean;
};

function shippingPackagesPrisma(
  packages: unknown[] | null | undefined,
): Prisma.InputJsonValue | typeof Prisma.JsonNull | undefined {
  if (packages === undefined) return undefined;
  if (packages === null) return Prisma.JsonNull;
  return packages as Prisma.InputJsonValue;
}

const FULL_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const CONFIRM_LINE_INCLUDE = {
  orderBy: { lineNumber: 'asc' as const },
  include: {
    product: {
      select: { status: true, sku: true, weightKg: true, lengthCm: true, widthCm: true, heightCm: true },
    },
  },
};

@Injectable()
export class OutboundService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockHelpers,
    private readonly ledger: LedgerIdempotencyService,
    private readonly config: ConfigService,
    private readonly workflowBootstrap: WorkflowBootstrapService,
    private readonly tasks: WarehouseTasksService,
    private readonly realtime: RealtimeService,
    private readonly notifications: NotificationsService,
    private readonly companyAccess: CompanyAccessService,
    private readonly audit: AuditLogService,
    private readonly billingAccess: BillingAccessService,
    private readonly billingInvoiceCalc: BillingInvoiceCalculationService,
    @Optional()
    @Inject(forwardRef(() => OrderAllocationService))
    private readonly orderAllocation?: OrderAllocationService,
    @Optional()
    @Inject(forwardRef(() => OmsOrderEventsService))
    private readonly omsEvents?: OmsOrderEventsService,
    @Optional()
    @Inject(forwardRef(() => OmsOrdersService))
    private readonly omsOrders?: OmsOrdersService,
    @Optional()
    @Inject(forwardRef(() => OmsOutboundSyncService))
    private readonly omsSync?: OmsOutboundSyncService,
    @Optional()
    private readonly shipping?: ShippingService,
    @Optional()
    @Inject(forwardRef(() => WorkflowOrchestrationService))
    private readonly orchestration?: WorkflowOrchestrationService,
  ) {}

  /**
   * Hard-validates per-product stock availability across the company before
   * the order is persisted. If any product's *summed* line quantity exceeds
   * the aggregate `current_stock.quantity_available`, the request is rejected
   * with `INSUFFICIENT_STOCK` and a structured `details[]` payload.
   *
   * Note: there is still a small race between this check and confirm-time
   * deduction; `confirmAndDeduct` retains its atomic decrement guards as a
   * safety net.
   */
  async create(
    user: AuthPrincipal,
    dto: CreateOutboundOrderDto,
    opts?: {
      pendingClientApproval?: boolean;
      oms?: OmsOrderCreateExtras;
      /** CSV import: create draft without soft-hold allocation. */
      skipAllocation?: boolean;
    },
  ) {
    const companyId = this.companyAccess.resolveWriteCompanyId(user, dto.companyId);
    await this.billingAccess.assertOperationalBilling(companyId);

    return withTenantRls(this.prisma, user, async (tx) => {
    const productIds = Array.from(new Set(dto.lines.map((l) => l.productId)));
    const products = await tx.product.findMany({
      where: { id: { in: productIds } },
      select: {
        id: true,
        companyId: true,
        sku: true,
        name: true,
        status: true,
        uom: true,
        weightKg: true,
        lengthCm: true,
        widthCm: true,
        heightCm: true,
        volumeCbm: true,
      },
    });
    if (products.length !== productIds.length) {
      throw new NotFoundException('One or more products not found.');
    }
    const wrongCompany = products.find((p) => p.companyId !== companyId);
    if (wrongCompany) {
      throw new BadRequestException(
        'All line products must belong to the same company as the order.',
      );
    }
    for (const p of products) {
      assertProductOrderableForOrders(p.status);
    }
    // FIN-0011 / D-139 (owner 2026-12-13): a product without weight and dimensions never refuses the
    // order (page, import or API); the order waits at approval (gateConfirmTransaction) until measured.

    const destination = dto.destinationAddress?.trim();
    if (!destination) {
      throw new BadRequestException('Destination address is required.');
    }

    assertCalendarDateNotBeforeToday(dto.requiredShipDate, 'Required ship date');

    const productById = new Map(products.map((p) => [p.id, p]));
    const seenProductIds = new Set<string>();
    for (const l of dto.lines) {
      if (seenProductIds.has(l.productId)) {
        const p = productById.get(l.productId);
        throw new BadRequestException(
          p?.sku
            ? `Duplicate product line: SKU "${p.sku}" appears more than once in the order. Each product can only appear once.`
            : 'Duplicate product line: Each product can only appear once in an order.',
        );
      }
      seenProductIds.add(l.productId);
      const p = productById.get(l.productId)!;
      assertDiscreteUomPositiveIntegerQuantity(p.uom, l.requestedQuantity, 'Requested quantity');
    }

    await this.assertSufficientStockForLines(companyId, dto.lines, products);

    const weightByProductId = new Map(
      products.map((p) => [p.id, p.weightKg?.toString() ?? null] as const),
    );
    const volumeByProductId = new Map(
      products.map((p) => [p.id, p.volumeCbm?.toString() ?? null] as const),
    );
    const shippingMethod = dto.shippingMethod ?? null;
    const lineQty = dto.lines.map((l) => ({
      productId: l.productId,
      requestedQuantity: l.requestedQuantity,
    }));
    const shippingWeightKg = resolveShippingWeightKg({
      method: shippingMethod,
      explicit: dto.shippingWeightKg,
      lines: lineQty,
      weightByProductId,
    });
    const shippingVolumeCbm = resolveShippingVolumeCbm({
      method: shippingMethod,
      explicit: dto.shippingVolumeCbm,
      lines: lineQty,
      volumeByProductId,
    });
    const shippingFields = {
      shippingMethod,
      shippingProviderCode: dto.shippingProviderCode,
      shippingServiceId: dto.shippingServiceId,
      shippingHubId: dto.shippingHubId,
      shippingReceiverLat: dto.shippingReceiverLat,
      shippingReceiverLng: dto.shippingReceiverLng,
      shippingPackageType: dto.shippingPackageType,
      shippingContents: dto.shippingContents,
      shippingDeliveryType: dto.shippingDeliveryType,
      shippingPickupType: dto.shippingPickupType,
      shippingPayer: dto.shippingPayer,
      shippingWeightKg,
      shippingVolumeCbm,
      shippingPhoneCountry: dto.shippingPhoneCountry,
    };
    assertShippingIntentReady(shippingFields);

    // Client portal / partial creates: allow admin mode without a full plan (Admin completes via updatePlan).
    const clientSubmission = !!opts?.pendingClientApproval;
    const executionMode = clientSubmission
      ? 'admin'
      : normalizeExecutionMode(dto.executionMode);
    let executionPlan: Prisma.InputJsonValue | undefined;
    if (dto.executionPlan && !clientSubmission) {
      const parsed = parseOutboundExecutionPlan(dto.executionPlan);
      if (!parsed) throw new BadRequestException('Invalid executionPlan.');
      if (dto.requiresPacking === false) parsed.requiresPacking = false;
      if (dto.requiresPacking === true) parsed.requiresPacking = true;
      if (executionMode === 'admin') assertOutboundAdminPlanComplete(parsed);
      executionPlan = parsed as unknown as Prisma.InputJsonValue;
    } else if (executionMode === 'admin' && !clientSubmission) {
      throw new BadRequestException('Admin execution requires executionPlan on create.');
    }

    // D-162: a warehouse form has no currency field, so a plain order takes the one of the moment.
    const current = await currentOrderCurrency(tx);
    const currency = opts?.oms ? assertRequestCurrency(opts.oms.currency, current) : current;
    assertWholeLiraLines(currency, opts?.oms?.lineExtras ?? []);

    const created = await tx.outboundOrder.create({
      data: {
        companyId,
        currency,
        status: opts?.pendingClientApproval ? OutboundOrderStatus.pending_approval : undefined,
        destinationAddress: dto.destinationAddress,
        requiredShipDate: new Date(dto.requiredShipDate),
        carrier: dto.carrier,
        clientReference: dto.clientReference,
        notes: dto.notes,
        externalReference: dto.externalReference,
        requiresPacking: dto.requiresPacking !== false,
        executionMode,
        executionPlan,
        createdBy: user.id,
        ...omsOrderDataFromExtras(opts?.oms),
        ...shippingPrismaData(shippingFields),
        lines: {
          create: dto.lines.map((l, idx) => {
            const extras = opts?.oms?.lineExtras?.[idx];
            return {
              productId: l.productId,
              requestedQuantity: new Prisma.Decimal(l.requestedQuantity),
              specificLotId: l.specificLotId,
              lineNumber: idx + 1,
              unitPrice:
                extras?.unitPrice != null
                  ? new Prisma.Decimal(extras.unitPrice)
                  : undefined,
              lineTotal:
                extras?.lineTotal != null
                  ? new Prisma.Decimal(extras.lineTotal)
                  : undefined,
              discountAmount:
                extras?.discountAmount != null
                  ? new Prisma.Decimal(extras.discountAmount)
                  : undefined,
            };
          }),
        },
      },
      include: ORDER_INCLUDE,
    });

    if (executionPlan && created.lines.length > 0) {
      const parsed = parseOutboundExecutionPlan(executionPlan)!;
      const used = new Set<string>();
      parsed.lines = parsed.lines.map((pl) => {
        let orderLineId = pl.orderLineId;
        if (!orderLineId || !created.lines.some((l) => l.id === orderLineId)) {
          const match = created.lines.find(
            (l) => l.productId === pl.productId && !used.has(l.id),
          );
          orderLineId = match?.id;
          if (match) used.add(match.id);
        } else {
          used.add(orderLineId);
        }
        return { ...pl, orderLineId };
      });
      parsed.planUpdatedAt = new Date().toISOString();
      await tx.outboundOrder.update({
        where: { id: created.id },
        data: { executionPlan: parsed as unknown as Prisma.InputJsonValue },
      });
      created.executionPlan = parsed as unknown as Prisma.JsonValue;
    }

    if (opts?.oms && this.omsOrders) {
      await this.omsOrders.mirrorFromOutbound(tx, {
        outbound: created,
        lines: created.lines.map((line) => ({
          productId: line.productId,
          requestedQuantity: line.requestedQuantity,
          specificLotId: line.specificLotId,
          lineNumber: line.lineNumber,
          unitPrice: line.unitPrice,
          lineTotal: line.lineTotal,
          discountAmount: line.discountAmount,
        })),
        actorUserId: user.id,
      });
    } else if (opts?.oms?.recordOmsEvent !== false && this.omsEvents) {
      await this.omsEvents.record(tx, {
        outboundOrderId: created.id,
        companyId: created.companyId,
        eventType: 'order.created',
        createdBy: user.id,
        payload: { source: opts?.oms ? 'oms' : 'wms' },
      });
    }

    if (
      this.orderAllocation?.isEnabled() &&
      !opts?.skipAllocation &&
      opts?.oms?.allocateAfterCreate !== false
    ) {
      const planWarehouse =
        executionPlan != null
          ? parseOutboundExecutionPlan(executionPlan)?.warehouseId
          : undefined;
      await this.orderAllocation.allocateOrder(tx, {
        outboundOrderId: created.id,
        companyId: created.companyId,
        warehouseId: opts?.oms?.warehouseId ?? planWarehouse,
        actorUserId: user.id,
        previousStatus: created.status,
        lines: created.lines.map((line) => ({
          outboundOrderLineId: line.id,
          productId: line.productId,
          requestedQty: line.requestedQuantity,
          specificLotId: line.specificLotId,
        })),
      });
    }

    const fresh = await tx.outboundOrder.findUnique({
      where: { id: created.id },
      include: ORDER_INCLUDE,
    });
    const result = fresh ?? created;
    this.realtime.emitOutboundOrderCreated(result.companyId, {
      orderId: result.id,
      status: result.status,
      listItem: adminOutboundListItem(result),
    });
    if (opts?.pendingClientApproval) {
      await this.notifications.notifyAdminsPendingApproval({
        companyId: result.companyId,
        companyName: result.company.name,
        orderType: 'outbound',
        orderId: result.id,
        orderNumber: result.orderNumber,
      });
    }
    await this.audit.log(
      this.audit.fromPrincipal(user, {
        action: 'OUTBOUND_ORDER_CREATED',
        resourceType: 'outbound_order',
        resourceId: result.id,
        companyId: result.companyId,
        newState: {
          status: result.status,
          lineCount: result.lines.length,
          requiresPacking: result.requiresPacking,
        },
      }),
    );
    return result;
    });
  }

  /** Rejects when summed line qty per product exceeds aggregate available stock. */
  private async assertSufficientStockForLines(
    companyId: string,
    lines: { productId: string; requestedQuantity: number }[],
    products: { id: string; sku: string }[],
  ): Promise<void> {
    const productIds = Array.from(new Set(lines.map((l) => l.productId)));
    const requestedByProduct = new Map<string, Prisma.Decimal>();
    for (const l of lines) {
      const cur = requestedByProduct.get(l.productId) ?? new Prisma.Decimal(0);
      requestedByProduct.set(
        l.productId,
        cur.plus(new Prisma.Decimal(l.requestedQuantity)),
      );
    }

    const availability = await this.prisma.currentStock.groupBy({
      by: ['productId'],
      where: {
        companyId,
        productId: { in: productIds },
        status: 'available',
      },
      _sum: { quantityAvailable: true },
    });
    const availMap = new Map<string, Prisma.Decimal>(
      availability.map((a) => [
        a.productId,
        a._sum.quantityAvailable ?? new Prisma.Decimal(0),
      ]),
    );

    const shortages: StockShortage[] = [];
    for (const [productId, requested] of requestedByProduct.entries()) {
      const available = availMap.get(productId) ?? new Prisma.Decimal(0);
      if (requested.greaterThan(available)) {
        shortages.push({
          productId,
          requested: requested.toString(),
          available: available.toString(),
        });
      }
    }
    if (shortages.length > 0) {
      const productById = new Map(products.map((p) => [p.id, p]));
      const summary = shortages
        .map((s) => {
          const p = productById.get(s.productId);
          const sku = p?.sku ?? s.productId;
          return `${sku}: ${s.available}`;
        })
        .join('; ');
      throw new InsufficientStockException(
        `Insufficient stock. Available: ${summary}`,
        shortages,
      );
    }
  }

  async list(user: AuthPrincipal, query: ListOutboundQueryDto & { statusIn?: OutboundOrderStatus[] }) {
    const where = await this.buildListWhere(user, query);

    const listInclude = {
      company: { select: { id: true, name: true, logoPath: true } },
      _count: { select: { lines: true } },
      ...(query.quickDirectedOnly
        ? {
            lines: {
              take: 1,
              orderBy: { lineNumber: 'asc' as const },
              include: {
                product: { select: { id: true, sku: true, name: true, barcode: true } },
              },
            },
          }
        : {}),
    } satisfies Prisma.OutboundOrderInclude;

    return withTenantRls(this.prisma, user, async (tx) => {
      const statusWhere = await this.buildListWhere(user, { ...query, status: undefined });
      // Status is read as text (see outbound-status-safe.ts): an unknown legacy value shows as draft.
      const [rawItems, total, statusCounts] = await Promise.all([
        tx.outboundOrder.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          select: { ...OUTBOUND_SCALARS_WITHOUT_STATUS, ...listInclude },
          take: query.limit,
          skip: query.offset,
        }),
        tx.outboundOrder.count({ where }),
        safeOutboundStatusCounts(tx, statusWhere),
      ]);
      const items = (await withSafeOutboundStatus(tx, rawItems as unknown as Array<{ id: string }>)) as unknown as Array<
        Prisma.OutboundOrderGetPayload<{ include: typeof listInclude }>
      >;
      const toMeasure = await this.unmeasuredSkusByOrder(tx, items);
      return {
        items: items.map((o) => ({
          ...o,
          needsMeasuring: toMeasure.get(o.id) ?? [],
          company: {
            id: o.company.id,
            name: o.company.name,
            logoUrl: toAvatarPublicUrl(o.company.logoPath),
          },
        })),
        total,
        limit: query.limit,
        offset: query.offset,
        statusCounts,
      };
    });
  }

  /**
   * D-139: for list rows still before approval and not made by an OMS order, the SKUs that are not
   * fully measured (one query for the page; same rule as outboundNeedsMeasuring).
   */
  private async unmeasuredSkusByOrder(
    tx: Prisma.TransactionClient,
    items: Array<{ id: string; status: string }>,
  ): Promise<Map<string, string[]>> {
    const ids = items.filter((o) => isOutboundBeforeApproval(o.status)).map((o) => o.id);
    const out = new Map<string, string[]>();
    if (!ids.length) return out;
    const lines = await tx.outboundOrderLine.findMany({
      where: { outboundOrderId: { in: ids }, order: { omsOrder: { is: null } }, product: MISSING_MEASUREMENT_WHERE },
      orderBy: [{ outboundOrderId: 'asc' }, { lineNumber: 'asc' }],
      select: { outboundOrderId: true, product: { select: { sku: true } } },
    });
    for (const l of lines) {
      const skus = out.get(l.outboundOrderId) ?? [];
      if (!skus.includes(l.product.sku)) skus.push(l.product.sku);
      out.set(l.outboundOrderId, skus);
    }
    return out;
  }

  private async buildListWhere(
    user: AuthPrincipal,
    query: ListOutboundQueryDto & { statusIn?: OutboundOrderStatus[] },
  ): Promise<Prisma.OutboundOrderWhereInput> {
    const baseAnd: Prisma.OutboundOrderWhereInput[] = [];
    const where: Prisma.OutboundOrderWhereInput = {};

    const companyId = readCompanyIdCatalogFilter(this.companyAccess, user, query.companyId);
    if (companyId) {
      where.companyId = companyId;
    }
    if (query.statusIn?.length) {
      where.status = { in: query.statusIn };
    } else if (query.status) {
      where.status = query.status;
    }

    if (query.orderSearch?.trim()) {
      const t = query.orderSearch.trim();
      const orParts: Prisma.OutboundOrderWhereInput[] = [
        { orderNumber: { contains: t, mode: 'insensitive' } },
        { company: { name: { contains: t, mode: 'insensitive' } } },
      ];
      if (FULL_UUID.test(t)) orParts.push({ id: t });
      baseAnd.push({ OR: orParts });
    }

    if (query.createdFrom || query.createdTo) {
      const createdAt: Prisma.DateTimeFilter = {};
      if (query.createdFrom) createdAt.gte = new Date(`${query.createdFrom}T00:00:00.000Z`);
      if (query.createdTo) createdAt.lte = new Date(`${query.createdTo}T23:59:59.999Z`);
      where.createdAt = createdAt;
    }

    if (query.warehouseId) {
      const scope = await outboundIdsVisibleForWarehouse(this.prisma, query.warehouseId, {
        ...(companyId ? { companyId } : {}),
      });
      baseAnd.push(scope);
    }

    if (query.quickDirectedOnly === true) {
      baseAnd.push({
        clientReference: { startsWith: QUICK_DIRECTED_OUTBOUND_REF_PREFIX },
      });
    } else if (query.quickDirectedOnly === false) {
      baseAnd.push({
        OR: [
          { clientReference: null },
          { NOT: { clientReference: { startsWith: QUICK_DIRECTED_OUTBOUND_REF_PREFIX } } },
        ],
      });
    }

    if (baseAnd.length > 0) where.AND = baseAnd;
    return where;
  }

  /** Same filters as list(), capped for CSV export (no pagination window). */
  async listForExport(
    user: AuthPrincipal,
    query: ListOutboundQueryDto,
    opts: { maxRows: number; ids?: string[] },
  ) {
    if (opts.ids?.length) {
      const unique = Array.from(new Set(opts.ids.map((id) => id.trim()).filter(Boolean)));
      const { limit: _l, offset: _o, ...queryNoPage } = query as typeof query & {
        limit?: number;
        offset?: number;
      };
      const baseWhere = await this.buildListWhere(user, queryNoPage as typeof query);
      const where = { ...baseWhere, id: { in: unique.slice(0, opts.maxRows) } };
      return withTenantRls(this.prisma, user, async (tx) => {
        const rows = await findExportRowsSafe(tx, {
          where,
          orderBy: { createdAt: 'desc' },
        });
        return {
          items: rows,
          total: rows.length,
          truncated: unique.length > rows.length,
        };
      });
    }
    const where = await this.buildListWhere(user, query);
    return withTenantRls(this.prisma, user, async (tx) => {
      const total = await tx.outboundOrder.count({ where });
      const rows = await findExportRowsSafe(tx, {
        where,
        orderBy: { createdAt: 'desc' },
        take: opts.maxRows,
      });
      return {
        items: rows,
        total,
        truncated: total > rows.length,
      };
    });
  }

  resolveImportCompanyId(user: AuthPrincipal, companyId?: string): string {
    return this.companyAccess.resolveWriteCompanyId(user, companyId);
  }

  async findByExternalReference(
    user: AuthPrincipal,
    companyId: string,
    externalReference: string,
  ) {
    this.companyAccess.assertCompanyAccess(user, companyId);
    return withTenantRls(this.prisma, user, async (tx) =>
      tx.outboundOrder.findFirst({
        where: {
          companyId,
          externalReference: { equals: externalReference, mode: 'insensitive' },
        },
        select: { id: true, orderNumber: true },
      }),
    );
  }

  async findByOrderNumber(user: AuthPrincipal, companyId: string, orderNumber: string) {
    this.companyAccess.assertCompanyAccess(user, companyId);
    return withTenantRls(this.prisma, user, async (tx) =>
      tx.outboundOrder.findFirst({
        where: {
          companyId,
          orderNumber: { equals: orderNumber.trim(), mode: 'insensitive' },
        },
        select: { id: true, orderNumber: true },
      }),
    );
  }

  async findProductsBySkus(companyId: string, skus: string[]) {
    const upper = skus.map((s) => s.trim().toUpperCase()).filter(Boolean);
    if (upper.length === 0) return [];
    return this.prisma.product.findMany({
      where: {
        companyId,
        OR: upper.map((sku) => ({ sku: { equals: sku, mode: 'insensitive' as const } })),
      },
      select: { id: true, sku: true, companyId: true, status: true, uom: true },
    });
  }

  /**
   * Reuse create-path business checks without writing (import validate phase).
   */
  async assertImportCreateReady(user: AuthPrincipal, dto: CreateOutboundOrderDto): Promise<void> {
    const companyId = this.companyAccess.resolveWriteCompanyId(user, dto.companyId);
    await this.billingAccess.assertOperationalBilling(companyId);

    const destination = dto.destinationAddress?.trim();
    if (!destination) {
      throw new BadRequestException('Destination address is required.');
    }

    assertCalendarDateNotBeforeToday(dto.requiredShipDate, 'Required ship date');

    const seenProductIds = new Set<string>();
    for (const l of dto.lines) {
      if (seenProductIds.has(l.productId)) {
        throw new BadRequestException(
          'Duplicate product lines are not allowed in a single order.',
        );
      }
      seenProductIds.add(l.productId);
    }

    const productIds = Array.from(new Set(dto.lines.map((l) => l.productId)));
    const products = await this.prisma.product.findMany({
      where: { id: { in: productIds } },
      select: {
        id: true,
        companyId: true,
        sku: true,
        status: true,
        uom: true,
        weightKg: true,
        lengthCm: true,
        widthCm: true,
        heightCm: true,
        volumeCbm: true,
      },
    });
    if (products.length !== productIds.length) {
      throw new NotFoundException('One or more products not found.');
    }
    const wrongCompany = products.find((p) => p.companyId !== companyId);
    if (wrongCompany) {
      throw new BadRequestException(
        'All line products must belong to the same company as the order.',
      );
    }
    for (const p of products) assertProductOrderableForOrders(p.status);
    // FIN-0011 / D-139: an unmeasured product is accepted here; the order waits at approval.
    const productById = new Map(products.map((p) => [p.id, p]));
    for (const l of dto.lines) {
      const p = productById.get(l.productId)!;
      assertDiscreteUomPositiveIntegerQuantity(p.uom, l.requestedQuantity, 'Requested quantity');
    }
    await this.assertSufficientStockForLines(companyId, dto.lines, products);
    const shippingMethod = dto.shippingMethod ?? null;
    const weightByProductId = new Map(
      products.map((p) => [p.id, p.weightKg?.toString() ?? null] as const),
    );
    const volumeByProductId = new Map(
      products.map((p) => [p.id, p.volumeCbm?.toString() ?? null] as const),
    );
    const lineQty = dto.lines.map((l) => ({
      productId: l.productId,
      requestedQuantity: l.requestedQuantity,
    }));
    const shippingFields = {
      shippingMethod,
      shippingProviderCode: dto.shippingProviderCode,
      shippingServiceId: dto.shippingServiceId,
      shippingHubId: dto.shippingHubId,
      shippingReceiverLat: dto.shippingReceiverLat,
      shippingReceiverLng: dto.shippingReceiverLng,
      shippingPackageType: dto.shippingPackageType,
      shippingContents: dto.shippingContents,
      shippingDeliveryType: dto.shippingDeliveryType,
      shippingPickupType: dto.shippingPickupType,
      shippingPayer: dto.shippingPayer,
      shippingWeightKg: resolveShippingWeightKg({
        method: shippingMethod,
        explicit: dto.shippingWeightKg,
        lines: lineQty,
        weightByProductId,
      }),
      shippingVolumeCbm: resolveShippingVolumeCbm({
        method: shippingMethod,
        explicit: dto.shippingVolumeCbm,
        lines: lineQty,
        volumeByProductId,
      }),
      shippingPhoneCountry: dto.shippingPhoneCountry,
    };
    assertShippingIntentReady(shippingFields);
  }

  async findById(id: string, user: AuthPrincipal) {
    return withTenantRls(this.prisma, user, async (tx) => {
      const order = await tx.outboundOrder.findUnique({
        where: { id },
        include: ORDER_INCLUDE,
      });
      if (!order) throw new NotFoundException('Outbound order not found.');
      this.companyAccess.validateResourceOwnership(user, order);
      // D-139: the products this order waits for the warehouse to measure ([] = none).
      return { ...order, needsMeasuring: outboundNeedsMeasuring(order) };
    });
  }

  /** Stage-gate load: enough for admin transitions, much cheaper than ORDER_INCLUDE. */
  private async findByIdForAdminStage(id: string, user: AuthPrincipal) {
    return withTenantRls(this.prisma, user, async (tx) => {
      const order = await tx.outboundOrder.findUnique({
        where: { id },
        include: ADMIN_STAGE_INCLUDE,
      });
      if (!order) throw new NotFoundException('Outbound order not found.');
      this.companyAccess.validateResourceOwnership(user, order);
      return order;
    });
  }

  /** Minimal fields for bulk continue-to-packing (no lines / carrier graph). */
  private async findByIdForAdminPicking(id: string, user: AuthPrincipal) {
    return withTenantRls(this.prisma, user, async (tx) => {
      const order = await tx.outboundOrder.findUnique({
        where: { id },
        select: {
          id: true,
          orderNumber: true,
          status: true,
          companyId: true,
          executionMode: true,
          executionPlan: true,
          requiresPacking: true,
        },
      });
      if (!order) throw new NotFoundException('Outbound order not found.');
      this.companyAccess.validateResourceOwnership(user, order);
      return order;
    });
  }

  private async loadOutboundStatusSummary(id: string, user: AuthPrincipal) {
    return withTenantRls(this.prisma, user, async (tx) => {
      const order = await tx.outboundOrder.findUnique({
        where: { id },
        select: { id: true, orderNumber: true, status: true, companyId: true },
      });
      if (!order) throw new NotFoundException('Outbound order not found.');
      this.companyAccess.validateResourceOwnership(user, order);
      return order;
    });
  }

  /** Whole units for pieces, boxes and the like (shared with the edit window). */
  assertLineQuantity(uom: ProductUom, quantity: number): void {
    assertDiscreteUomPositiveIntegerQuantity(uom, quantity, 'Quantity');
  }

  async updatePlan(user: AuthPrincipal, id: string, dto: UpdateOutboundPlanDto) {
    const order = await this.findById(id, user);
    const shippingOnly =
      hasShippingConfigPatch(dto) &&
      dto.executionMode === undefined &&
      dto.executionPlan === undefined &&
      dto.requiredShipDate === undefined &&
      dto.notes === undefined &&
      dto.destinationAddress === undefined &&
      dto.requiresPacking === undefined;

    if (!shippingOnly && !isOutboundConfirmable(order.status)) {
      throw new InvalidStateException(
        `Plan can only be updated while draft (current: ${order.status}).`,
      );
    }
    if (hasShippingConfigPatch(dto)) {
      assertShippingConfigUnlocked(order.status);
      // OMS-linked outbound inherits shipping from the OMS order (single shipment identity).
      if (order.omsOrder) {
        throw new BadRequestException(
          'Shipping for OMS-linked outbound orders is managed on the OMS order. Edit the OMS order instead.',
        );
      }
    }

    const weightByProductId = new Map(
      order.lines.map((l) => [l.productId, l.product?.weightKg?.toString() ?? null]),
    );
    const volumeByProductId = new Map(
      order.lines.map((l) => [
        l.productId,
        (l.product as { volumeCbm?: { toString(): string } | null } | null)?.volumeCbm?.toString() ??
          null,
      ]),
    );
    const nextMethod = dto.shippingMethod ?? order.shippingMethod;
    const lineQty = order.lines.map((l) => ({
      productId: l.productId,
      requestedQuantity: l.requestedQuantity.toString(),
    }));
    const shippingWeightKg = hasShippingConfigPatch(dto)
      ? resolveShippingWeightKg({
          method: nextMethod,
          explicit:
            dto.shippingWeightKg !== undefined
              ? dto.shippingWeightKg
              : order.shippingWeightKg?.toString(),
          lines: lineQty,
          weightByProductId,
        })
      : undefined;
    const shippingVolumeCbm = hasShippingConfigPatch(dto)
      ? resolveShippingVolumeCbm({
          method: nextMethod,
          explicit:
            dto.shippingVolumeCbm !== undefined
              ? dto.shippingVolumeCbm
              : (order as { shippingVolumeCbm?: { toString(): string } | null }).shippingVolumeCbm?.toString(),
          lines: lineQty,
          volumeByProductId,
        })
      : undefined;

    const shippingPatch = hasShippingConfigPatch(dto)
      ? {
          shippingMethod: dto.shippingMethod,
          shippingProviderCode: dto.shippingProviderCode,
          shippingServiceId: dto.shippingServiceId,
          shippingHubId: dto.shippingHubId,
          shippingReceiverLat: dto.shippingReceiverLat,
          shippingReceiverLng: dto.shippingReceiverLng,
          shippingPackageType: dto.shippingPackageType,
          shippingContents: dto.shippingContents,
          shippingDeliveryType: dto.shippingDeliveryType,
          shippingPickupType: dto.shippingPickupType,
          shippingPayer: dto.shippingPayer,
          shippingWeightKg:
            dto.shippingWeightKg !== undefined
              ? dto.shippingWeightKg
              : shippingWeightKg !== undefined
                ? shippingWeightKg
                : undefined,
          shippingVolumeCbm:
            dto.shippingVolumeCbm !== undefined
              ? dto.shippingVolumeCbm
              : shippingVolumeCbm !== undefined
                ? shippingVolumeCbm
                : undefined,
          shippingPhoneCountry: dto.shippingPhoneCountry,
        }
      : null;

    if (shippingPatch) {
      assertShippingIntentReady({
        shippingMethod: nextMethod,
        shippingProviderCode:
          dto.shippingProviderCode !== undefined
            ? dto.shippingProviderCode
            : order.shippingProviderCode,
      });
    }

    if (shippingOnly) {
      return withTenantRls(this.prisma, user, async (tx) => {
        const updated = await tx.outboundOrder.update({
          where: { id },
          data: shippingPrismaData(shippingPatch!),
          include: ORDER_INCLUDE,
        });
        this.realtime.emitOutboundOrderUpdated(updated.companyId, {
          orderId: updated.id,
          status: updated.status,
          reason: 'shipping_config_updated',
          listItem: adminOutboundListItem(updated),
        });
        return updated;
      });
    }

    const executionMode = normalizeExecutionMode(dto.executionMode ?? order.executionMode);
    let executionPlan: Prisma.InputJsonValue | undefined;
    if (dto.executionPlan !== undefined) {
      const parsed = parseOutboundExecutionPlan(dto.executionPlan);
      if (!parsed) throw new BadRequestException('Invalid executionPlan.');
      if (dto.requiresPacking !== undefined) parsed.requiresPacking = dto.requiresPacking;
      const used = new Set<string>();
      parsed.lines = parsed.lines.map((pl) => {
        let orderLineId = pl.orderLineId;
        if (!orderLineId || !order.lines.some((l) => l.id === orderLineId)) {
          const match = order.lines.find(
            (l) => l.productId === pl.productId && !used.has(l.id),
          );
          orderLineId = match?.id;
          if (match) used.add(match.id);
        } else {
          used.add(orderLineId);
        }
        return { ...pl, orderLineId };
      });
      parsed.planUpdatedAt = new Date().toISOString();
      if (executionMode === 'admin') assertOutboundAdminPlanComplete(parsed);
      executionPlan = parsed as unknown as Prisma.InputJsonValue;
    } else if (executionMode === 'admin') {
      const existing = parseOutboundExecutionPlan(order.executionPlan);
      if (!existing) throw new BadRequestException('Admin mode requires executionPlan.');
      assertOutboundAdminPlanComplete(existing);
    }

    if (dto.requiredShipDate) {
      assertCalendarDateNotBeforeToday(dto.requiredShipDate, 'Required ship date');
    }

    return withTenantRls(this.prisma, user, async (tx) => {
      const updated = await tx.outboundOrder.update({
        where: { id },
        data: {
          executionMode,
          ...(executionPlan !== undefined ? { executionPlan } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          ...(dto.destinationAddress !== undefined
            ? { destinationAddress: dto.destinationAddress }
            : {}),
          ...(dto.requiresPacking !== undefined ? { requiresPacking: dto.requiresPacking } : {}),
          ...(dto.requiredShipDate
            ? { requiredShipDate: new Date(dto.requiredShipDate) }
            : {}),
          ...(shippingPatch ? shippingPrismaData(shippingPatch) : {}),
        },
        include: ORDER_INCLUDE,
      });

      // Ensure soft-hold exists (and refresh warehouse scope when the plan warehouse changes).
      if (this.orderAllocation?.isEnabled() && updated.lines.length > 0) {
        const plan =
          parseOutboundExecutionPlan(updated.executionPlan) ??
          parseOutboundExecutionPlan(order.executionPlan);
        const previousPlan = parseOutboundExecutionPlan(order.executionPlan);
        const warehouseChanged =
          !!plan?.warehouseId &&
          plan.warehouseId !== (previousPlan?.warehouseId ?? undefined);
        const has = await this.orderAllocation.hasActiveReservations(tx, id);
        if (has && warehouseChanged) {
          await this.orderAllocation.releaseAllocation(tx, {
            outboundOrderId: id,
            companyId: updated.companyId,
            actorUserId: user.id,
          });
        }
        await this.orderAllocation.allocateOrder(tx, {
          outboundOrderId: id,
          companyId: updated.companyId,
          warehouseId: plan?.warehouseId,
          actorUserId: user.id,
          previousStatus: updated.status,
          lines: updated.lines.map((line) => ({
            outboundOrderLineId: line.id,
            productId: line.productId,
            requestedQty: line.requestedQuantity,
            specificLotId: line.specificLotId,
          })),
        });
      }

      return updated;
    });
  }

  /**
   * Auto-resolves default execution plan (warehouse, dispatch dock, packing location)
   * so OMS orders can be processed without mandatory manual configuration.
   */
  async ensureDefaultExecutionPlan(
    user: AuthPrincipal,
    orderId: string,
  ): Promise<OutboundExecutionPlan> {
    const order = await this.findById(orderId, user);
    const plan = parseOutboundExecutionPlan(order.executionPlan);
    const requiresPacking = outboundRequiresPacking({
      requiresPacking: order.requiresPacking,
      planRequiresPacking: plan?.requiresPacking,
    });

    let warehouseId = plan?.warehouseId?.trim();
    if (!warehouseId) {
      const wh = await this.prisma.warehouse.findFirst({
        where: { status: 'active' },
        orderBy: { createdAt: 'asc' },
      });
      warehouseId = wh?.id ?? '';
    }

    let dispatchDockId = plan?.dispatchDockId?.trim();
    if (!dispatchDockId && warehouseId) {
      const dock = await this.prisma.location.findFirst({
        where: {
          warehouseId,
          type: 'output',
          status: 'active',
        },
        orderBy: { sortOrder: 'asc' },
      });
      dispatchDockId = dock?.id;
    }

    let packingLocationId = plan?.packingLocationId?.trim();
    if (requiresPacking && !packingLocationId && warehouseId) {
      const packingLoc = await this.prisma.location.findFirst({
        where: {
          warehouseId,
          type: 'packing',
          status: 'active',
        },
        orderBy: { sortOrder: 'asc' },
      });
      packingLocationId = packingLoc?.id;
    }

    const completePlan: OutboundExecutionPlan = {
      warehouseId,
      dispatchDockId: dispatchDockId ?? '',
      ...(requiresPacking && packingLocationId ? { packingLocationId } : {}),
      requiresPacking,
      lines: order.lines.map((l) => ({
        productId: l.productId,
        expectedQty: Number(l.requestedQuantity),
      })),
      planUpdatedAt: new Date().toISOString(),
    };

    await this.updatePlan(user, orderId, {
      executionMode: 'admin',
      executionPlan: completePlan as unknown as Record<string, unknown>,
      requiresPacking,
    });

    return completePlan;
  }

  /**
   * Admin Approve — bootstrap only (Rule 1).
   * Forces TASK_ONLY_FLOWS safe path; never legacy deduct/ship.
   * Auto-resolves execution plan with warehouse defaults when not provided.
   */
  async approveAdmin(user: AuthPrincipal, orderId: string) {
    let order = await this.findById(orderId, user);
    if (!order.executionMode || normalizeExecutionMode(order.executionMode) !== 'admin') {
      await this.prisma.outboundOrder.update({
        where: { id: orderId },
        data: { executionMode: 'admin' },
      });
      order = await this.findById(orderId, user);
    }
    if (!taskOnlyFlows(this.config)) {
      throw new BadRequestException(
        'Admin Approve requires TASK_ONLY_FLOWS=true so approval cannot deduct inventory or ship.',
      );
    }
    let plan = parseOutboundExecutionPlan(order.executionPlan);
    const requiresPacking = outboundRequiresPacking({
      requiresPacking: order.requiresPacking,
      planRequiresPacking: plan?.requiresPacking,
    });
    assertOutboundAdminStageAction(order.status, 'approve', requiresPacking);
    if (
      !plan ||
      !plan.warehouseId?.trim() ||
      !plan.dispatchDockId?.trim() ||
      (requiresPacking && !plan.packingLocationId?.trim())
    ) {
      plan = await this.ensureDefaultExecutionPlan(user, orderId);
    }
    if (!plan) {
      throw new BadRequestException('Outbound execution plan could not be resolved.');
    }
    assertOutboundAdminPlanComplete(plan);

    // Safe reuse: task-only branch of confirmAndDeduct (no on-hand deduction).
    return this.confirmAndDeduct(user, orderId, { warehouseId: plan.warehouseId });
  }

  /** Bulk picking follow-up: spawn pack / shipping_details after deferred quiet picks. */
  async ensurePickingFollowups(user: AuthPrincipal, outboundOrderIds: string[]) {
    await this.tasks.ensureOutboundFollowupTasksAfterPicks(user, outboundOrderIds);
  }

  async completePickingAdmin(
    user: AuthPrincipal,
    orderId: string,
    opts?: OutboundAdminStageOptions,
  ) {
    const quiet = opts?.bulkQuiet === true;
    let order =
      quiet && opts?.prefetchedOrder?.id === orderId
        ? opts.prefetchedOrder
        : quiet
          ? await this.findByIdForAdminPicking(orderId, user)
          : await this.findById(orderId, user);
    if (quiet && opts?.prefetchedOrder?.id === orderId) {
      this.companyAccess.validateResourceOwnership(user, order);
    }
    if (
      isOutboundConfirmable(order.status) ||
      order.status === OutboundOrderStatus.confirmed ||
      order.status === OutboundOrderStatus.pending_stock
    ) {
      await this.approveAdmin(user, orderId);
      order = quiet
        ? await this.findByIdForAdminPicking(orderId, user)
        : await this.findById(orderId, user);
    }
    if (normalizeExecutionMode(order.executionMode) !== 'admin') {
      throw new BadRequestException('complete-picking requires executionMode=admin.');
    }
    const plan = parseOutboundExecutionPlan(order.executionPlan);
    const requiresPacking = outboundRequiresPacking({
      requiresPacking: order.requiresPacking,
      planRequiresPacking: plan?.requiresPacking,
    });
    assertOutboundAdminStageAction(order.status, 'complete_picking', requiresPacking);

    let pickId = quiet ? opts?.pickTaskId?.trim() || null : null;
    if (!pickId) {
      // Task already exists when order is in picking; avoid poll delay in bulk.
      const pickWaitOpts = quiet
        ? order.status === OutboundOrderStatus.picking
          ? { maxAttempts: 1, baseDelayMs: 0 }
          : { maxAttempts: 3, baseDelayMs: 20 }
        : undefined;
      const pick = await waitForOpenWarehouseTask(
        this.prisma,
        'outbound_order',
        orderId,
        WarehouseTaskType.pick,
        pickWaitOpts,
      );
      pickId = pick.id;
      if (!quiet) {
        try {
          let executionState: Prisma.JsonValue | null = pick.executionState ?? null;
          const started = await this.tasks.start(pick.id, user);
          const fromStart = (started as { executionState?: Prisma.JsonValue } | null)?.executionState;
          if (fromStart != null) executionState = fromStart;
          if (executionState == null) {
            const pickDetail = await this.prisma.warehouseTask.findUnique({
              where: { id: pick.id },
              select: { id: true, executionState: true },
            });
            if (!pickDetail) throw new NotFoundException('Pick task missing after start.');
            executionState = pickDetail.executionState;
          }
          await this.tasks.complete(pick.id, user, buildAdminPickCompleteBody(executionState));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          throw new BadRequestException(`Picking failed: ${msg}`);
        }
        const updated = await this.findById(orderId, user);
        this.realtime.emitOutboundOrderUpdated(updated.companyId, {
          orderId: updated.id,
          status: updated.status,
          reason: 'admin_complete_picking',
          listItem: adminOutboundListItem(updated),
        });
        return updated;
      }
    }

    try {
      // One transaction: reserve + apply pick + complete (avoids second lock/commit cycle).
      await this.tasks.adminQuietStartAndCompletePick(pickId, user, {
        deferOrchestration: opts?.deferOrchestration === true,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new BadRequestException(`Picking failed: ${msg}`);
    }

    // Avoid another full read: pick → packing (or shipping-method) is deterministic here.
    return {
      id: order.id,
      orderNumber: order.orderNumber,
      status: requiresPacking
        ? OutboundOrderStatus.packing
        : OutboundOrderStatus.waiting_for_shipping_method,
      companyId: order.companyId,
    };
  }

  async completePackingAdmin(
    user: AuthPrincipal,
    orderId: string,
    opts?: OutboundAdminStageOptions,
  ) {
    const quiet = opts?.bulkQuiet === true;
    const order = quiet
      ? await this.findByIdForAdminStage(orderId, user)
      : await this.findById(orderId, user);
    if (normalizeExecutionMode(order.executionMode) !== 'admin') {
      throw new BadRequestException('complete-packing requires executionMode=admin.');
    }
    const plan = parseOutboundExecutionPlan(order.executionPlan);
    const requiresPacking = outboundRequiresPacking({
      requiresPacking: order.requiresPacking,
      planRequiresPacking: plan?.requiresPacking,
    });
    assertOutboundAdminStageAction(order.status, 'complete_packing', requiresPacking);

    const pack = await waitForOpenWarehouseTask(
      this.prisma,
      'outbound_order',
      orderId,
      WarehouseTaskType.pack,
      quiet ? { maxAttempts: 4, baseDelayMs: 25 } : undefined,
    );
    try {
      await this.tasks.adminConfirm(
        pack.id,
        user,
        {
          task_type: 'pack',
          lines: order.lines.map((l) => ({
            outbound_order_line_id: l.id,
            packed_qty: String(l.pickedQuantity ?? l.requestedQuantity),
          })),
        },
        quiet ? { quiet: true } : undefined,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new BadRequestException(`Packing complete failed: ${msg}`);
    }

    if (quiet) {
      return this.loadOutboundStatusSummary(orderId, user);
    }
    const updated = await this.findById(orderId, user);
    this.realtime.emitOutboundOrderUpdated(updated.companyId, {
      orderId: updated.id,
      status: updated.status,
      reason: 'admin_complete_packing',
      listItem: adminOutboundListItem(updated),
    });
    return updated;
  }

  /**
   * Admin-owned stage gate (Manual vs Carrier).
   * Allowed for both executionMode=admin and executionMode=workers:
   * workers execute pick/pack/dispatch tasks; shipping-method selection stays with admin/manager roles.
   *
   * When choosing Carrier, optional shipping-details fields may be saved in the
   * same step (reviewed/edited form on the method stage before picking a carrier).
   */
  async selectShippingMethodAdmin(
    user: AuthPrincipal,
    orderId: string,
    body: UpdateShippingDetailsDto & {
      shippingMethod: string;
      shippingProviderCode?: string | null;
    },
  ): Promise<any> {
    const order = await this.findById(orderId, user);
    assertSameCurrency(body.currency, order.currency);
    if (
      order.status !== OutboundOrderStatus.waiting_for_shipping_method &&
      order.status !== ('waiting_for_shipping_method' as OutboundOrderStatus)
    ) {
      if (
        order.status === OutboundOrderStatus.waiting_for_shipping_details ||
        order.status === ('waiting_for_shipping_details' as OutboundOrderStatus)
      ) {
        return this.saveShippingDetails(user, orderId, body);
      }
      throw new BadRequestException(
        `Shipping method can only be selected at waiting_for_shipping_method (current: ${order.status}).`,
      );
    }
    const method = body.shippingMethod === 'carrier' ? ShippingMethod.carrier : ShippingMethod.manual;
    if (method === ShippingMethod.carrier && !body.shippingProviderCode?.trim()) {
      throw new BadRequestException('shippingProviderCode is required when selecting Carrier.');
    }
    if (method === ShippingMethod.carrier) {
      assertShippingIntentReady({
        shippingMethod: method,
        shippingProviderCode: body.shippingProviderCode,
      });
    }

    const resolvedCity = body.city?.trim() || order.city?.trim() || null;
    const resolvedDistrict = body.district?.trim() || order.district?.trim() || null;
    const resolvedAddressLine1 =
      body.addressLine1?.trim() || order.addressLine1?.trim() || null;
    const resolvedBabelNeighbourhoodId =
      method === ShippingMethod.carrier && this.shipping
        ? await this.shipping.resolveBabelNeighbourhoodId({
            existingId:
              body.babelNeighbourhoodId ??
              order.babelNeighbourhoodId ??
              order.omsOrder?.babelNeighbourhoodId,
            governorate: resolvedCity,
            cityRegion: resolvedDistrict,
            townNeighborhood: resolvedAddressLine1,
          })
        : body.babelNeighbourhoodId ?? null;
    const resolvedCoords =
      method === ShippingMethod.carrier && this.shipping
        ? this.shipping.resolveReceiverCoordinatesFromAddress({
            governorate: resolvedCity,
            cityRegion: resolvedDistrict,
            townNeighborhood: resolvedAddressLine1,
          })
        : null;

    await withTenantRls(this.prisma, user, async (tx) => {
      await tx.outboundOrder.update({
        where: { id: orderId },
        data: {
          ...shippingPrismaData({
            shippingMethod: method,
            shippingProviderCode:
              method === ShippingMethod.carrier ? body.shippingProviderCode : null,
            shippingServiceId:
              method === ShippingMethod.carrier ? body.shippingServiceId : null,
            shippingHubId:
              method === ShippingMethod.carrier ? body.shippingHubId : null,
            shippingReceiverLat:
              resolvedCoords?.lat ?? body.shippingReceiverLat ?? null,
            shippingReceiverLng:
              resolvedCoords?.lng ?? body.shippingReceiverLng ?? null,
            shippingPackageType: body.shippingPackageType,
            shippingContents: body.shippingContents,
            shippingDeliveryType: body.shippingDeliveryType,
            shippingPickupType: body.shippingPickupType,
            shippingPayer: body.shippingPayer,
            shippingWeightKg: body.shippingWeightKg,
            shippingVolumeCbm: body.shippingVolumeCbm,
            shippingPhoneCountry: body.shippingPhoneCountry,
            babelNeighbourhoodId:
              resolvedBabelNeighbourhoodId ?? body.babelNeighbourhoodId ?? null,
          }),
          ...(body.city !== undefined ? { city: body.city?.trim() || null } : {}),
          ...(body.district !== undefined ? { district: body.district?.trim() || null } : {}),
          ...(body.addressLine1 !== undefined
            ? { addressLine1: body.addressLine1?.trim() || null }
            : {}),
          ...(body.addressLine2 !== undefined
            ? { addressLine2: body.addressLine2?.trim() || null }
            : {}),
          ...(body.shippingPackages !== undefined
            ? { shippingPackages: shippingPackagesPrisma(body.shippingPackages) }
            : {}),
          status: OutboundOrderStatus.waiting_for_shipping_details,
        },
      });
      if (order.omsOrder?.id) {
        const nextCity = body.city !== undefined ? body.city?.trim() || null : undefined;
        const nextDistrict = body.district !== undefined ? body.district?.trim() || null : undefined;
        const nextAddressLine1 = body.addressLine1 !== undefined ? body.addressLine1?.trim() || null : undefined;
        const nextAddressLine2 = body.addressLine2 !== undefined ? body.addressLine2?.trim() || null : undefined;
        const effectiveCity = nextCity !== undefined ? nextCity : order.omsOrder.city;
        const effectiveDistrict = nextDistrict !== undefined ? nextDistrict : order.omsOrder.district;
        const effectiveLine1 = nextAddressLine1 !== undefined ? nextAddressLine1 : order.omsOrder.addressLine1;
        const effectiveLine2 = nextAddressLine2 !== undefined ? nextAddressLine2 : order.omsOrder.addressLine2;
        const nextDestination = composeDestinationAddress({
          destinationAddress: order.omsOrder.destinationAddress,
          city: effectiveCity ?? undefined,
          district: effectiveDistrict ?? undefined,
          addressLine1: effectiveLine1 ?? undefined,
          addressLine2: effectiveLine2 ?? undefined,
        });

        await tx.omsOrder.update({
          where: { id: order.omsOrder.id },
          data: {
            ...(body.shippingPayer ? { shippingPayer: body.shippingPayer } : {}),
            ...(nextCity !== undefined ? { city: nextCity } : {}),
            ...(nextDistrict !== undefined ? { district: nextDistrict } : {}),
            ...(nextAddressLine1 !== undefined ? { addressLine1: nextAddressLine1 } : {}),
            ...(nextAddressLine2 !== undefined ? { addressLine2: nextAddressLine2 } : {}),
            ...(nextDestination ? { destinationAddress: nextDestination } : {}),
          },
        });
      }
      await this.omsSync?.syncFromOutbound(tx, orderId);
    });

    const updated = await this.findById(orderId, user);
    this.realtime.emitOutboundOrderUpdated(updated.companyId, {
      orderId: updated.id,
      status: updated.status,
      reason: 'admin_select_shipping_method',
      listItem: adminOutboundListItem(updated),
    });
    return updated;
  }

  /**
   * Save draft shipping details while Waiting for Shipping Details.
   * Does NOT call the carrier API.
   */
  async saveShippingDetails(
    user: AuthPrincipal,
    orderId: string,
    dto: UpdateShippingDetailsDto,
  ): Promise<any> {
    const order = await this.findById(orderId, user);
    // D-163: they never change the currency of the order either.
    assertSameCurrency(dto.currency, order.currency);
    assertWholeLiraAmount(storedCurrency(order.currency), 'codAmount', dto.codAmount);
    // D-159: a prepaid order has no COD; the shipping details never write one.
    const prepaid = effectivePaymentMethod(order.omsOrder, order) === 'PREPAID';
    if (dto.codCollectionCurrency && !prepaid) assertCollectionChoice(order.omsOrder?.currency ?? order.currency);
    if (order.status !== OutboundOrderStatus.waiting_for_shipping_details) {
      if (
        order.status === OutboundOrderStatus.waiting_for_shipping_method ||
        order.status === ('waiting_for_shipping_method' as OutboundOrderStatus)
      ) {
        return this.selectShippingMethodAdmin(user, orderId, {
          ...dto,
          shippingMethod: dto.shippingMethod ?? ShippingMethod.carrier,
        });
      }
      throw new BadRequestException(
        `Shipping details can only be saved while waiting_for_shipping_details (current: ${order.status}).`,
      );
    }

    // D-138: a shipment superseded by "Rollback to Ready to Ship" is history, not the current assignment.
    const createdShipment = currentCreatedShipment(order.carrierShipments);
    if (createdShipment) {
      const nextMethod = dto.shippingMethod ?? order.shippingMethod;
      const nextProvider = (dto.shippingProviderCode ?? order.shippingProviderCode)?.trim() || null;
      const currentProvider = order.shippingProviderCode?.trim() || null;
      const changingCarrier =
        nextMethod !== order.shippingMethod ||
        (nextMethod === ShippingMethod.carrier && nextProvider !== currentProvider);
      if (!changingCarrier) {
        throw new BadRequestException(
          'This shipment stays with the current carrier until you choose another company or Manual Shipping. Confirm Shipping locks the assignment.',
        );
      }
      await this.supersedeUnconfirmedShipments(user, orderId);
    }

    const updated = await withTenantRls(this.prisma, user, async (tx) => {
      const lineQty = order.lines.map((l) => ({
        productId: l.productId,
        requestedQuantity: l.requestedQuantity.toString(),
      }));
      const weightByProductId = new Map(
        order.lines.map((l) => [l.productId, l.product?.weightKg?.toString() ?? null]),
      );
      const volumeByProductId = new Map(
        order.lines.map((l) => [
          l.productId,
          (l.product as { volumeCbm?: { toString(): string } | null } | null)?.volumeCbm?.toString() ??
            null,
        ]),
      );

      // Prefer explicit draft values; otherwise prefill from product × qty once.
      const resolvedWeight =
        dto.shippingWeightKg !== undefined && dto.shippingWeightKg !== null
          ? dto.shippingWeightKg
          : order.shippingWeightKg != null
            ? Number(order.shippingWeightKg)
            : calculateOrderWeight(lineQty, weightByProductId);
      const resolvedVolume =
        dto.shippingVolumeCbm !== undefined && dto.shippingVolumeCbm !== null
          ? dto.shippingVolumeCbm
          : (order as { shippingVolumeCbm?: { toString(): string } | null }).shippingVolumeCbm !=
              null
            ? Number(
                (order as { shippingVolumeCbm?: { toString(): string } | null }).shippingVolumeCbm,
              )
            : calculateOrderVolume(lineQty, volumeByProductId);

      if (dto.shippingMethod === ShippingMethod.carrier) {
        assertShippingIntentReady({
          shippingMethod: dto.shippingMethod,
          shippingProviderCode: dto.shippingProviderCode,
        });
      }

      const saveCity = dto.city?.trim() || order.city?.trim() || null;
      const saveDistrict = dto.district?.trim() || order.district?.trim() || null;
      const saveAddressLine1 =
        dto.addressLine1?.trim() || order.addressLine1?.trim() || null;
      const saveBabelNeighbourhoodId =
        (order.shippingMethod ?? dto.shippingMethod) === ShippingMethod.carrier && this.shipping
          ? await this.shipping.resolveBabelNeighbourhoodId({
              existingId:
                dto.babelNeighbourhoodId ??
                order.babelNeighbourhoodId ??
                order.omsOrder?.babelNeighbourhoodId,
              governorate: saveCity,
              cityRegion: saveDistrict,
              townNeighborhood: saveAddressLine1,
            })
          : dto.babelNeighbourhoodId ?? null;
      const saveCoords =
        (order.shippingMethod ?? dto.shippingMethod) === ShippingMethod.carrier && this.shipping
          ? this.shipping.resolveReceiverCoordinatesFromAddress({
              governorate: saveCity,
              cityRegion: saveDistrict,
              townNeighborhood: saveAddressLine1,
            })
          : null;

      const saveAddressLine2 =
        dto.addressLine2 !== undefined ? dto.addressLine2?.trim() || null : order.addressLine2?.trim() || null;
      const resolvedDestination =
        dto.destinationAddress?.trim() ||
        composeDestinationAddress({
          destinationAddress: order.destinationAddress,
          city: saveCity ?? undefined,
          district: saveDistrict ?? undefined,
          addressLine1: saveAddressLine1 ?? undefined,
          addressLine2: saveAddressLine2 ?? undefined,
        }) ||
        order.destinationAddress;

      const row = await tx.outboundOrder.update({
        where: { id: orderId },
        data: {
          ...shippingPrismaData({
            shippingMethod: dto.shippingMethod,
            shippingProviderCode: dto.shippingProviderCode,
            shippingServiceId: dto.shippingServiceId,
            shippingHubId: dto.shippingHubId,
            shippingReceiverLat:
              saveCoords?.lat ?? dto.shippingReceiverLat ?? null,
            shippingReceiverLng:
              saveCoords?.lng ?? dto.shippingReceiverLng ?? null,
            shippingPackageType: dto.shippingPackageType,
            shippingContents: dto.shippingContents,
            shippingDeliveryType: dto.shippingDeliveryType,
            shippingPickupType: dto.shippingPickupType,
            shippingPayer: dto.shippingPayer,
            shippingWeightKg:
              dto.shippingWeightKg !== undefined ? dto.shippingWeightKg : resolvedWeight,
            shippingVolumeCbm:
              dto.shippingVolumeCbm !== undefined ? dto.shippingVolumeCbm : resolvedVolume,
            shippingPhoneCountry: dto.shippingPhoneCountry,
            babelNeighbourhoodId:
              saveBabelNeighbourhoodId ?? dto.babelNeighbourhoodId ?? null,
          }),
          ...(dto.recipientName !== undefined ? { recipientName: dto.recipientName?.trim() || null } : {}),
          ...(dto.recipientPhone !== undefined ? { recipientPhone: dto.recipientPhone?.trim() || null } : {}),
          ...(resolvedDestination ? { destinationAddress: resolvedDestination } : {}),
          ...(dto.carrier !== undefined ? { carrier: dto.carrier } : {}),
          ...(dto.trackingNumber !== undefined ? { trackingNumber: dto.trackingNumber } : {}),
          ...(dto.city !== undefined ? { city: dto.city?.trim() || null } : {}),
          ...(dto.district !== undefined ? { district: dto.district?.trim() || null } : {}),
          ...(dto.addressLine1 !== undefined
            ? { addressLine1: dto.addressLine1?.trim() || null }
            : {}),
          ...(dto.addressLine2 !== undefined
            ? { addressLine2: dto.addressLine2?.trim() || null }
            : {}),
          ...(!prepaid && dto.codAmount != null
            ? { codAmount: new Prisma.Decimal(dto.codAmount) }
            : {}),
          ...(dto.shippingPackages !== undefined
            ? { shippingPackages: shippingPackagesPrisma(dto.shippingPackages) }
            : {}),
          ...(dto.shippingQuotedPrice !== undefined
            ? {
                shippingQuotedPrice:
                  dto.shippingQuotedPrice != null && Number.isFinite(Number(dto.shippingQuotedPrice))
                    ? new Prisma.Decimal(dto.shippingQuotedPrice)
                    : null,
              }
            : {}),
          ...(dto.shippingQuotedCurrency !== undefined
            ? {
                shippingQuotedCurrency: dto.shippingQuotedCurrency?.trim().toUpperCase() || null,
              }
            : {}),
        },
        include: ORDER_INCLUDE,
      });

      // Clear stale carrier-send failures once shipping details are corrected/saved.
      // This prevents the UI from continuing to show an old "phone missing" error
      // when the admin has already fixed recipient data.
      if (order.omsOrder?.id) {
        const nextOmsCity = dto.city !== undefined ? dto.city?.trim() || null : undefined;
        const nextOmsDistrict = dto.district !== undefined ? dto.district?.trim() || null : undefined;
        const nextOmsAddressLine1 = dto.addressLine1 !== undefined ? dto.addressLine1?.trim() || null : undefined;
        const nextOmsAddressLine2 = dto.addressLine2 !== undefined ? dto.addressLine2?.trim() || null : undefined;
        const effectiveOmsCity = nextOmsCity !== undefined ? nextOmsCity : order.omsOrder.city;
        const effectiveOmsDistrict = nextOmsDistrict !== undefined ? nextOmsDistrict : order.omsOrder.district;
        const effectiveOmsLine1 = nextOmsAddressLine1 !== undefined ? nextOmsAddressLine1 : order.omsOrder.addressLine1;
        const effectiveOmsLine2 = nextOmsAddressLine2 !== undefined ? nextOmsAddressLine2 : order.omsOrder.addressLine2;
        const nextOmsDestination = composeDestinationAddress({
          destinationAddress: order.omsOrder.destinationAddress,
          city: effectiveOmsCity ?? undefined,
          district: effectiveOmsDistrict ?? undefined,
          addressLine1: effectiveOmsLine1 ?? undefined,
          addressLine2: effectiveOmsLine2 ?? undefined,
        });

        await tx.omsOrder.update({
          where: { id: order.omsOrder.id },
          data: {
            ...(dto.shippingPayer ? { shippingPayer: dto.shippingPayer } : {}),
            ...(!prepaid && dto.codAmount != null
              ? { codAmount: new Prisma.Decimal(dto.codAmount) }
              : {}),
            ...(nextOmsCity !== undefined ? { city: nextOmsCity } : {}),
            ...(nextOmsDistrict !== undefined ? { district: nextOmsDistrict } : {}),
            ...(nextOmsAddressLine1 !== undefined ? { addressLine1: nextOmsAddressLine1 } : {}),
            ...(nextOmsAddressLine2 !== undefined ? { addressLine2: nextOmsAddressLine2 } : {}),
            ...(nextOmsDestination ? { destinationAddress: nextOmsDestination } : {}),
            ...(dto.recipientName !== undefined ? { recipientName: dto.recipientName?.trim() || null } : {}),
            ...(dto.recipientPhone !== undefined ? { recipientPhone: dto.recipientPhone?.trim() || null } : {}),
          },
        });
      }

      const failedRows = await tx.carrierShipment.findMany({
        where: { outboundOrderId: orderId, status: CarrierShipmentStatus.failed },
        select: { id: true, rawResultMeta: true },
      });
      const clearableIds = failedRows
        .filter((row) => {
          const category = (row.rawResultMeta as { shippingError?: { category?: string } } | null)
            ?.shippingError?.category;
          return category !== 'ambiguous';
        })
        .map((row) => row.id);
      if (clearableIds.length > 0) {
        await tx.carrierShipment.deleteMany({ where: { id: { in: clearableIds } } });
      }

      if (this.omsEvents && order.omsOrder) {
        await this.omsEvents.record(tx, {
          omsOrderId: order.omsOrder.id,
          outboundOrderId: row.id,
          companyId: row.companyId,
          eventType: 'shipping.details.saved',
          createdBy: user.id,
        });
      }
      await this.omsSync?.syncFromOutbound(tx, orderId, user.id);
      return row;
    });

    if (dto.codCollectionCurrency === null && this.shipping) {
      await this.shipping.clearCodCollection(orderId);
    } else if (dto.codCollectionCurrency && this.shipping) {
      await this.shipping.saveCodCollection(orderId, dto.codCollectionCurrency);
    }

    this.realtime.emitOutboundOrderUpdated(updated.companyId, {
      orderId: updated.id,
      status: updated.status,
      reason: 'shipping_details_saved',
      listItem: adminOutboundListItem(updated),
    });
    return updated;
  }

  /**
   * Before Confirm Shipping, a created carrier shipment can be replaced.
   * None of the provider adapters expose a cancellation API, so the previous
   * AWB is kept on a shipment event and the live shipment is retired.
   */
  private async supersedeUnconfirmedShipments(user: AuthPrincipal, orderId: string): Promise<void> {
    await withTenantRls(this.prisma, user, async (tx) => {
      const shipments = await tx.carrierShipment.findMany({
        where: { outboundOrderId: orderId, status: CarrierShipmentStatus.created },
      });
      for (const shipment of shipments) {
        await tx.carrierShipmentEvent.create({
          data: {
            carrierShipmentId: shipment.id,
            providerCode: shipment.providerCode,
            awb: shipment.externalAwb,
            eventType: 'shipment.superseded_before_confirm',
            normalizedStatus: 'cancelled',
            status: 'processed',
            payloadHash: `${shipment.id}:${shipment.updatedAt.toISOString()}`,
            payload: {
              providerCode: shipment.providerCode,
              externalAwb: shipment.externalAwb,
              trackingNumber: shipment.trackingNumber,
              reason:
                'Replaced before shipping confirmation. The carrier adapter does not support cancellation, so the previous AWB is retained here.',
            },
            processedAt: new Date(),
          },
        });
        await tx.carrierShipment.update({
          where: { id: shipment.id },
          data: {
            status: CarrierShipmentStatus.failed,
            supersededAt: shipment.supersededAt ?? new Date(),
            lastErrorSafe:
              'Superseded before confirmation. Previous AWB is kept in shipment events. Provider cancellation is not available.',
            nextPollAt: null,
          },
        });
      }
      const outbound = await tx.outboundOrder.update({
        where: { id: orderId },
        data: { trackingNumber: null, carrier: null },
        select: { omsOrder: { select: { id: true } } },
      });
      if (outbound.omsOrder) {
        await tx.omsOrder.update({
          where: { id: outbound.omsOrder.id },
          data: { trackingNumber: null, carrier: null },
        });
      }
    });
  }

  /**
   * Explicit Send Shipment — calls carrier adapter. Status stays waiting_for_shipping_details.
   */
  async sendShippingDetails(
    user: AuthPrincipal,
    orderId: string,
    body?: {
      quoteFingerprint?: {
        providerCode: string;
        serviceId: string;
        currency: string;
        amount: number;
        deliveryType: string;
        packageType: string;
        weightKg: number;
        destinationKey: string;
        partsKey?: string;
        hubId?: string;
        quotedAt: string;
        expiresAt: string;
      } | null;
      acknowledgeNoExternalShipment?: boolean;
    },
  ) {
    let order = await this.findById(orderId, user);
    if (order.status !== OutboundOrderStatus.waiting_for_shipping_details) {
      throw new BadRequestException(
        `Send Shipment is only available while waiting_for_shipping_details (current: ${order.status}).`,
      );
    }
    if (order.shippingMethod !== ShippingMethod.carrier) {
      throw new BadRequestException(
        'Send Shipment is only for carrier shipping. Use Mark Shipping Details Complete for manual.',
      );
    }
    if (!this.shipping) {
      throw new BadRequestException('Shipping service is unavailable.');
    }

    const babelNeighbourhoodId = await this.shipping.resolveBabelNeighbourhoodId({
      existingId:
        order.babelNeighbourhoodId ?? order.omsOrder?.babelNeighbourhoodId ?? null,
      governorate: order.city,
      cityRegion: order.district,
      townNeighborhood: order.addressLine1,
    });
    const resolvedCoords = this.shipping.resolveReceiverCoordinatesFromAddress({
      governorate: order.city,
      cityRegion: order.district,
      townNeighborhood: order.addressLine1,
    });

    assertCarrierShippingReady({
      shippingMethod: order.shippingMethod,
      shippingProviderCode: order.shippingProviderCode,
      shippingReceiverLat:
        resolvedCoords?.lat ??
        (order.shippingReceiverLat != null ? Number(order.shippingReceiverLat) : null),
      shippingReceiverLng:
        resolvedCoords?.lng ??
        (order.shippingReceiverLng != null ? Number(order.shippingReceiverLng) : null),
      shippingPackageType: order.shippingPackageType,
      shippingContents: order.shippingContents,
      shippingDeliveryType: order.shippingDeliveryType,
      shippingPickupType: order.shippingPickupType,
      shippingPayer: order.shippingPayer,
      shippingWeightKg: order.shippingWeightKg?.toString() ?? null,
      babelNeighbourhoodId,
    });

    if (babelNeighbourhoodId != null || resolvedCoords) {
      await this.prisma.outboundOrder.update({
        where: { id: orderId },
        data: {
          ...(babelNeighbourhoodId != null ? { babelNeighbourhoodId } : {}),
          ...(resolvedCoords
            ? {
                shippingReceiverLat: resolvedCoords.lat,
                shippingReceiverLng: resolvedCoords.lng,
              }
            : {}),
        },
      });
    }

    // Persist the live quote used for send so adapters (Sila COD+receiver fold) see the fee.
    if (
      body?.quoteFingerprint?.amount != null &&
      Number.isFinite(Number(body.quoteFingerprint.amount))
    ) {
      await this.prisma.outboundOrder.update({
        where: { id: orderId },
        data: {
          shippingQuotedPrice: new Prisma.Decimal(body.quoteFingerprint.amount),
          shippingQuotedCurrency: body.quoteFingerprint.currency?.trim() || null,
        },
      });
      order = await this.findById(orderId, user);
    }

    await this.shipping.assertLiveCarrierSelection({
      fields: {
        shippingMethod: order.shippingMethod,
        shippingProviderCode: order.shippingProviderCode,
        shippingHubId: order.shippingHubId,
        shippingReceiverLat:
          resolvedCoords?.lat ??
          (order.shippingReceiverLat != null ? Number(order.shippingReceiverLat) : null),
        shippingReceiverLng:
          resolvedCoords?.lng ??
          (order.shippingReceiverLng != null ? Number(order.shippingReceiverLng) : null),
        shippingPackageType: order.shippingPackageType,
        shippingDeliveryType: order.shippingDeliveryType,
        shippingPickupType: order.shippingPickupType,
        shippingPayer: order.shippingPayer,
        shippingWeightKg: order.shippingWeightKg?.toString() ?? null,
        shippingVolumeCbm: order.shippingVolumeCbm?.toString() ?? null,
        babelNeighbourhoodId,
      },
      codAmount: Number(order.omsOrder?.codAmount ?? order.codAmount ?? 0),
      collectionCurrency:
        order.codCollectionCurrency ??
        order.currency ??
        order.omsOrder?.currency,
      governorate: order.city,
      city: order.district,
      neighborhood: order.addressLine1,
      requireQuote: true,
      quoteFingerprint: body?.quoteFingerprint
        ? {
            ...body.quoteFingerprint,
            partsKey: body.quoteFingerprint.partsKey ?? '',
            hubId: body.quoteFingerprint.hubId ?? '',
          }
        : null,
      shippingServiceId: order.shippingServiceId,
      quotedAmount: body?.quoteFingerprint?.amount ?? null,
      quotedCurrency: body?.quoteFingerprint?.currency ?? order.shippingQuotedCurrency ?? null,
      partsKey: body?.quoteFingerprint?.partsKey ?? null,
    });

    // Idempotent: ensureShipmentForOutbound claims pending / skips if already created.
    await this.shipping.ensureShipmentForOutbound(orderId, {
      acknowledgeNoExternalShipment: body?.acknowledgeNoExternalShipment === true,
    });

    const updated = await this.findById(orderId, user);
    const latest = updated.carrierShipments?.[0];
    if (latest?.status === CarrierShipmentStatus.failed) {
      const shippingError = (
        latest.rawResultMeta as { shippingError?: ShippingFailure } | null
      )?.shippingError;
      if (shippingError?.code) {
        throw new BadRequestException({
          message: shippingError.message || latest.lastErrorSafe?.trim() || 'Carrier shipment submission failed.',
          code: shippingError.code,
          fields: shippingFailureFields(shippingError),
        });
      }
      throw new BadRequestException(
        latest.lastErrorSafe?.trim() || 'Carrier shipment submission failed.',
      );
    }
    if (latest?.status !== CarrierShipmentStatus.created) {
      throw new BadRequestException('Carrier shipment was not created. Check provider connection and retry.');
    }

    this.realtime.emitOutboundOrderUpdated(updated.companyId, {
      orderId: updated.id,
      status: updated.status,
      reason: 'shipping_shipment_sent',
      listItem: adminOutboundListItem(updated),
    });
    return updated;
  }

  /**
   * Mark Shipping Details Complete → ready_to_ship (Waiting for Dispatch) + enqueue dispatch.
   */
  async completeShippingDetailsAdmin(
    user: AuthPrincipal,
    orderId: string,
    opts?: OutboundAdminStageOptions,
  ) {
    const quiet = opts?.bulkQuiet === true;
    let order = quiet
      ? await this.findByIdForAdminStage(orderId, user)
      : await this.findById(orderId, user);
    if (manualShippingConfirmNeedsMethodStep(order.status, order.shippingMethod)) {
      await this.selectShippingMethodAdmin(user, orderId, {
        shippingMethod: ShippingMethod.manual,
      });
      order = quiet
        ? await this.findByIdForAdminStage(orderId, user)
        : await this.findById(orderId, user);
    }
    const plan = parseOutboundExecutionPlan(order.executionPlan);
    const requiresPacking = outboundRequiresPacking({
      requiresPacking: order.requiresPacking,
      planRequiresPacking: plan?.requiresPacking,
    });
    assertOutboundAdminStageAction(order.status, 'complete_shipping_details', requiresPacking);

    if (order.shippingMethod === ShippingMethod.carrier) {
      // D-138: after a re-ship rollback the old (superseded) shipment never counts as sent.
      const created = currentCreatedShipment(order.carrierShipments);
      if (!created) {
        throw new BadRequestException(
          'Send Shipment successfully before marking Shipping Details as Complete.',
        );
      }
    }

    const updated = await withTenantRls(this.prisma, user, async (tx) => {
      const row = await tx.outboundOrder.update({
        where: { id: orderId },
        data: { status: OutboundOrderStatus.ready_to_ship },
        include: quiet
          ? {
              omsOrder: { select: { id: true } },
            }
          : ORDER_INCLUDE,
      });

      await this.omsSync?.syncFromOutbound(tx, orderId, user.id);

      // Complete open shipping_details task if present.
      const openTask = await tx.warehouseTask.findFirst({
          where: {
          taskType: WarehouseTaskType.shipping_details,
            status: {
              in: [
                WarehouseTaskStatus.pending,
                WarehouseTaskStatus.assigned,
                WarehouseTaskStatus.in_progress,
              ],
            },
          workflowInstance: {
            referenceType: 'outbound_order',
            referenceId: orderId,
          },
          },
          orderBy: { createdAt: 'desc' },
        });
      if (openTask) {
        await tx.warehouseTask.update({
          where: { id: openTask.id },
          data: {
            status: WarehouseTaskStatus.completed,
            completedAt: new Date(),
            completedById: user.id,
          },
        });
        if (openTask.workflowInstanceId && this.orchestration) {
          await this.orchestration.enqueueDispatchTaskIfNeeded(
            tx,
            openTask.workflowInstanceId,
            orderId,
          );
        }
      } else if (this.orchestration) {
        const wf = await tx.workflowInstance.findFirst({
          where: { referenceType: 'outbound_order', referenceId: orderId },
          orderBy: { createdAt: 'desc' },
        });
        if (wf) {
          await this.orchestration.enqueueDispatchTaskIfNeeded(tx, wf.id, orderId);
        }
      }

      if (this.omsEvents && row.omsOrder) {
        await this.omsEvents.record(tx, {
          omsOrderId: row.omsOrder.id,
          outboundOrderId: row.id,
          companyId: row.companyId,
          eventType: 'shipping.details.completed',
          createdBy: user.id,
        });
      }

      return row;
    });

    if (quiet) {
      return {
        id: updated.id,
        orderNumber: updated.orderNumber,
        status: updated.status,
        companyId: updated.companyId,
      };
    }

    this.realtime.emitOutboundOrderUpdated(updated.companyId, {
      orderId: updated.id,
      status: updated.status,
      reason: 'admin_complete_shipping_details',
      listItem: adminOutboundListItem(updated),
    });
    return updated;
  }

  async completeDispatchAdmin(
    user: AuthPrincipal,
    orderId: string,
    opts?: OutboundAdminStageOptions,
  ) {
    const quiet = opts?.bulkQuiet === true;
    const order = quiet
      ? await this.findByIdForAdminStage(orderId, user)
      : await this.findById(orderId, user);
    if (normalizeExecutionMode(order.executionMode) !== 'admin') {
      throw new BadRequestException('complete-dispatch requires executionMode=admin.');
    }
    const plan = parseOutboundExecutionPlan(order.executionPlan);
    const requiresPacking = outboundRequiresPacking({
      requiresPacking: order.requiresPacking,
      planRequiresPacking: plan?.requiresPacking,
    });
    assertOutboundAdminStageAction(order.status, 'complete_dispatch', requiresPacking);

    const dispatch = await waitForOpenWarehouseTask(
      this.prisma,
      'outbound_order',
      orderId,
      WarehouseTaskType.dispatch,
      quiet ? { maxAttempts: 4, baseDelayMs: 25 } : undefined,
    );
    try {
      await this.tasks.adminConfirm(
        dispatch.id,
        user,
        {
          task_type: 'dispatch',
          lines: order.lines.map((l) => ({
            outbound_order_line_id: l.id,
            ship_qty: String(l.pickedQuantity ?? l.requestedQuantity),
          })),
        },
        quiet ? { quiet: true } : undefined,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new BadRequestException(`Dispatch complete failed: ${msg}`);
    }

    if (quiet) {
      return this.loadOutboundStatusSummary(orderId, user);
    }
    const updated = await this.findById(orderId, user);
    this.realtime.emitOutboundOrderUpdated(updated.companyId, {
      orderId: updated.id,
      status: updated.status,
      reason: 'admin_complete_dispatch',
      listItem: adminOutboundListItem(updated),
    });
    return updated;
  }

  /**
   * Deprecated full facade. Advances exactly one next Admin stage (Rule 4 interim).
   * Prefer approve / complete-picking / complete-packing / complete-dispatch.
   */
  async executeAdmin(user: AuthPrincipal, orderId: string) {
    const order = await this.findById(orderId, user);
    if (normalizeExecutionMode(order.executionMode) !== 'admin') {
      throw new BadRequestException('execute-admin requires executionMode=admin.');
    }
    const plan = parseOutboundExecutionPlan(order.executionPlan);
    const requiresPacking = outboundRequiresPacking({
      requiresPacking: order.requiresPacking,
      planRequiresPacking: plan?.requiresPacking,
    });
    const next = nextOutboundAdminAction(order.status, requiresPacking);
    if (!next) {
      throw new BadRequestException(
        `No Admin stage action available for status ${order.status}. Use stage endpoints.`,
      );
    }
    switch (next) {
      case 'approve':
        return this.approveAdmin(user, orderId);
      case 'complete_picking':
        return this.completePickingAdmin(user, orderId);
      case 'complete_packing':
        return this.completePackingAdmin(user, orderId);
      case 'complete_shipping_details':
        return this.completeShippingDetailsAdmin(user, orderId);
      case 'complete_dispatch':
        return this.completeDispatchAdmin(user, orderId);
      default:
        throw new BadRequestException(`Unknown Admin stage action: ${next}`);
    }
  }

  async cancel(id: string, user: AuthPrincipal) {
    const order = await this.findById(id, user);
    // Cancel before ship: release soft-holds (stock_reservations) so available qty returns.
    // On-hand is only decremented when dispatch completes (status becomes `shipped`).
    if (
      order.status === OutboundOrderStatus.shipped ||
      order.status === OutboundOrderStatus.cancelled
    ) {
      throw new InvalidStateException(
        `Outbound orders cannot be cancelled once ${order.status} (current: ${order.status}).`,
      );
    }
    const previousStatus = order.status;
    const cancelled = await withTenantRls(this.prisma, user, async (tx) => {
      if (this.orderAllocation?.isEnabled()) {
        await this.orderAllocation.releaseAllocation(tx, {
          outboundOrderId: id,
          companyId: order.companyId,
          actorUserId: user.id,
        });
      }
      // Tear down remaining warehouse work for this order.
      await tx.workflowInstance.deleteMany({
        where: { referenceType: 'outbound_order', referenceId: id },
      });
      const row = await tx.outboundOrder.update({
        where: { id },
        data: { status: 'cancelled', cancelledAt: new Date(), cancelledBy: user.id },
        include: ORDER_INCLUDE,
      });
      await this.omsSync?.syncFromOutbound(tx, id, user.id, { outboundStatusBefore: previousStatus });
      return row;
    });
    this.realtime.emitOutboundOrderUpdated(cancelled.companyId, {
      orderId: cancelled.id,
      status: cancelled.status,
      listItem: adminOutboundListItem(cancelled),
      reason: 'cancel',
    });
    // the linked OMS order may now be a cancelled order with a live carrier shipment (owner 2026-12-12)
    void this.notifications?.notifyAdminsCancelledLiveShipments?.()?.catch(() => undefined);
    await this.audit.log(
      this.audit.fromPrincipal(user, {
        action: 'OUTBOUND_ORDER_CANCELLED',
        resourceType: 'outbound_order',
        resourceId: cancelled.id,
        companyId: cancelled.companyId,
        previousState: { status: previousStatus },
        newState: { status: cancelled.status, cancelledBy: user.id },
      }),
    );
    return cancelled;
  }

  /**
   * Permanently delete an outbound order that has not been confirmed/completed.
   * Only allowed for draft, pending-approval, or cancelled orders. Order lines
   * are removed via cascade; any stray workflow rows are cleaned defensively.
   */
  async remove(id: string, user: AuthPrincipal) {
    const order = await this.findById(id, user);
    // Only cancelled orders may be permanently deleted. Every other status must
    // be cancelled first.
    if (order.status !== OutboundOrderStatus.cancelled) {
      throw new InvalidStateException(
        `Only cancelled outbound orders can be deleted. Cancel the order first (current: ${order.status}).`,
      );
    }

    await withTenantRls(this.prisma, user, async (tx) => {
      // FIN-0189 / D-041: an outbound that belongs to an OMS order is removed only through the OMS
      // order's permanent deletion (safety conditions, archive record), never on its own.
      await assertOutboundNotLinkedToOmsOrder(tx, id);
      // Safety net: these states never have stock movements. Refuse rather than
      // silently destroy ledger history if any unexpectedly exist.
      const ledgerCount = await tx.inventoryLedger.count({
        where: { referenceType: 'outbound_order', referenceId: id },
      });
      if (ledgerCount > 0) {
        throw new InvalidStateException(
          'This order has stock movements recorded and cannot be deleted.',
        );
      }
      // No workflows exist for these states, but clean any orphan rows defensively
      // (workflow instances are not FK-linked to the order).
      await tx.workflowInstance.deleteMany({
        where: { referenceType: 'outbound_order', referenceId: id },
      });
      await tx.outboundOrder.delete({ where: { id } });
    });

    await this.audit.log(
      this.audit.fromPrincipal(user, {
        action: 'OUTBOUND_ORDER_DELETED',
        resourceType: 'outbound_order',
        resourceId: id,
        companyId: order.companyId,
        previousState: { status: order.status, orderNumber: order.orderNumber },
        newState: { deleted: true },
      }),
    );
    this.realtime.emitOutboundOrderUpdated(order.companyId, {
      orderId: id,
      status: order.status,
      reason: 'delete',
      listItem: adminOutboundListItem(order),
    });
    return { id, deleted: true };
  }

  /**
   * Phase 1 simplified outbound flow: draft → (confirm) → shipped.
   * Stock validation already happened at create time; the FEFO walk and
   * per-row decrement guards still run as defence-in-depth in case stock
   * was drained between create and confirm.
   */
  /** Confirms a draft outbound order without stock deduction (workflow dispatch completes shipping). */
  async confirmWithoutDeduction(user: AuthPrincipal, orderId: string) {
    const before = await withTenantRls(this.prisma, user, async (tx) =>
      tx.outboundOrder.findUnique({
        where: { id: orderId },
        select: { status: true, companyId: true, orderNumber: true, id: true },
      }),
    );
    if (before) {
      this.companyAccess.validateResourceOwnership(user, before);
    }

    const txResult = await this.prisma.$transaction(async (tx) => {
      await setTenantRlsContext(tx, user);
      const gate = await this.gateConfirmTransaction(tx, user, orderId);
      if (gate.kind === 'idempotent') {
        return { idempotent: true as const, order: gate.order };
      }

      await this.tryAllocateOnConfirm(tx, user, gate.order);

      const claimed = await claimOutboundConfirmableOrder(tx, orderId, {
        status: OutboundOrderStatus.picking,
        confirmedAt: new Date(),
        pickingStartedAt: new Date(),
      });
      if (!claimed) {
        const replay = await tx.outboundOrder.findUnique({
          where: { id: orderId },
          include: ORDER_INCLUDE,
        });
        if (!replay) throw new NotFoundException('Outbound order not found.');
        return { idempotent: true as const, order: replay };
      }

      await this.omsSync?.syncFromOutbound(tx, orderId, user.id);

      const updated = await tx.outboundOrder.findUnique({
        where: { id: orderId },
        include: ORDER_INCLUDE,
      });
      if (!updated) throw new NotFoundException('Outbound order not found.');
      return { idempotent: false as const, order: updated };
    });

    if (txResult.idempotent) {
      return txResult.order;
    }

    const updated = txResult.order;
    this.realtime.emitOutboundOrderUpdated(updated.companyId, {
      orderId: updated.id,
      status: updated.status,
      reason: 'confirm_without_deduction',
      listItem: adminOutboundListItem(updated),
    });
    if (before?.status === OutboundOrderStatus.pending_approval) {
      await this.notifications.notifyClientOrderConfirmed({
        companyId: before.companyId,
        orderType: 'outbound',
        orderId: before.id,
        orderNumber: before.orderNumber,
      });
      await this.notifications.dismissPendingAdminNotifications('outbound_order', before.id);
    }
    await this.audit.log(
      this.audit.fromPrincipal(user, {
        action: 'OUTBOUND_ORDER_CONFIRMED',
        resourceType: 'outbound_order',
        resourceId: updated.id,
        companyId: updated.companyId,
        previousState: { status: before?.status ?? null },
        newState: { status: updated.status },
      }),
    );
    return updated;
  }

  async confirmAndDeduct(user: AuthPrincipal, orderId: string, body?: ConfirmOutboundBodyDto) {
    const before = await withTenantRls(this.prisma, user, async (tx) =>
      tx.outboundOrder.findUnique({
        where: { id: orderId },
        select: {
          status: true,
          companyId: true,
          orderNumber: true,
          id: true,
          executionPlan: true,
          executionMode: true,
        },
      }),
    );
    if (!before) throw new NotFoundException('Outbound order not found.');
    this.companyAccess.validateResourceOwnership(user, before);

    // Unified Order Execution: Confirm/Release requires the same complete plan.
    const releasePlan = parseOutboundExecutionPlan(before.executionPlan);
    if (!releasePlan) {
      throw new BadRequestException(
        'A complete execution plan is required before confirmation or release.',
      );
    }
    assertOutboundAdminPlanComplete(releasePlan);

    if (taskOnlyFlows(this.config)) {
      if (!body?.warehouseId) {
        throw new BadRequestException(
          'When TASK_ONLY_FLOWS=true, confirm body must include warehouseId for workflow bootstrap.',
        );
      }
      const wh = body.warehouseId;
      const txResult = await this.prisma.$transaction(async (tx) => {
        await setTenantRlsContext(tx, user);
        const gate = await this.gateConfirmTransaction(tx, user, orderId);
        if (gate.kind === 'idempotent') {
          return { fresh: false as const, order: gate.order };
        }

        await this.tryAllocateOnConfirm(tx, user, gate.order, wh);

        const claimed = await claimOutboundConfirmableOrder(tx, orderId, {
          status: OutboundOrderStatus.picking,
          confirmedAt: new Date(),
          pickingStartedAt: new Date(),
        });
        if (!claimed) {
          const replay = await tx.outboundOrder.findUnique({
            where: { id: orderId },
            include: ORDER_INCLUDE,
          });
          if (!replay) throw new NotFoundException('Outbound order not found.');
          return { fresh: false as const, order: replay };
        }

        await this.workflowBootstrap.startOutboundWorkflowTx(tx, user, orderId, wh);
        await this.omsSync?.syncFromOutbound(tx, orderId, user.id);
        const order = await tx.outboundOrder.findUnique({
          where: { id: orderId },
          include: ORDER_INCLUDE,
        });
        if (!order) throw new NotFoundException('Outbound order not found.');
        return { fresh: true as const, order };
      });

      if (!txResult.fresh) {
        return txResult.order;
      }

      const wfConfirmed = txResult.order;
      this.realtime.emitOutboundOrderUpdated(wfConfirmed.companyId, {
        orderId: wfConfirmed.id,
        status: wfConfirmed.status,
        reason: 'confirm_task_flow',
        listItem: adminOutboundListItem(wfConfirmed),
      });
      if (before.status === OutboundOrderStatus.pending_approval) {
        await this.notifications.notifyClientOrderConfirmed({
          companyId: before.companyId,
          orderType: 'outbound',
          orderId: before.id,
          orderNumber: before.orderNumber,
        });
        await this.notifications.dismissPendingAdminNotifications('outbound_order', before.id);
      }
      await this.audit.log(
        this.audit.fromPrincipal(user, {
          action: 'OUTBOUND_ORDER_CONFIRMED',
          resourceType: 'outbound_order',
          resourceId: wfConfirmed.id,
          companyId: wfConfirmed.companyId,
          previousState: { status: before.status },
          newState: { status: wfConfirmed.status, flow: 'task_only' },
        }),
      );
      return wfConfirmed;
    }

    if (outboundConfirmDefersDeduction(this.config)) {
      return this.confirmWithoutDeduction(user, orderId);
    }

    const txResult = await this.prisma.$transaction(async (tx) => {
      await setTenantRlsContext(tx, user);
      const gate = await this.gateConfirmTransaction(tx, user, orderId);
      if (gate.kind === 'idempotent') {
        return { fresh: false as const, order: gate.order };
      }

      await this.tryAllocateOnConfirm(tx, user, gate.order, body?.warehouseId);

      const claimed = await claimOutboundConfirmableOrder(tx, orderId, {
        status: OutboundOrderStatus.picking,
        confirmedAt: new Date(),
        pickingStartedAt: new Date(),
      });
      if (!claimed) {
        const replay = await tx.outboundOrder.findUnique({
          where: { id: orderId },
          include: ORDER_INCLUDE,
        });
        if (!replay) throw new NotFoundException('Outbound order not found.');
        return { fresh: false as const, order: replay };
      }

      await this.deductOutboundOrderLines(tx, user, gate.order, orderId);
      const finalized = await finalizeOutboundShipped(tx, orderId);
      if (!finalized) {
        throw new InvalidStateException('Outbound confirm could not finalize to shipped.');
      }

      await tx.inboundSourceAllocation.updateMany({
        where: { outboundOrderId: orderId, status: 'allocated' },
        data: { status: 'fulfilled' },
      });

      await this.omsSync?.syncFromOutbound(tx, orderId, user.id);

      const shipped = await tx.outboundOrder.findUnique({
        where: { id: orderId },
        include: ORDER_INCLUDE,
      });
      if (!shipped) throw new NotFoundException('Outbound order not found.');
      return { fresh: true as const, order: shipped };
    });

    if (!txResult.fresh) {
      return txResult.order;
    }

    const shipped = txResult.order;
    this.realtime.emitOutboundOrderUpdated(shipped.companyId, {
      orderId: shipped.id,
      status: shipped.status,
      reason: 'confirm_and_deduct',
      listItem: adminOutboundListItem(shipped),
    });
    this.realtime.emitInventoryChanged(shipped.companyId, {
      source: 'outbound_ship',
      orderId: shipped.id,
      productId: shipped.lines[0]?.productId,
    });
    if (before?.status === OutboundOrderStatus.pending_approval) {
      await this.notifications.notifyClientOrderConfirmed({
        companyId: before.companyId,
        orderType: 'outbound',
        orderId: before.id,
        orderNumber: before.orderNumber,
      });
      await this.notifications.dismissPendingAdminNotifications('outbound_order', before.id);
    }
    await this.notifications.notifyClientOrderCompleted({
      companyId: shipped.companyId,
      orderType: 'outbound',
      orderId: shipped.id,
      orderNumber: shipped.orderNumber,
    });
    await this.audit.log(
      this.audit.fromPrincipal(user, {
        action: 'OUTBOUND_ORDER_SHIPPED',
        resourceType: 'outbound_order',
        resourceId: shipped.id,
        companyId: shipped.companyId,
        previousState: { status: before.status },
        newState: { status: shipped.status, shippedAt: shipped.shippedAt?.toISOString() ?? null },
      }),
    );
    await this.audit.log(
      this.audit.fromPrincipal(user, {
        action: 'INVENTORY_MUTATION_APPLIED',
        resourceType: 'outbound_order',
        resourceId: shipped.id,
        companyId: shipped.companyId,
        newState: { source: 'confirm_and_deduct', movementType: 'outbound_pick' },
      }),
    );
    void this.billingInvoiceCalc.recalculateForCompany(
      shipped.companyId,
      'outbound_completed',
    );
    return shipped;
  }

  private async gateConfirmTransaction(
    tx: Prisma.TransactionClient,
    user: AuthPrincipal,
    orderId: string,
  ): Promise<
    | {
        kind: 'idempotent';
        order: Prisma.OutboundOrderGetPayload<{ include: typeof ORDER_INCLUDE }>;
      }
    | {
        kind: 'proceed';
        order: Prisma.OutboundOrderGetPayload<{
          include: { lines: typeof CONFIRM_LINE_INCLUDE };
        }>;
      }
  > {
    await lockOutboundOrderRow(tx, orderId);

    const order = await tx.outboundOrder.findUnique({
      where: { id: orderId },
      include: { lines: CONFIRM_LINE_INCLUDE },
    });
    if (!order) throw new NotFoundException('Outbound order not found.');
    this.companyAccess.validateResourceOwnership(user, order);

    if (isOutboundPostConfirm(order.status)) {
      const full = await tx.outboundOrder.findUnique({
        where: { id: orderId },
        include: ORDER_INCLUDE,
      });
      if (!full) throw new NotFoundException('Outbound order not found.');
      return { kind: 'idempotent', order: full };
    }

    if (!isOutboundConfirmable(order.status)) {
      throw new InvalidStateException(
        `Only draft or pending-approval orders can be confirmed (current: ${order.status}).`,
      );
    }

    const linkedOms = await tx.omsOrder.findFirst({
      where: { outboundOrderId: orderId },
      select: { id: true, status: true, orderNumber: true },
    });
    if (linkedOms && omsBlocksWarehouseExecution(linkedOms.status)) {
      throw new InvalidStateException(
        `Cannot confirm outbound while linked OMS order ${linkedOms.orderNumber} is ${linkedOms.status}.`,
      );
    }

    if (order.lines.length === 0) {
      throw new BadRequestException('Cannot confirm an order with no lines.');
    }
    for (const line of order.lines) {
      assertProductOrderableForOrders(line.product.status);
    }
    // D-139 (owner 2026-12-13): the one gate every approval goes through (Approve, Confirm, bulk, the
    // stage runner, picking without an approve). An order with a product that is not fully measured
    // waits here. An OMS fulfilment order was held at OMS approval instead (or predates the rule).
    if (!linkedOms) assertOrderMeasuredForApproval(order.lines.map((l) => l.product));

    return { kind: 'proceed', order };
  }

  /** OMS allocation on confirm when ALLOCATE_ON_ORDER_CREATE is enabled (skips if already reserved). */
  private async tryAllocateOnConfirm(
    tx: Prisma.TransactionClient,
    user: AuthPrincipal,
    order: Prisma.OutboundOrderGetPayload<{ include: { lines: typeof CONFIRM_LINE_INCLUDE } }>,
    warehouseId?: string,
  ): Promise<void> {
    if (!this.orderAllocation?.isEnabled()) return;
    const has = await this.orderAllocation.hasActiveReservations(tx, order.id);
    if (has) return;

    await this.orderAllocation.allocateOrder(tx, {
      outboundOrderId: order.id,
      companyId: order.companyId,
      warehouseId,
      actorUserId: user.id,
      previousStatus: order.status,
      lines: order.lines.map((line) => ({
        outboundOrderLineId: line.id,
        productId: line.productId,
        requestedQty: line.requestedQuantity,
        specificLotId: line.specificLotId,
      })),
    });
  }

  private async deductOutboundOrderLines(
    tx: Prisma.TransactionClient,
    user: AuthPrincipal,
    order: Prisma.OutboundOrderGetPayload<{ include: { lines: typeof CONFIRM_LINE_INCLUDE } }>,
    orderId: string,
  ): Promise<void> {
    for (const line of order.lines) {
      const requested = line.requestedQuantity;
      let remaining = new Prisma.Decimal(requested.toString());

      const candidates = await this.findStockCandidates(
        tx,
        order.companyId,
        line.productId,
        line.specificLotId,
      );

      for (const row of candidates) {
        if (remaining.lessThanOrEqualTo(0)) break;

        const take = Prisma.Decimal.min(remaining, row.quantityAvailable);
        if (take.lessThanOrEqualTo(0)) continue;

        // FIN-0194 (D-096): key per dispatch attempt, checked before stock changes.
        const idempotencyKey = dispatchKeyForAttempt(
          `bm:outbound:${orderId}:${line.productId}:line:${line.id}:loc:${row.locationId}:lot:${row.lotId ?? 'null'}:${take.toString()}`,
          await this.ledger.dispatchAttempt(tx, orderId),
        );
        if (await this.ledger.has(tx, idempotencyKey)) {
          remaining = remaining.minus(take);
          continue;
        }
        const meta = await this.stock.decrementWithMeta(tx, {
          companyId: order.companyId,
          productId: line.productId,
          locationId: row.locationId,
          lotId: row.lotId,
          quantity: take.toString(),
        });

        await this.ledger.appendIfAbsent(tx, idempotencyKey, {
          companyId: order.companyId,
          productId: line.productId,
          lotId: row.lotId,
          fromLocationId: row.locationId,
          movementType: 'outbound_pick',
          quantity: take,
          referenceType: 'outbound_order',
          referenceId: orderId,
          operatorId: user.id,
        });

        remaining = remaining.minus(take);
      }

      if (remaining.greaterThan(0)) {
        const agg = await tx.currentStock.aggregate({
          where: {
            companyId: order.companyId,
            productId: line.productId,
            status: 'available',
          },
          _sum: { quantityAvailable: true },
        });
        const available = agg._sum.quantityAvailable?.toString() ?? '0';
        throw new InsufficientStockException(
          `Insufficient stock. Available: ${available}`,
          [
            {
              productId: line.productId,
              requested: requested.toString(),
              available,
            },
          ],
        );
      }

      await tx.outboundOrderLine.update({
        where: { id: line.id },
        data: {
          pickedQuantity: requested,
          status: 'done',
        },
      });
    }
  }

  private async findStockCandidates(
    tx: Prisma.TransactionClient,
    companyId: string,
    productId: string,
    specificLotId?: string | null,
  ): Promise<StockRow[]> {
    const lotFilter = specificLotId
      ? Prisma.sql`AND cs.lot_id = ${specificLotId}::uuid`
      : Prisma.empty;

    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        product_id: string;
        location_id: string;
        warehouse_id: string;
        lot_id: string | null;
        quantity_available: string;
        expiry_date: Date | null;
        created_at: Date;
      }>
    >(Prisma.sql`
      SELECT cs.id,
             cs.product_id,
             cs.location_id,
             cs.warehouse_id,
             cs.lot_id,
             cs.quantity_available::text AS quantity_available,
             l.expiry_date,
             cs.last_movement_at AS created_at
        FROM current_stock cs
   LEFT JOIN lots l ON l.id = cs.lot_id
       WHERE cs.company_id = ${companyId}::uuid
         AND cs.product_id = ${productId}::uuid
         AND cs.status = 'available'
         AND cs.quantity_available > 0
         ${lotFilter}
    ORDER BY (l.expiry_date IS NULL),
             l.expiry_date ASC,
             cs.last_movement_at ASC NULLS LAST,
             cs.id ASC
    `);

    return rows.map((r) => ({
      id: r.id,
      productId: r.product_id,
      locationId: r.location_id,
      warehouseId: r.warehouse_id,
      lotId: r.lot_id,
      quantityAvailable: new Prisma.Decimal(r.quantity_available),
      expiryDate: r.expiry_date,
      createdAt: r.created_at,
    }));
  }

  /**
   * One-step directed outbound: allocate by warehouse FEFO/FIFO, deduct stock,
   * close the order as shipped, and return pick directions for the operator.
   */
  async quickDirectedOutbound(
    user: AuthPrincipal,
    dto: QuickDirectedOutboundDto,
  ): Promise<QuickDirectedOutboundResult> {
    const companyId = this.companyAccess.resolveWriteCompanyId(user, dto.companyId);
    await this.billingAccess.assertOperationalBilling(companyId);

    const productCode = dto.productCode.trim();
    if (!productCode) {
      throw new BadRequestException('Product barcode or SKU is required.');
    }

    const txResult = await this.prisma.$transaction(async (tx) => {
      await setTenantRlsContext(tx, user);

      const warehouse = await tx.warehouse.findFirst({
        where: { id: dto.warehouseId, status: 'active' },
        select: { id: true, name: true },
      });
      if (!warehouse) {
        throw new NotFoundException('Warehouse not found.');
      }

      const product = await tx.product.findFirst({
        where: {
          companyId,
          OR: [
            { barcode: { equals: productCode, mode: 'insensitive' } },
            { sku: { equals: productCode, mode: 'insensitive' } },
          ],
        },
        select: {
          id: true,
          sku: true,
          name: true,
          barcode: true,
          status: true,
          uom: true,
          weightKg: true,
          lengthCm: true,
          widthCm: true,
          heightCm: true,
        },
      });
      if (!product) {
        throw new NotFoundException('Product not found for the given barcode or SKU.');
      }
      assertProductOrderableForOrders(product.status);
      // FIN-0011 / D-139: Quick outbound ships at once (no approval step), so the product must be measured.
      assertProductsMeasured([product]);
      assertDiscreteUomPositiveIntegerQuantity(product.uom, dto.quantity, 'Quantity');

      const requested = new Prisma.Decimal(dto.quantity);
      const warehouseAgg = await tx.currentStock.aggregate({
        where: {
          companyId,
          warehouseId: dto.warehouseId,
          productId: product.id,
          status: 'available',
        },
        _sum: { quantityAvailable: true },
      });
      const warehouseAvailable = warehouseAgg._sum.quantityAvailable ?? new Prisma.Decimal(0);
      if (requested.greaterThan(warehouseAvailable)) {
        throw new InsufficientStockException(
          `Insufficient stock in warehouse. Available: ${warehouseAvailable.toString()}`,
          [
            {
              productId: product.id,
              requested: requested.toString(),
              available: warehouseAvailable.toString(),
            },
          ],
        );
      }

      const today = new Date();
      const shipDate = today.toISOString().slice(0, 10);
      const order = await tx.outboundOrder.create({
        data: {
          companyId,
          currency: await currentOrderCurrency(tx),
          destinationAddress: `Quick directed outbound — ${warehouse.name}`,
          requiredShipDate: new Date(shipDate),
          requiresPacking: false,
          notes: `Quick directed outbound | reason: ${dto.reasonCode}`,
          clientReference: `${QUICK_DIRECTED_OUTBOUND_REF_PREFIX}${dto.reasonCode}`,
          createdBy: user.id,
          lines: {
            create: [
              {
                productId: product.id,
                requestedQuantity: requested,
                lineNumber: 1,
              },
            ],
          },
        },
        include: { lines: true },
      });

      await lockOutboundOrderRow(tx, order.id);
      const claimed = await claimOutboundConfirmableOrder(tx, order.id, {
        status: OutboundOrderStatus.picking,
        confirmedAt: new Date(),
        pickingStartedAt: new Date(),
      });
      if (!claimed) {
        throw new InvalidStateException('Quick directed outbound could not claim the order.');
      }

      const line = order.lines[0]!;
      const candidates = await findWarehouseStockFefo(
        tx,
        companyId,
        dto.warehouseId,
        product.id,
      );

      let remaining = new Prisma.Decimal(requested.toString());
      const pickSlices: Array<{
        locationId: string;
        lotId: string | null;
        quantity: Prisma.Decimal;
      }> = [];

      for (const row of candidates) {
        if (remaining.lessThanOrEqualTo(0)) break;
        const take = Prisma.Decimal.min(remaining, row.quantityAvailable);
        if (take.lessThanOrEqualTo(0)) continue;

        const meta = await this.stock.decrementWithMeta(tx, {
          companyId,
          productId: product.id,
          locationId: row.locationId,
          lotId: row.lotId,
          quantity: take.toString(),
        });

        const idempotencyKey = `bm:quick-outbound:${order.id}:${product.id}:line:${line.id}:loc:${row.locationId}:lot:${row.lotId ?? 'null'}:${take.toString()}`;
        await this.ledger.appendIfAbsent(tx, idempotencyKey, {
          companyId,
          productId: product.id,
          lotId: row.lotId,
          fromLocationId: row.locationId,
          movementType: 'outbound_pick',
          quantity: take,
          referenceType: 'outbound_order',
          referenceId: order.id,
          operatorId: user.id,
        });

        pickSlices.push({
          locationId: row.locationId,
          lotId: row.lotId,
          quantity: take,
        });
        remaining = remaining.minus(take);
      }

      if (remaining.greaterThan(0)) {
        throw new InsufficientStockException(
          `Insufficient stock. Available: ${warehouseAvailable.toString()}`,
          [
            {
              productId: product.id,
              requested: requested.toString(),
              available: warehouseAvailable.toString(),
            },
          ],
        );
      }

      await tx.outboundOrderLine.update({
        where: { id: line.id },
        data: {
          pickedQuantity: requested,
          status: 'done',
        },
      });

      const finalized = await finalizeOutboundShipped(tx, order.id);
      if (!finalized) {
        throw new InvalidStateException('Quick directed outbound could not finalize to shipped.');
      }

      const locationIds = [...new Set(pickSlices.map((slice) => slice.locationId))];
      const locations = await tx.location.findMany({
        where: { id: { in: locationIds } },
        select: { id: true, fullPath: true, name: true, barcode: true },
      });
      const locationById = new Map(locations.map((loc) => [loc.id, loc]));

      const lotIds = pickSlices.map((slice) => slice.lotId).filter((id): id is string => !!id);
      const lots =
        lotIds.length === 0
          ? []
          : await tx.lot.findMany({
              where: { id: { in: lotIds } },
              select: { id: true, lotNumber: true },
            });
      const lotById = new Map(lots.map((lot) => [lot.id, lot]));

      const directedPick: QuickDirectedPickSlice[] = pickSlices.map((slice) => {
        const loc = locationById.get(slice.locationId);
        const locationLabel = loc?.fullPath || loc?.name || loc?.barcode || slice.locationId;
        const lot = slice.lotId ? lotById.get(slice.lotId) : null;
        return {
          locationId: slice.locationId,
          locationLabel,
          quantity: slice.quantity.toString(),
          lotNumber: lot?.lotNumber ?? null,
        };
      });

      const shipped = await tx.outboundOrder.findUnique({
        where: { id: order.id },
        select: { id: true, orderNumber: true, status: true },
      });
      if (!shipped) {
        throw new NotFoundException('Outbound order not found.');
      }

      const messages = buildQuickDirectedPickMessages(directedPick);

      return {
        orderId: shipped.id,
        orderNumber: shipped.orderNumber,
        status: shipped.status,
        product: {
          id: product.id,
          sku: product.sku,
          name: product.name,
          barcode: product.barcode,
          uom: product.uom,
        },
        totalQuantity: requested.toString(),
        reasonCode: dto.reasonCode,
        directedPick,
        ...messages,
      };
    });

    this.realtime.emitOutboundOrderCreated(companyId, {
      orderId: txResult.orderId,
      status: txResult.status,
      listItem: {
        id: txResult.orderId,
        orderNumber: txResult.orderNumber,
        status: txResult.status,
        companyId,
        destinationAddress: `Quick directed outbound`,
        requiredShipDate: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        lineCount: 1,
      },
    });
    this.realtime.emitOutboundOrderUpdated(companyId, {
      orderId: txResult.orderId,
      status: txResult.status,
      reason: 'quick_directed_outbound',
      listItem: {
        id: txResult.orderId,
        orderNumber: txResult.orderNumber,
        status: txResult.status,
        companyId,
        destinationAddress: `Quick directed outbound`,
        requiredShipDate: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        lineCount: 1,
      },
    });
    this.realtime.emitInventoryChanged(companyId, {
      source: 'quick_directed_outbound',
      orderId: txResult.orderId,
      productId: txResult.product.id,
    });

    await this.audit.log(
      this.audit.fromPrincipal(user, {
        action: 'QUICK_DIRECTED_OUTBOUND',
        resourceType: 'outbound_order',
        resourceId: txResult.orderId,
        companyId,
        newState: {
          orderNumber: txResult.orderNumber,
          productId: txResult.product.id,
          quantity: txResult.totalQuantity,
          reasonCode: txResult.reasonCode,
          directedPick: txResult.directedPick,
        },
      }),
    );
    await this.audit.log(
      this.audit.fromPrincipal(user, {
        action: 'OUTBOUND_ORDER_SHIPPED',
        resourceType: 'outbound_order',
        resourceId: txResult.orderId,
        companyId,
        newState: {
          status: txResult.status,
          flow: 'quick_directed',
        },
      }),
    );
    await this.audit.log(
      this.audit.fromPrincipal(user, {
        action: 'INVENTORY_MUTATION_APPLIED',
        resourceType: 'outbound_order',
        resourceId: txResult.orderId,
        companyId,
        newState: {
          source: 'quick_directed_outbound',
          movementType: 'outbound_pick',
        },
      }),
    );

    void this.billingInvoiceCalc.recalculateForCompany(companyId, 'outbound_completed');

    return txResult;
  }
}

/**
 * FIN-0189 / D-041: refuse to delete an outbound order linked to an OMS order. The OMS order is
 * deleted permanently instead (Delete permanently on its page), which removes the outbound with it
 * when nothing else refers to it.
 */
export async function assertOutboundNotLinkedToOmsOrder(
  db: Pick<Prisma.TransactionClient, 'omsOrder'>,
  outboundOrderId: string,
): Promise<void> {
  const linked = await db.omsOrder.findFirst({
    where: { outboundOrderId },
    select: { orderNumber: true },
  });
  if (linked) {
    throw new InvalidStateException(
      `This outbound order belongs to OMS order ${linked.orderNumber}. ` +
        'Delete the OMS order permanently instead; its outbound is removed with it when nothing else refers to it.',
    );
  }
}
