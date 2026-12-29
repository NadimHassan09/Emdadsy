import { recordAutoLeftWarehouseInTx } from '../shipping/auto-left-warehouse';
import { recordAutoDeliveredInTx } from '../shipping/auto-delivered';
import {
  BadRequestException,
  ForbiddenException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { OMS_GROUP_SORT_MAX, omsGroupLabel, parseOmsGroupBy, sortByOmsGroups, type OmsGroupKey } from './oms-group-by';
import { InboundTraceabilityService } from './inbound-traceability.service';
import { CancelResult, OmsCancellationService } from './oms-cancellation.service';
import {
  CLIENT_CANCELLABLE,
  CancelSource,
  REVERT_REASON_REQUIRED_MESSAGE,
  clientMayUndo,
  normalizeCancelReason,
} from './oms-cancellation.rules';
import { randomUUID } from 'node:crypto';
import { currentOrderCurrency } from '../../common/money/money-settings';
import { storedCurrency, type OrderCurrency } from '../../common/money/order-currency';
import {
  assertMaySetDollarFee,
  assertSameCurrency,
  assertWholeLiraAmount,
  assertWholeLiraLines,
  estimateRate,
  newOrderMoney,
} from '../../common/money/request-currency';
import {
  OmsOrderStatus,
  OutboundOrderStatus,
  Prisma,
  ShippingMethod,
} from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { readCompanyIdCatalogFilter } from '../../common/auth/company-read-scope';
import { assertFinanceLevel } from '../../common/auth/finance-level.guard';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { isInternalAdminRole } from '../../common/auth/rbac-policy';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import {
  DomainException,
  InsufficientStockException,
  InvalidStateException,
} from '../../common/errors/domain-exceptions';
import { PrismaService } from '../../common/prisma/prisma.service';
import { withTenantRls } from '../../common/prisma/tenant-rls';
import { assertDiscreteUomPositiveIntegerQuantity } from '../../common/utils/discrete-uom-quantity';
import { assertCalendarDateNotBeforeToday } from '../../common/utils/order-planning-date';
import { assertProductOrderableForOrders } from '../../common/utils/assert-product-orderable';
import { assertAddedProductsMeasured, assertOrderMeasuredForApproval } from '../../common/finance/product-measurements';
import { normalizeRecipientContact } from '../../common/validators/recipient-contact';
import { isReadOnlyRole } from '../../common/auth/fixed-roles';
import { RealtimeService } from '../realtime/realtime.service';
import { adminOutboundListItem } from '../realtime/realtime-client.payload';
import { BillingAccessService } from '../billing/billing-access.service';
import {
  ADMIN_NOTIFICATION_TYPES,
  NotificationsService,
} from '../notifications/notifications.service';
import { OmsReturnsService } from '../oms-returns/oms-returns.service';
import { haversineDistanceKm } from '../shipping/geo-polygon.util';
import { OutboundService } from '../outbound/outbound.service';
import { CodRecordsService } from '../cod/cod-records.service';
import { ConfirmReturnReceiptDto } from './dto/confirm-return-receipt.dto';
import {
  AllocateOmsOrderDto,
  ApproveOmsOrderDto,
  ChangeOmsCarrierDto,
  CreateOmsOrderDto,
  RejectOmsOrderDto,
  UpdateOmsOrderDto,
} from './dto/oms-order.dto';
import {
  carrierChangeDecision,
  changedOrderFieldNames,
  detailsEditBlock,
  lineEditBlock,
  orderLeftWarehouse,
  resolveCodAmountAfterEdit,
  staffLineStage,
  type EditFacts,
} from './oms-order-edit-rules';
import { ORDER_CHANGED_MESSAGE, orderEditVersion } from './order-edit-version';
import {
  applyOrderEditMoney,
  lockSettlementOfOrder,
  orderMoneyState,
  type OrderEditMoneyResult,
} from '../settlements/order-edit-money';
import { OmsPickedLineEditService, PickedStockInstruction } from './oms-picked-line-edit.service';
import { ListOmsOrdersQueryDto } from './dto/list-oms-orders-query.dto';
import { appendOmsOrderFieldFilters } from './oms-orders-list-filters.util';
import { buildOmsOrderDateWhere } from './oms-order-status-filter.util';
import {
  failedAttemptOrFollowUpWhere,
} from './oms-failed-attempt-filter';
import {
  evaluateContactFailureFollowUp,
  markOrderFollowedUp,
  pushFollowUpNotifications,
} from '../shipping/contact-failure-follow-up.db';
import {
  buildOperationalStageWhere,
  OMS_LIST_STATUS_EXPANSIONS,
  OMS_NAV_STATUS_KEYS,
  OMS_OPERATIONAL_STAGE_VALUES,
  omsNavStatusBucket,
} from './oms-operational-stage';
import { OmsOrderEventsService } from './oms-order-events.service';
import { OmsOutboundSyncService } from './oms-outbound-sync.service';
import {
  composeDestinationAddress,
  deriveCodStatus,
  mapOutboundStatusToOms,
  NEEDS_MEASURING_ORDER_WHERE,
  serializeOmsOrder,
  serializeOmsOrderListItem,
} from './oms-order.mapper';
import {
  assertOmsCancelRevert,
  assertOmsTransition,
  OMS_PRE_FULFILLMENT,
  resolveOmsActorRole,
} from './oms-order-transitions';
import { syncOutboundOnOmsTerminal } from './oms-outbound-terminal-sync';
import {
  assertPreviousOmsStatusOrThrow,
  canRevertCancel,
  needsReallocation,
  resolveOutboundRestoreStatus,
  resolvePreviousOmsStatus,
  parseOutboundStatus,
} from './oms-cancel-revert';
import { assertOrderPayment, orderAmountFromLines, storedUnitPrice } from '../../common/finance/order-payment';
import { OrderAllocationService } from './order-allocation.service';
import { ShippingGeoService } from '../shipping/shipping-geo.service';
import { SHIPPING_FEE_FIELD, ShippingFeeService } from '../shipping/shipping-fee.service';
import { effectiveCarrierCost, orderCarrierCostTotals, shippingMargin } from '../../common/finance/carrier-cost';
import { orderCostRate, SHIPMENT_COST_SELECT, setCarrierCostRate, setManualCarrierCost, todaysCostRate } from '../shipping/carrier-cost.store';
import { resolveOpenMissingValue } from '../finance/missing-values/missing-values.service';
import { FINANCE_AUDIT_ACTIONS, recordFinanceAudit } from '../../common/finance/finance-audit';
import { ShippingService } from '../shipping/shipping.service';
import { ShippingTrackingService } from '../shipping/shipping-tracking.service';
import type { UnifiedShipmentMovementEvent } from '../shipping/shipping-provider.interface';
import { ShippingAutoReturnService } from '../shipping/shipping-auto-return.service';
import { SILA_SY_CODE } from '../shipping/shipping.constants';
import {
  FAILED_ATTEMPT_EVENT_TYPE,
  FAILED_ATTEMPT_NORMALIZED_STATUS,
  MOVEMENT_ENTRY_REMOVED_EVENT,
  REMOVABLE_STAFF_EVENT_TYPES,
  REMOVED_MOVEMENT_ROW_STATUS,
  recordMovementEntryInTx,
} from '../shipping/movement-entries';
import { assertStaffMovementAllowedInTx, loadCurrentJourneyLabels } from '../shipping/movement-sequence.db';
import { staffMovementAvailability } from '../shipping/movement-sequence';
import { confirmPolledReturnSteps, withDeliveryCity } from '../shipping/movement-events';
import {
  STAFF_ENTRY_EVENT_TYPE,
  STAFF_MOVEMENT_LABELS,
  CUSTOM_MOVEMENT_KEY,
  CUSTOM_MOVEMENT_MAX,
  CUSTOM_MOVEMENT_MIN,
  CUSTOM_MOVEMENT_STATUS,
  isStaffMovementLabelKey,
  labelForStoredRow,
  staffMovementLabel,
  type MovementLabel,
} from '../shipping/movement-labels';
import { stripPersonalData } from '../ai-assistant/assistant-text-safety';
import {
  ACTIVE_CARRIER_SHIPMENT_WHERE,
  isAwbPendingReassignment,
  pickActiveCarrierShipment,
  isActiveCarrierShipment,
} from '../shipping/shipping-lifecycle.util';
import { resolveShippingCarrierName } from '../shipping/shipping-carrier-resolver';
import { resolveOmsDeliveryLocation } from './oms-delivery-resolution';
import {
  assertShippingIntentReady,
  assertShippingConfigUnlocked,
  changedShippingConfigKeys,
  hasShippingConfigPatch,
  isShippingConfigLocked,
  resolveShippingWeightKg,
  resolveShippingVolumeCbm,
  shippingPrismaData,
} from '../shipping/shipping-config.util';

function assertAndNormalizeRecipientContact(dto: {
  recipientName?: string;
  recipientPhone?: string;
  shippingPhoneCountry?: string | null;
}) {
  const result = normalizeRecipientContact({
    recipientName: dto.recipientName,
    recipientPhone: dto.recipientPhone,
    shippingPhoneCountry: dto.shippingPhoneCountry,
  });
  if (!result.ok) {
    throw new BadRequestException(result.message);
  }
  return result.value;
}

/** Interactive OMS create (not bulk needsInformation): require contact + address hierarchy. */
function assertOmsCreateContactAndAddressRequired(dto: {
  recipientName?: string | null;
  recipientPhone?: string | null;
  city?: string | null;
  district?: string | null;
  addressLine1?: string | null;
}) {
  if (!dto.recipientName?.trim()) {
    throw new BadRequestException('Recipient name is required.');
  }
  if (!dto.recipientPhone?.trim()) {
    throw new BadRequestException('Recipient phone is required.');
  }
  if (!dto.city?.trim() || !dto.district?.trim() || !dto.addressLine1?.trim()) {
    throw new BadRequestException(
      'Governorate, City/Region, and Town/Neighborhood are required.',
    );
  }
}

function assertOmsCreatePaymentMethodRequired(paymentMethod?: string | null) {
  if (!paymentMethod?.trim()) {
    throw new BadRequestException('Payment method is required.');
  }
}

/**
 * M1-01 (D-127): a failed attempt can be recorded while the order is Out for delivery. Legacy
 * 'shipped' and 'failed_delivery' rows are accepted until the migration has reached every database.
 */
const FAILED_ATTEMPT_ALLOWED_STATUSES: ReadonlySet<OmsOrderStatus> = new Set([
  OmsOrderStatus.out_for_delivery,
  OmsOrderStatus.shipped,
  OmsOrderStatus.failed_delivery,
]);

/**
 * M1-01b (D-127): a staff movement entry is allowed only after the order left the warehouse:
 * Out for delivery (legacy 'shipped' / 'failed_delivery' rows included) or Return pending receipt.
 */
const MOVEMENT_ENTRY_ALLOWED_STATUSES: ReadonlySet<OmsOrderStatus> = new Set([
  OmsOrderStatus.out_for_delivery,
  OmsOrderStatus.shipped,
  OmsOrderStatus.failed_delivery,
  OmsOrderStatus.return_pending_receipt,
]);

/**
 * M1-07 (D-131.1): the admin's "Edited by client" mark. Derived from the order history (no column): the
 * order is still waiting for the admin's approval and the client edited it after confirming.
 */
/** Keys the address and the phone own: never a change of the carrier settings (D-151). */
const LOCAL_SHIPPING_KEYS: ReadonlySet<string> = new Set(['shippingReceiverLat', 'shippingReceiverLng', 'shippingPhoneCountry']);

const EDIT_FORM_REASON = 'Changed in the order edit form';

/** Shipping-setting keys that may ride along unchanged in a contact-only edit. */
const SHIPPING_UNCHANGED_OK_KEYS: ReadonlySet<string> = new Set([
  'shippingMethod', 'shippingProviderCode', 'shippingServiceId', 'shippingHubId',
  'shippingReceiverLat', 'shippingReceiverLng', 'shippingPackageType', 'shippingContents',
  'shippingDeliveryType', 'shippingPickupType', 'shippingPayer', 'shippingWeightKg',
  'shippingVolumeCbm', 'babelNeighbourhoodId',
]);

export function isEditedByClient(status: string, events: Array<{ eventType?: string | null }>): boolean {
  return (
    status === OmsOrderStatus.confirmed_waiting_for_admin_approval &&
    events.some((e) => e.eventType === 'order.client_edited')
  );
}

/** M1-07 (D-131): one line of a product/quantity edit, ready to store. */
type PlannedEditLine = {
  productId: string;
  qty: Prisma.Decimal;
  unitPrice: Prisma.Decimal | null;
  discount: Prisma.Decimal | null;
  lineTotal: Prisma.Decimal | null;
  specificLotId: string | null;
};

const ORDER_INCLUDE = {
  company: { select: { id: true, name: true } },
  omsReturns: {
    select: {
      id: true,
      returnNumber: true,
      status: true,
      reason: true,
      carrierReturnStage: true,
      carrierOriginalStatus: true,
      carrierAwb: true,
      carrierReturnCreatedAt: true,
      carrierReturningAt: true,
      carrierReturnedAt: true,
      warehouseConfirmedAt: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'desc' as const },
  },
  outboundOrder: {
    select: {
      id: true,
      orderNumber: true,
      status: true,
      carrier: true,
      shippingProviderCode: true,
      shippingServiceId: true,
      shippingHubId: true,
      shippingMethod: true,
      trackingNumber: true,
      // M1-07 (D-131): the edit rules need to know whether picking started and whether the goods left.
      pickingStartedAt: true,
      shippedAt: true,
      carrierShipments: {
        where: ACTIVE_CARRIER_SHIPMENT_WHERE,
        select: {
          id: true,
          status: true,
          // M1-07 (D-131): what the carrier last reported decides whether the carrier may be changed.
          lastTrackingStatus: true,
          originalCarrierStatus: true,
          trackingNumber: true,
          externalAwb: true,
          providerCode: true,
          shippingCost: true,
          currency: true,
          rawResultMeta: true,
          supersededAt: true,
          // Milestone 5 (FIN-0035, FIN-0213): manual cost, admin rate, stored USD equivalent.
          manualCostAmount: true,
          manualCostCurrency: true,
          costFxRate: true,
          costFxRateDate: true,
          costUsd: true,
          // Last thing the carrier reported, shown as a quick column in the orders list.
          // M1-01b (D-127): only an applied event; a stored-only one (switch off, catch-up sync) is
          // for staff in the movement panel and never reaches the client's "latest movement" column.
          events: {
            where: { isCarrierEvent: true, status: 'processed' },
            orderBy: [{ eventTimestamp: 'desc' as const }, { createdAt: 'desc' as const }],
            take: 1,
            select: {
              eventDescription: true,
              originalCarrierStatus: true,
              normalizedStatus: true,
              eventTimestamp: true,
              locationText: true,
              // P-010: the client list shows the EMDAD label of this event, never the carrier's raw text.
              providerCode: true,
              eventType: true,
              needsReview: true,
              notes: true,
              classificationReason: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  },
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
          weightKg: true,
          lengthCm: true,
          widthCm: true,
          heightCm: true,
          volumeCbm: true,
        },
      },
    },
  },
} satisfies Prisma.OmsOrderInclude;

type EditedLine = { productId: string; requestedQuantity: { toString(): string }; unitPrice?: { toString(): string } | null };

const editedLine = (l: EditedLine) => ({
  productId: l.productId,
  quantity: l.requestedQuantity.toString(),
  unitPrice: l.unitPrice?.toString() ?? null,
});

const auditValue = (v: unknown): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);

/** The map pin and the phone country of an edit that changes no carrier setting. */
function pinPatch(dto: UpdateOmsOrderDto) {
  return {
    ...(dto.shippingReceiverLat !== undefined ? { shippingReceiverLat: dto.shippingReceiverLat } : {}),
    ...(dto.shippingReceiverLng !== undefined ? { shippingReceiverLng: dto.shippingReceiverLng } : {}),
    ...(dto.shippingPhoneCountry !== undefined ? { shippingPhoneCountry: dto.shippingPhoneCountry } : {}),
  };
}

/** Old and new value of the edited fields that hold no personal data (shown in the order history). */
function editedAmounts(before: object, after: object): Record<string, { from: string | null; to: string | null }> {
  const out: Record<string, { from: string | null; to: string | null }> = {};
  for (const f of ['codAmount', 'shippingFee', 'paymentMethod', 'requiredShipDate'] as const) {
    const from = auditValue((before as Record<string, unknown>)[f]);
    const to = auditValue((after as Record<string, unknown>)[f]);
    if (from !== to) out[f] = { from, to };
  }
  return out;
}

/** Units of each product on returns that are not rejected or cancelled. */
async function returnedQtyByProduct(tx: Prisma.TransactionClient, omsOrderId: string): Promise<Map<string, Prisma.Decimal>> {
  const rows = await tx.omsReturnLine.groupBy({
    by: ['productId'],
    where: { omsReturn: { omsOrderId, status: { notIn: ['rejected', 'cancelled'] } } },
    _sum: { quantity: true },
  });
  return new Map(rows.map((r) => [r.productId, r._sum.quantity ?? new Prisma.Decimal(0)]));
}

@Injectable()
export class OmsOrdersService {
  private readonly logger = new Logger(OmsOrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => OutboundService))
    private readonly outbound: OutboundService,
    private readonly companyAccess: CompanyAccessService,
    private readonly allocation: OrderAllocationService,
    private readonly events: OmsOrderEventsService,
    private readonly sync: OmsOutboundSyncService,
    private readonly realtime: RealtimeService,
    @Inject(forwardRef(() => CodRecordsService))
    private readonly cod: CodRecordsService,
    @Inject(forwardRef(() => ShippingService))
    private readonly shipping: ShippingService,
    @Inject(forwardRef(() => ShippingTrackingService))
    private readonly shippingTracking: ShippingTrackingService,
    private readonly geo: ShippingGeoService,
    @Inject(forwardRef(() => ShippingAutoReturnService))
    private readonly autoReturn: ShippingAutoReturnService,
    private readonly shippingFees: ShippingFeeService,
    @Inject(forwardRef(() => BillingAccessService))
    private readonly billingAccess: BillingAccessService,
    @Inject(forwardRef(() => OmsReturnsService))
    private readonly omsReturns: OmsReturnsService,
    private readonly audit: AuditLogService,
    @Optional()
    private readonly traceability?: InboundTraceabilityService,
    @Optional()
    private readonly cancellation?: OmsCancellationService,
    @Optional()
    private readonly notifications?: NotificationsService,
    @Optional()
    private readonly pickedEdit?: OmsPickedLineEditService,
  ) {}

  async assertBillingAllowed(companyId: string): Promise<void> {
    await this.billingAccess.assertOperationalBilling(companyId);
  }

  /** Shared list filter builder — export must use the exact same where clause. */
  buildListWhere(
    user: AuthPrincipal,
    query: ListOmsOrdersQueryDto,
  ): Prisma.OmsOrderWhereInput {
    const where: Prisma.OmsOrderWhereInput = {};
    const andParts: Prisma.OmsOrderWhereInput[] = [];

    const companyId = readCompanyIdCatalogFilter(this.companyAccess, user, query.companyId);
    if (companyId) where.companyId = companyId;
    if (query.status) {
      // Expand commercial filter to include leftover legacy synonyms.
      const expanded = OMS_LIST_STATUS_EXPANSIONS[query.status];
      where.status = expanded ? { in: expanded } : query.status;
    }
    if (query.operationalStage) {
      andParts.push(buildOperationalStageWhere(query.operationalStage));
    }
    // M1-01 (D-127): "With a failed attempt" sub-filter, derived from the movement log.
    if (query.failedAttempt) {
      // M1-03 (D-135), P-012: with the orders flagged "needs follow-up", the same for staff and clients.
      andParts.push(failedAttemptOrFollowUpWhere());
    }
    // Owner 2026-12-13: "Waiting for measurements only" (accepted orders held at approval).
    if (query.needsMeasuring) {
      andParts.push(NEEDS_MEASURING_ORDER_WHERE);
    }
    if (query.storeChannel?.trim()) {
      where.storeChannel = { contains: query.storeChannel.trim(), mode: 'insensitive' };
    }
    if (query.linkStatus === 'linked') where.outboundOrderId = { not: null };
    if (query.linkStatus === 'unlinked') where.outboundOrderId = null;

    appendOmsOrderFieldFilters(query, where, andParts, { hideCarrier: resolveOmsActorRole(user.role) === 'client' });

    const fromDate = query.createdFrom ? new Date(`${query.createdFrom}T00:00:00.000Z`) : undefined;
    const toDate = query.createdTo ? new Date(`${query.createdTo}T23:59:59.999Z`) : undefined;
    const dateCondition = buildOmsOrderDateWhere(query.dateMode ?? 'created', fromDate, toDate);
    if (dateCondition) {
      andParts.push(dateCondition);
    }

    if (andParts.length > 0) where.AND = andParts;
    return where;
  }

  /**
   * Counts for the general-status cards and processing operational-stage chips.
   * Uses the same list filters except status and operational stage, so the cards
   * stay stable while the user switches those two nav filters.
   */
  async statusNavCounts(user: AuthPrincipal, query: ListOmsOrdersQueryDto) {
    const baseQuery = {
      ...query,
      status: undefined,
      operationalStage: undefined,
      failedAttempt: undefined,
    };
    const where = this.buildListWhere(user, baseQuery);

    return withTenantRls(this.prisma, user, async (tx) => {
      const grouped = await tx.omsOrder.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      });

      const byStatus: Record<string, number> = {};
      for (const key of OMS_NAV_STATUS_KEYS) byStatus[key] = 0;

      let total = 0;
      for (const row of grouped) {
        const n = row._count._all;
        total += n;
        const bucket = omsNavStatusBucket(row.status);
        byStatus[bucket] = (byStatus[bucket] ?? 0) + n;
      }

      const stageCounts = await Promise.all(
        OMS_OPERATIONAL_STAGE_VALUES.map((stage) =>
          tx.omsOrder.count({
            where: { AND: [where, buildOperationalStageWhere(stage)] },
          }),
        ),
      );

      const stages = Object.fromEntries(
        OMS_OPERATIONAL_STAGE_VALUES.map((stage, index) => [stage, stageCounts[index] ?? 0]),
      ) as Record<(typeof OMS_OPERATIONAL_STAGE_VALUES)[number], number>;

      // M1-01 (D-127): the "With a failed attempt" sub-count of the Out for delivery card.
      byStatus.out_for_delivery_failed_attempt = await tx.omsOrder.count({
        where: {
          AND: [where, failedAttemptOrFollowUpWhere()],
        },
      });

      return { total, byStatus, stages };
    });
  }

  async list(user: AuthPrincipal, query: ListOmsOrdersQueryDto) {
    const where = this.buildListWhere(user, query);
    const groupKeys = parseOmsGroupBy(query.groupBy);

    return withTenantRls(this.prisma, user, async (tx) => {
      const total = await tx.omsOrder.count({ where });
      // Owner 2026-12-07: with group-by levels the whole filtered list is sorted by them (up to
      // OMS_GROUP_SORT_MAX orders), so a group is never split by the page boundary.
      const groupedAcrossPages = groupKeys.length > 0 && total <= OMS_GROUP_SORT_MAX;
      const items = groupedAcrossPages
        ? sortByOmsGroups(
            await tx.omsOrder.findMany({ where, orderBy: { createdAt: 'desc' }, include: ORDER_INCLUDE }),
            groupKeys,
            (o) => serializeOmsOrderListItem(o),
          ).slice(query.offset ?? 0, (query.offset ?? 0) + (query.limit ?? 50))
        : await tx.omsOrder.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            include: ORDER_INCLUDE,
            take: query.limit,
            skip: query.offset,
          });
      // M1-07 (D-131.1): the "Edited by client" mark, derived from the order history (one query per page).
      const waitingIds = items
        .filter((o) => o.status === OmsOrderStatus.confirmed_waiting_for_admin_approval)
        .map((o) => o.id);
      const editedIds = new Set<string>();
      if (waitingIds.length) {
        const edited = await tx.omsOrderEvent.findMany({
          where: { omsOrderId: { in: waitingIds }, eventType: 'order.client_edited' },
          select: { omsOrderId: true },
          distinct: ['omsOrderId'],
        });
        for (const e of edited) if (e.omsOrderId) editedIds.add(e.omsOrderId);
      }
      return {
        items: items.map((o) => ({ ...serializeOmsOrderListItem(o), editedByClient: editedIds.has(o.id) })),
        total,
        limit: query.limit,
        offset: query.offset,
        /** True when the group-by levels sorted the whole list (false above OMS_GROUP_SORT_MAX). */
        groupedAcrossPages,
      };
    });
  }

  /** Same filters as list(), capped for CSV export (no pagination window). */
  async listForExport(
    user: AuthPrincipal,
    query: ListOmsOrdersQueryDto,
    opts: { maxRows: number; ids?: string[] },
  ) {
    if (opts.ids?.length) {
      const unique = Array.from(new Set(opts.ids.map((id) => id.trim()).filter(Boolean)));
      const { limit: _l, offset: _o, ...queryNoPage } = query as typeof query & {
        limit?: number;
        offset?: number;
      };
      const where = {
        ...this.buildListWhere(user, queryNoPage as typeof query),
        id: { in: unique.slice(0, opts.maxRows) },
      };
      return withTenantRls(this.prisma, user, async (tx) => {
        const rows = await tx.omsOrder.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          include: ORDER_INCLUDE,
        });
        return {
          items: withGroupLabels(rows, parseOmsGroupBy(query.groupBy)),
          total: rows.length,
          truncated: unique.length > rows.length,
        };
      });
    }
    const where = this.buildListWhere(user, query);
    return withTenantRls(this.prisma, user, async (tx) => {
      const total = await tx.omsOrder.count({ where });
      const rows = await tx.omsOrder.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: ORDER_INCLUDE,
        take: opts.maxRows,
      });
      return {
        items: withGroupLabels(rows, parseOmsGroupBy(query.groupBy)),
        total,
        truncated: total > rows.length,
      };
    });
  }

  resolveImportCompanyId(user: AuthPrincipal, companyId?: string): string {
    return this.companyAccess.resolveWriteCompanyId(user, companyId);
  }

  async findExistingByExternalReference(
    user: AuthPrincipal,
    companyId: string,
    externalReference: string,
  ) {
    this.companyAccess.assertCompanyAccess(user, companyId);
    return withTenantRls(this.prisma, user, async (tx) =>
      tx.omsOrder.findFirst({
        where: {
          companyId,
          externalReference: { equals: externalReference, mode: 'insensitive' },
        },
        select: { id: true, orderNumber: true },
      }),
    );
  }

  /**
   * M2-04: orders without a ref can't be matched by ref. An order with the same recipient phone,
   * the same ship day and the same products is probably the same order imported twice.
   */
  async findPossibleDuplicateOrders(
    user: AuthPrincipal,
    companyId: string,
    match: { recipientPhone: string; requiredShipDate: string; productIds: string[] },
  ): Promise<Array<{ orderNumber: string }>> {
    this.companyAccess.assertCompanyAccess(user, companyId);
    const wanted = [...new Set(match.productIds)].sort();
    const rows = await withTenantRls(this.prisma, user, async (tx) =>
      tx.omsOrder.findMany({
        where: {
          companyId,
          recipientPhone: match.recipientPhone,
          requiredShipDate: new Date(match.requiredShipDate),
          status: { notIn: [OmsOrderStatus.cancelled, OmsOrderStatus.rejected] },
        },
        select: { orderNumber: true, lines: { select: { productId: true } } },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    );
    return rows
      .filter((r) => {
        const have = [...new Set(r.lines.map((l) => l.productId))].sort();
        return have.length === wanted.length && have.every((id, i) => id === wanted[i]);
      })
      .map((r) => ({ orderNumber: r.orderNumber }));
  }

  async findExistingByOrderNumber(user: AuthPrincipal, companyId: string, orderNumber: string) {
    this.companyAccess.assertCompanyAccess(user, companyId);
    return withTenantRls(this.prisma, user, async (tx) =>
      tx.omsOrder.findFirst({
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

  /** D-166: the currency an import file must be in now. */
  newOrderCurrency(): Promise<OrderCurrency> {
    return currentOrderCurrency(this.prisma);
  }

  /** M2-04: the trader's active products for the SKU drop-down of the import template. */
  async listProductsForImportTemplate(companyId: string): Promise<Array<{ sku: string; name: string }>> {
    return this.prisma.product.findMany({
      where: { companyId, status: 'active' },
      select: { sku: true, name: true },
      orderBy: { sku: 'asc' },
      take: 5000,
    });
  }

  /**
   * Reuse create-path business checks without writing (import validate phase).
   * Throws the same BadRequest/NotFound as create would.
   */
  async assertImportCreateReady(user: AuthPrincipal, dto: CreateOmsOrderDto): Promise<void> {
    const companyId = this.companyAccess.resolveWriteCompanyId(user, dto.companyId);
    await this.billingAccess.assertOperationalBilling(companyId);
    assertCalendarDateNotBeforeToday(dto.requiredShipDate, 'Required ship date');
    assertAndNormalizeRecipientContact(dto);
    assertOmsCreatePaymentMethodRequired(dto.paymentMethod);
    // M2-08: the street is optional — no street check here.
    if (dto.outboundOrderId) {
      await this.assertOutboundLinkable(user, dto.outboundOrderId, companyId, undefined, dto.currency);
    }
    const seenProductIds = new Set<string>();
    for (const l of dto.lines) {
      if (seenProductIds.has(l.productId)) {
        throw new BadRequestException('Duplicate product lines are not allowed in a single order.');
      }
      seenProductIds.add(l.productId);
    }
    // FIN-0013: the import preview refuses what create would refuse.
    assertOrderPayment(dto.paymentMethod, orderAmountFromLines(dto.lines));
    const resolved = await resolveOmsDeliveryLocation(this.geo, {
      governorate: dto.city,
      city: dto.district,
      neighborhood: dto.addressLine1,
      street: dto.addressLine2,
    });
    if (!resolved.complete) {
      const errorMsg =
        resolved.reasons.governorate ||
        resolved.reasons.city ||
        resolved.reasons.neighborhood ||
        resolved.reasons.address ||
        'Delivery address is invalid.';
      throw new BadRequestException(errorMsg);
    }
    const destination = composeDestinationAddress(dto);
    if (!destination) {
      throw new BadRequestException(
        'Destination address is required (address line / city / destination).',
      );
    }
    const productIds = Array.from(new Set(dto.lines.map((l) => l.productId)));
    const products = await this.prisma.product.findMany({
      where: { id: { in: productIds } },
      select: {
        id: true,
        companyId: true,
        status: true,
        uom: true,
        sku: true,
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
    // Owner 2026-12-13: a product without weight and dimensions no longer refuses the order; the
    // order is accepted and waits at approval until it is measured (assertOrderMeasuredForApproval).
    const productById = new Map(products.map((p) => [p.id, p]));
    for (const l of dto.lines) {
      const p = productById.get(l.productId)!;
      assertDiscreteUomPositiveIntegerQuantity(p.uom, l.requestedQuantity, 'Requested quantity');
    }
    const shippingMethod = dto.shippingMethod ?? null;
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
      shippingWeightKg: dto.shippingWeightKg,
      shippingVolumeCbm: dto.shippingVolumeCbm,
      shippingPhoneCountry: dto.shippingPhoneCountry,
      babelNeighbourhoodId: dto.babelNeighbourhoodId,
    };
    assertShippingIntentReady(shippingFields);
    // Stock is gated at admin Approve — create/import may proceed without available qty.
  }

  async create(
    user: AuthPrincipal,
    dto: CreateOmsOrderDto,
    opts?: {
      provisionOutbound?: boolean;
      bulkImport?: { batchId: string; externalReference?: string };
      needsInformation?: boolean;
    },
  ) {
    const companyId = this.companyAccess.resolveWriteCompanyId(user, dto.companyId);
    await this.billingAccess.assertOperationalBilling(companyId);
    assertCalendarDateNotBeforeToday(dto.requiredShipDate, 'Required ship date');
    const contact = assertAndNormalizeRecipientContact(dto);
    const bulkImport = opts?.bulkImport;
    const needsInformation = !!opts?.needsInformation;
    const provisionOutbound =
      !bulkImport && !!opts?.provisionOutbound && !dto.outboundOrderId;

    if (!needsInformation) {
      assertOmsCreateContactAndAddressRequired({
        recipientName: contact.recipientName ?? dto.recipientName,
        recipientPhone: contact.recipientPhone ?? dto.recipientPhone,
        city: dto.city,
        district: dto.district,
        addressLine1: dto.addressLine1,
      });
      assertOmsCreatePaymentMethodRequired(dto.paymentMethod);
    }

    if (dto.outboundOrderId) {
      await this.assertOutboundLinkable(user, dto.outboundOrderId, companyId, undefined, dto.currency);
    }

    let canonicalCity = dto.city?.trim() || null;
    let canonicalDistrict = dto.district?.trim() || null;
    let canonicalAddressLine1 = dto.addressLine1?.trim() || null;
    let canonicalAddressLine2 = dto.addressLine2?.trim() || null;
    let canonicalLat: number | null =
      dto.shippingReceiverLat != null && Number.isFinite(Number(dto.shippingReceiverLat))
        ? Number(dto.shippingReceiverLat)
        : null;
    let canonicalLng: number | null =
      dto.shippingReceiverLng != null && Number.isFinite(Number(dto.shippingReceiverLng))
        ? Number(dto.shippingReceiverLng)
        : null;

    if (!needsInformation) {
      // M2-08: the street is optional; the location (governorate, city, neighbourhood) is not.
      const resolved = await resolveOmsDeliveryLocation(this.geo, {
        governorate: dto.city,
        city: dto.district,
        neighborhood: dto.addressLine1,
        street: dto.addressLine2,
      });
      if (!resolved.complete) {
        const errorMsg =
          resolved.reasons.governorate ||
          resolved.reasons.city ||
          resolved.reasons.neighborhood ||
          resolved.reasons.address ||
          'Delivery address is invalid.';
        throw new BadRequestException(errorMsg);
      }
      canonicalCity = resolved.city;
      canonicalDistrict = resolved.district;
      canonicalAddressLine1 = resolved.addressLine1;
      canonicalAddressLine2 = resolved.addressLine2;

      // Validate supplied coordinates against the resolved geographic location
      if (canonicalLat != null && canonicalLng != null) {
        const boundary = await this.geo.lookupBoundary({
          governorate: canonicalCity,
          city: canonicalDistrict,
          neighborhood: canonicalAddressLine1,
        });
        const clientPoint = { lat: canonicalLat, lng: canonicalLng };
        let coordsValid = false;
        if (boundary && this.geo.containsPoint(boundary, clientPoint)) {
          coordsValid = true;
        } else if (resolved.lat != null && resolved.lng != null) {
          const distKm = haversineDistanceKm(clientPoint, { lat: resolved.lat, lng: resolved.lng });
          if (distKm <= 35) {
            coordsValid = true;
          }
        }
        if (!coordsValid) {
          throw new BadRequestException(
            `Supplied coordinates (${canonicalLat}, ${canonicalLng}) do not match the resolved delivery location (${canonicalCity}, ${canonicalDistrict}).`,
          );
        }
      } else {
        canonicalLat = resolved.lat;
        canonicalLng = resolved.lng;
      }
    }

    let destination = composeDestinationAddress({
      city: canonicalCity ?? undefined,
      district: canonicalDistrict ?? undefined,
      addressLine1: canonicalAddressLine1 ?? undefined,
      addressLine2: canonicalAddressLine2 ?? undefined,
    });
    if (!destination && dto.outboundOrderId) {
      const linked = await this.outbound.findById(dto.outboundOrderId, user);
      destination = linked.destinationAddress?.trim() || 'Linked outbound order';
    }
    if (!destination) {
      if (needsInformation) {
        destination = 'Shipping/Delivery information is incomplete.';
      } else {
        throw new BadRequestException(
          'Destination address is required (address line / city / destination).',
        );
      }
    }

    const productIds = Array.from(new Set(dto.lines.map((l) => l.productId)));
    const products = await this.prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, companyId: true, status: true, uom: true, sku: true, weightKg: true, lengthCm: true, widthCm: true, heightCm: true, volumeCbm: true },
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
    // Owner 2026-12-13: a product without weight and dimensions no longer refuses the order; the
    // order is accepted and waits at approval until it is measured (assertOrderMeasuredForApproval).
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
      shippingReceiverLat: canonicalLat,
      shippingReceiverLng: canonicalLng,
      shippingPackageType: dto.shippingPackageType,
      shippingContents: dto.shippingContents,
      shippingDeliveryType: dto.shippingDeliveryType,
      shippingPickupType: dto.shippingPickupType,
      shippingPayer: dto.shippingPayer,
      shippingWeightKg,
      shippingVolumeCbm,
      shippingPhoneCountry:
        contact.shippingPhoneCountry !== undefined
          ? contact.shippingPhoneCountry
          : dto.shippingPhoneCountry,
    };
    assertShippingIntentReady(shippingFields);
    await this.shipping.assertLiveCarrierSelection({
      fields: shippingFields,
      governorate: canonicalCity ?? undefined,
      city: canonicalDistrict ?? undefined,
      neighborhood: canonicalAddressLine1 ?? undefined,
    });

    // Stock is gated at admin Approve — create may proceed without available qty.
    // Soft-hold reservation happens only when outbound is generated on approve.

    const linesWithTotals = dto.lines.map((l) => {
      const qty = new Prisma.Decimal(l.requestedQuantity);
      const unitPrice = storedUnitPrice(dto.paymentMethod, l.unitPrice);
      const discount =
        l.discountAmount != null ? new Prisma.Decimal(l.discountAmount) : new Prisma.Decimal(0);
      const lineTotal =
        unitPrice != null
          ? Prisma.Decimal.max(0, unitPrice.mul(qty).sub(discount))
          : null;
      return { ...l, qty, unitPrice, lineTotal };
    });

    const linesSum = linesWithTotals.reduce(
      (sum, l) => (l.lineTotal != null ? sum.add(l.lineTotal) : sum),
      new Prisma.Decimal(0),
    );
    const shippingFee =
      dto.shippingFee != null ? new Prisma.Decimal(dto.shippingFee) : new Prisma.Decimal(0);
    // D-147: subtotal = products only; the shipping fee is never added to it (nor to COD).
    const subtotal = linesSum;
    // COD is merchandise collection only — shipping fee is client billing, not receiver COD.
    const derivedCod = dto.paymentMethod === 'COD' ? linesSum : null;
    // FIN-0013: every new order has a payment method, and an amount above 0 unless it is prepaid (D-159).
    assertOrderPayment(dto.paymentMethod, linesSum);

    const codStatus = deriveCodStatus(dto.paymentMethod, derivedCod);
    const now = new Date();
    // Backend-enforced create rules (not a frontend shortcut):
    // - Explicit provisionOutbound → processing + outbound
    // - Default (admin, client, CSV import) → waiting_for_confirmation (no outbound)
    // - Explicit outbound link (legacy) → draft
    const initialStatus = dto.outboundOrderId
      ? OmsOrderStatus.draft
      : provisionOutbound
        ? OmsOrderStatus.processing
        : OmsOrderStatus.waiting_for_confirmation;

    if (bulkImport && dto.externalReference?.trim()) {
      const existing = await this.findExistingByExternalReference(
        user,
        companyId,
        dto.externalReference.trim(),
      );
      if (existing) {
        throw new BadRequestException(
          `Order with external_reference "${dto.externalReference.trim()}" already exists (${existing.orderNumber}).`,
        );
      }
    }

    const order = await withTenantRls(this.prisma, user, async (tx) => {
      const money = await newOrderMoney(tx, dto.currency);
      assertWholeLiraLines(money.currency, dto.lines);
      if (dto.shippingFee != null) assertMaySetDollarFee(money.currency, user);
      const created = await tx.omsOrder.create({
        data: {
          companyId,
          outboundOrderId: dto.outboundOrderId,
          status: initialStatus,
          destinationAddress: destination,
          requiredShipDate: new Date(dto.requiredShipDate),
          carrier: dto.carrier,
          clientReference: dto.clientReference,
          notes: dto.notes,
          requiresPacking: dto.requiresPacking !== false,
          recipientName:
            contact.recipientName !== undefined ? contact.recipientName : dto.recipientName,
          recipientPhone:
            contact.recipientPhone !== undefined ? contact.recipientPhone : dto.recipientPhone,
          city: canonicalCity,
          district: canonicalDistrict,
          addressLine1: canonicalAddressLine1,
          addressLine2: canonicalAddressLine2,
          deliveryInstructions: dto.deliveryInstructions,
          paymentMethod: dto.paymentMethod,
          subtotal,
          shippingFee: dto.shippingFee != null ? shippingFee : undefined,
          codAmount: derivedCod ?? undefined,
          currency: money.currency,
          feeEstimateRate: money.feeEstimateRate,
          codStatus: codStatus ?? undefined,
          storeChannel: dto.storeChannel,
          externalReference: dto.externalReference,
          needsInformation,
          importBatchId: bulkImport?.batchId,
          ...shippingPrismaData(shippingFields),
          submittedAt:
            initialStatus === OmsOrderStatus.waiting_for_confirmation ||
            initialStatus === OmsOrderStatus.processing
              ? now
              : undefined,
          confirmedAt: provisionOutbound ? now : undefined,
          approvedAt: provisionOutbound ? now : undefined,
          approvedBy: provisionOutbound ? user.id : undefined,
          createdBy: user.id,
          lines: {
            create: linesWithTotals.map((l, idx) => ({
              productId: l.productId,
              requestedQuantity: l.qty,
              specificLotId: l.specificLotId,
              lineNumber: idx + 1,
              unitPrice: l.unitPrice ?? undefined,
              lineTotal: l.lineTotal ?? undefined,
              discountAmount:
                l.discountAmount != null ? new Prisma.Decimal(l.discountAmount) : undefined,
            })),
          },
        },
        include: ORDER_INCLUDE,
      });

      await this.events.record(tx, {
        omsOrderId: created.id,
        outboundOrderId: created.outboundOrderId ?? undefined,
        companyId: created.companyId,
        eventType: 'oms.created',
        createdBy: user.id,
        payload: {
          linkedOutbound: !!created.outboundOrderId,
          status: created.status,
          provisionOutbound,
          bulkImport: !!bulkImport,
          importBatchId: bulkImport?.batchId,
          needsInformation,
        },
      });

      if (created.status === OmsOrderStatus.waiting_for_confirmation) {
        await this.events.record(tx, {
          omsOrderId: created.id,
          companyId: created.companyId,
          eventType: 'order.waiting_for_confirmation',
          createdBy: user.id,
        });
      }

      if (bulkImport) {
        await this.events.record(tx, {
          omsOrderId: created.id,
          companyId: created.companyId,
          eventType: 'oms.bulk_imported',
          createdBy: user.id,
          payload: {
            batchId: bulkImport.batchId,
            externalReference: bulkImport.externalReference ?? dto.externalReference ?? null,
            status: created.status,
            needsInformation,
          },
        });
      }

      // FIN-0025: the shared fee step; D-004 fixes the fee only when the order leaves the warehouse.
      await this.shippingFees.syncClientRate(tx, created.id, { lock: false });

      if (provisionOutbound) {
        await this.sync.createOutboundFromOms(tx, {
          omsOrderId: created.id,
          actorUserId: user.id,
        });
        return tx.omsOrder.findUnique({ where: { id: created.id }, include: ORDER_INCLUDE });
      }

      if (
        created.outboundOrderId &&
        this.allocation.isEnabled() &&
        dto.warehouseId
      ) {
        await this.allocateLinkedOutbound(tx, user, created.id, created.outboundOrderId, {
          warehouseId: dto.warehouseId,
        });
        return tx.omsOrder.findUnique({ where: { id: created.id }, include: ORDER_INCLUDE });
      }

      return created;
    });

    if (!order) throw new NotFoundException('Order not found.');
    if (order.outboundOrderId && provisionOutbound) {
      this.realtime.emitOutboundOrderCreated(order.companyId, {
        orderId: order.outboundOrderId,
        status: 'draft',
      });
    }
    this.emitOms('oms.created', order.companyId, order.id, order.status);
    await this.audit.logBestEffort(
      this.audit.fromPrincipal(user, {
        action: 'OMS_ORDER_CREATED',
        resourceType: 'oms_order',
        resourceId: order.id,
        companyId: order.companyId,
        newState: {
          id: order.id,
          orderNumber: order.orderNumber,
          status: order.status,
        },
      }),
    );
    return serializeOmsOrder(order);
  }

  async confirm(id: string, user: AuthPrincipal, opts?: { quiet?: boolean; strict?: boolean }) {
    const quiet = opts?.quiet === true;
    const strict = opts?.strict === true;
    const existing = await this.resolveOrder(id, user);
    const actor = resolveOmsActorRole(user.role);
    const action = actor === 'client' ? 'client_confirm' : 'admin_confirm';

    // Strict (admin HTTP confirm): repeating confirm on an already-confirmed order is an illegal transition.
    if (strict && existing.status === OmsOrderStatus.confirmed_waiting_for_admin_approval) {
      throw new InvalidStateException('Order is already confirmed.');
    }
    // Idempotent client confirm
    if (
      actor === 'client' &&
      existing.status === OmsOrderStatus.confirmed_waiting_for_admin_approval
    ) {
      return serializeOmsOrder(existing);
    }
    // Idempotent confirm if already confirmed_waiting_for_admin_approval
    if (
      existing.status === OmsOrderStatus.confirmed_waiting_for_admin_approval
    ) {
      return serializeOmsOrder(existing);
    }

    // Confirm never provisions outbound or checks stock — Approve is the stock gate.
    const next = assertOmsTransition(existing.status, action, actor);

    const updated = await withTenantRls(this.prisma, user, async (tx) => {
      // Compare-and-set: parallel confirms → one wins, the rest are refused.
      const claimed = await tx.omsOrder.updateMany({
        where: { id: existing.id, status: existing.status },
        data: { status: next, confirmedAt: new Date() },
      });
      if (claimed.count !== 1) {
        throw new InvalidStateException('Order changed state concurrently; refresh and retry.');
      }
      const row = await tx.omsOrder.update({
        where: { id: existing.id },
        data: {
          status: next,
          confirmedAt: new Date(),
        },
        include: ORDER_INCLUDE,
      });
      await this.events.record(tx, {
        omsOrderId: row.id,
        companyId: row.companyId,
        eventType: 'oms.confirmed',
        createdBy: user.id,
        payload: { via: action, omsStatus: next },
      });
      return row;
    });
    if (!quiet) {
      this.emitOms('oms.confirmed', updated.companyId, updated.id, updated.status);
    }
    if (updated.status === OmsOrderStatus.confirmed_waiting_for_admin_approval) {
      await this.notifications
        ?.notifyAdminsOmsPendingApproval({
          companyName: updated.company?.name,
          orderId: updated.id,
          orderNumber: updated.orderNumber,
        })
        .catch(() => undefined);
    }
    return serializeOmsOrder(updated);
  }

  async approve(
    id: string,
    user: AuthPrincipal,
    dto: ApproveOmsOrderDto = {},
    opts?: { quiet?: boolean; skipStockCheck?: boolean; strict?: boolean },
  ) {
    const quiet = opts?.quiet === true;
    const strict = opts?.strict === true;
    const skipStockCheck = opts?.skipStockCheck === true;
    const existing = await this.resolveOrder(id, user);
    if (dto.shippingFee != null) assertMaySetDollarFee(storedCurrency(existing.currency), user);

    if (existing.needsInformation) {
      throw new InvalidStateException(
        'This order is incomplete. Shipping/Delivery information must be completed before approval.',
      );
    }
    // FIN-0013: an order without a payment method or with an amount of 0 (COD 0) never leaves.
    assertOrderPayment(
      existing.paymentMethod,
      existing.paymentMethod === 'COD' ? existing.codAmount : orderAmountFromLines(existing.lines),
    );

    // Idempotent: already processing with outbound linked.
    if (
      (existing.status === OmsOrderStatus.processing ||
        existing.status === OmsOrderStatus.pending) &&
      existing.outboundOrderId
    ) {
      // Strict (single-order HTTP approve): a repeat/parallel approve is refused so exactly one call wins.
      if (strict) {
        throw new InvalidStateException('Order is already approved.');
      }
      return serializeOmsOrder(existing);
    }

    assertOmsTransition(existing.status, 'admin_approve', 'admin');
    // Owner 2026-12-13: accepted with unmeasured products, the order waits here until they are measured.
    assertOrderMeasuredForApproval(existing.lines.map((l) => l.product));

    if (!skipStockCheck) {
      const products = existing.lines.map((l) => ({
        id: l.productId,
        sku: l.product?.sku ?? l.productId,
      }));
      await this.assertSufficientStockForLines(
        existing.companyId,
        existing.lines.map((l) => ({
          productId: l.productId,
          requestedQuantity: Number(l.requestedQuantity),
        })),
        products,
      );
    }

    const created = await withTenantRls(this.prisma, user, async (tx) => {
      // Compare-and-set guard: takes the row lock; a concurrent approve waits, then
      // matches no row (outbound already linked / status moved) and is refused.
      const claimed = await tx.omsOrder.updateMany({
        where: {
          id: existing.id,
          outboundOrderId: null,
          status: existing.status,
        },
        data: { updatedAt: new Date() },
      });
      if (claimed.count !== 1) {
        if (strict) throw new InvalidStateException('Order is already approved or changed state.');
        const again = await tx.omsOrder.findUnique({ where: { id: existing.id }, include: ORDER_INCLUDE });
        if (again?.outboundOrderId) return again;
        throw new InvalidStateException('Order changed state concurrently; retry.');
      }
      // FIN-0024: approval is never blocked by the fee; a missing fee is marked (D-009) and the fee
      // is fixed only when the order leaves the warehouse (D-004).
      const rated = await this.shippingFees.syncClientRate(tx, existing.id, { lock: false });
      if (!rated.applied && rated.reason !== 'already_applied' && dto.shippingFee != null) {
        const linesSum = existing.lines.reduce((sum, l) => {
          if (l.lineTotal != null) return sum.add(l.lineTotal);
          if (l.unitPrice != null) return sum.add(l.unitPrice.mul(l.requestedQuantity));
          return sum;
        }, new Prisma.Decimal(0));
        const ship = new Prisma.Decimal(dto.shippingFee);
        const subtotal = linesSum; // D-147: products only
        await tx.omsOrder.update({
          where: { id: existing.id },
          data: {
            shippingFee: ship,
            subtotal,
            // Keep COD on merchandise lines only when fee is set at approve.
            // M1-07 (D-131.2): a COD amount typed by hand is never replaced.
            codAmount:
              existing.paymentMethod === 'COD' && !existing.codAmountManual
                ? linesSum
                : existing.codAmount ?? undefined,
            clientShippingRateBreakdown: { manualOverride: true, source: 'approve', newFee: ship.toString() },
          },
        });
        // A fee entered at approve answers the "fee missing" marker.
        await resolveOpenMissingValue(tx, {
          entityType: 'oms_order',
          entityId: existing.id,
          field: SHIPPING_FEE_FIELD,
          value: ship.toFixed(2),
          userId: user.id,
        });
      }

      const outbound = await this.sync.createOutboundFromOms(tx, {
        omsOrderId: existing.id,
        actorUserId: user.id,
      });

      if (quiet) {
        return {
          id: existing.id,
          orderNumber: existing.orderNumber,
          outboundOrderId: outbound.outboundOrderId,
          status: OmsOrderStatus.processing,
          companyId: existing.companyId,
        };
      }

      return tx.omsOrder.findUnique({ where: { id: existing.id }, include: ORDER_INCLUDE });
    });

    if (!created) throw new NotFoundException('Order not found.');
    await this.notifications
      ?.dismissPendingAdminNotifications('oms_order', existing.id)
      .catch(() => undefined);
    if (!quiet && 'outboundOrderId' in created && created.outboundOrderId) {
      this.realtime.emitOutboundOrderCreated(created.companyId, {
        orderId: created.outboundOrderId,
        status: 'draft',
      });
    }
    if (!quiet && 'lines' in created) {
      this.emitOms('oms.approved', created.companyId, created.id, created.status);
      return serializeOmsOrder(created as any);
    }
    return created as any;
  }

  async reject(id: string, user: AuthPrincipal, dto: RejectOmsOrderDto = {}) {
    const existing = await this.resolveOrder(id, user);
    assertOmsTransition(existing.status, 'reject', 'admin');
    // FIN-0181: a reject is a staff cancel and needs a reason.
    const reason = normalizeCancelReason(dto.reason, true)!;

    const updated = await withTenantRls(this.prisma, user, async (tx) => {
      const claimed = await tx.omsOrder.updateMany({
        where: { id: existing.id, status: existing.status },
        data: { updatedAt: new Date() },
      });
      if (claimed.count !== 1) {
        throw new InvalidStateException('Order changed state concurrently; refresh and retry.');
      }
      await this.cancellation!.cancelInTx(tx, {
        order: existing,
        actor: { kind: 'staff', principal: user },
        source: 'reject',
        reason,
        extraOrderData: { rejectedAt: new Date(), rejectedBy: user.id, rejectionReason: reason },
      });
      return tx.omsOrder.findUniqueOrThrow({ where: { id: existing.id }, include: ORDER_INCLUDE });
    });

    this.emitOms('oms.cancelled', updated.companyId, updated.id, updated.status);
    await this.notifications
      ?.dismissPendingAdminNotifications('oms_order', updated.id)
      .catch(() => undefined);
    void this.notifications?.notifyAdminsCancelledLiveShipments?.()?.catch(() => undefined);
    return serializeOmsOrder(updated);
  }

  /**
   * M1-01 (D-127): "record failed attempt". A failed attempt is a movement entry, never a status:
   * the order stays Out for delivery. Same route and method name as the old "mark failed delivery".
   */
  async markFailedDelivery(id: string, user: AuthPrincipal, comment?: string) {
    const existing = await this.resolveOrder(id, user);
    if (!FAILED_ATTEMPT_ALLOWED_STATUSES.has(existing.status)) {
      throw new InvalidStateException(
        'A failed attempt can only be recorded while the order is out for delivery.',
      );
    }
    const note = comment?.trim().slice(0, 500) || null;

    await withTenantRls(this.prisma, user, async (tx) => {
      // Owner 2026-12-11: a failed attempt may repeat, but not after the shipment was closed.
      await assertStaffMovementAllowedInTx(tx, existing, staffMovementLabel('failed_attempt')!);
      const entry = await recordMovementEntryInTx(tx, {
        omsOrderId: existing.id,
        companyId: existing.companyId,
        eventType: FAILED_ATTEMPT_EVENT_TYPE,
        normalizedStatus: FAILED_ATTEMPT_NORMALIZED_STATUS,
        label: staffMovementLabel('failed_attempt')?.ar ?? null,
        comment: note,
        sourceType: 'staff',
        actorId: user.id,
      });
      await this.events.record(tx, {
        omsOrderId: existing.id,
        outboundOrderId: existing.outboundOrderId ?? undefined,
        companyId: existing.companyId,
        eventType: 'order.failed_attempt',
        createdBy: user.id,
        payload: { comment: note, movementEntryId: entry?.id ?? null, actor: { id: user.id, email: user.email ?? null } },
      });
    });
    this.emitOms('order.failed_attempt', existing.companyId, existing.id, existing.status);
    // Owner 2026-12-08: after the transaction, not awaited, so it never fails or slows the action.
    void this.notifications?.notifyAdminsOmsDeliveryFailed?.(existing.id)?.catch(() => undefined);

    await this.autoReturn.cancelUnconfirmedDraftReturns({
      omsOrderId: existing.id,
      companyId: existing.companyId,
      reason: 'Auto-cancelled: Field Delivery is not a return.',
    });

    const refreshed = await this.resolveOrder(id, user);
    return serializeOmsOrder(refreshed);
  }

  /**
   * M1-01b (D-127): a staff entry in the shipment-movement log, picked from the built-in labels, with an
   * optional internal comment (trimmed, at most 500 characters). Also for manual (own-driver) shipping.
   * It never changes the main status, the outbound, the COD or the returns. `failed_attempt` goes through
   * the same path as the "Record failed attempt" button.
   */
  async addMovementEntry(
    id: string,
    user: AuthPrincipal,
    input: {
      labelKey?: string | null;
      customLabel?: string | null;
      comment?: string | null;
      /** D-145: show the comment to the client too (never for a failed attempt). */
      commentForClient?: boolean | null;
    },
  ) {
    const hasKey = input?.labelKey !== undefined && input?.labelKey !== null;
    const hasCustom = input?.customLabel !== undefined && input?.customLabel !== null;
    if (hasKey === hasCustom) {
      throw new BadRequestException('Send either a built-in movement label or a custom movement text, not both.');
    }
    let customText: string | null = null;
    if (hasCustom) {
      customText = stripPersonalData(String(input.customLabel).trim()).trim();
      if (customText.length < CUSTOM_MOVEMENT_MIN || customText.length > CUSTOM_MOVEMENT_MAX) {
        throw new BadRequestException(
          `The custom movement text must be ${CUSTOM_MOVEMENT_MIN} to ${CUSTOM_MOVEMENT_MAX} characters.`,
        );
      }
    } else if (!isStaffMovementLabelKey(input.labelKey)) {
      throw new BadRequestException('Choose one of the built-in movement labels.');
    }
    if (input.labelKey === 'failed_attempt') {
      return this.markFailedDelivery(id, user, input.comment ?? undefined);
    }
    const existing = await this.resolveOrder(id, user);
    if (!MOVEMENT_ENTRY_ALLOWED_STATUSES.has(existing.status)) {
      throw new InvalidStateException('A movement entry can only be added after the order left the warehouse.');
    }
    const label: MovementLabel = customText
      ? { key: CUSTOM_MOVEMENT_KEY, ar: customText, en: customText, generic: false }
      : staffMovementLabel(input.labelKey as string)!;
    const note = input.comment?.trim().slice(0, 500) || null;

    let newlyFlagged = false;
    await withTenantRls(this.prisma, user, async (tx) => {
      // Owner 2026-12-11: journey steps once and in order; a custom movement is always allowed.
      if (!customText) await assertStaffMovementAllowedInTx(tx, existing, label);
      const entry = await recordMovementEntryInTx(tx, {
        omsOrderId: existing.id,
        companyId: existing.companyId,
        eventType: STAFF_ENTRY_EVENT_TYPE,
        // The chosen label key is stored here so the label can be rendered in both portals.
        normalizedStatus: customText ? CUSTOM_MOVEMENT_STATUS : label.key,
        label: label.ar,
        comment: note,
        commentForClient: input.commentForClient === true,
        sourceType: 'staff',
        actorId: user.id,
      });
      // M1-03 (D-135): a contact failure may reach N (flag + notification) or a postponement may clear
      // the flag. Never changes the status.
      const followUp = await evaluateContactFailureFollowUp(tx, existing.id);
      newlyFlagged = followUp.flagged;
      await this.events.record(tx, {
        omsOrderId: existing.id,
        outboundOrderId: existing.outboundOrderId ?? undefined,
        companyId: existing.companyId,
        eventType: 'order.movement_entry',
        createdBy: user.id,
        payload: {
          labelKey: label.key,
          labelAr: label.ar,
          labelEn: label.en,
          comment: note,
          commentForClient: Boolean(note) && input.commentForClient === true,
          movementEntryId: entry?.id ?? null,
          actor: { id: user.id, email: user.email ?? null },
        },
      });
    });
    this.emitOms('order.movement_entry', existing.companyId, existing.id, existing.status);
    if (newlyFlagged) {
      await pushFollowUpNotifications(this.prisma as unknown as Prisma.TransactionClient, this.realtime, existing.id);
    }

    const refreshed = await this.resolveOrder(id, user);
    return serializeOmsOrder(refreshed);
  }

  /** M1-03 (D-135): the open "needs follow-up" flag of each order (the client portal gets only yes / no, P-012). */
  async followUpFlagsFor(orderIds: string[]) {
    const map = new Map<string, { flaggedAt: Date; failureCount: number; threshold: number }>();
    if (orderIds.length === 0) return map;
    const rows = await this.prisma.omsOrderFollowUpFlag.findMany({
      where: { omsOrderId: { in: orderIds }, clearedAt: null },
      select: { omsOrderId: true, flaggedAt: true, failureCount: true, threshold: true },
    });
    for (const r of rows) map.set(r.omsOrderId, { flaggedAt: r.flaggedAt, failureCount: r.failureCount, threshold: r.threshold });
    return map;
  }

  /** D-154: the newest movement a client may see of each order of a page (see ShippingTrackingService). */
  latestStoredMovementFor(orders: ReadonlyArray<{ id: string; status: string; outboundOrderId?: string | null }>) {
    return this.shippingTracking.latestStoredMovementFor(orders);
  }

  /** The staff order list: list() plus the "needs follow-up" flag. The client portal uses list(). */
  async listForStaff(user: AuthPrincipal, query: ListOmsOrdersQueryDto) {
    const page = await this.list(user, query);
    const flags = await this.followUpFlagsFor(page.items.map((o) => o.id));
    return { ...page, items: page.items.map((o) => ({ ...o, needsFollowUp: flags.get(o.id) ?? null })) };
  }

  /** The staff order page: findById() plus the "needs follow-up" flag. The client portal uses findById(). */
  async findByIdForStaff(id: string, user: AuthPrincipal) {
    const order = await this.findById(id, user);
    const flags = await this.followUpFlagsFor([order.id]);
    return { ...order, needsFollowUp: flags.get(order.id) ?? null };
  }

  /** M1-03 (D-135): staff clear the open flag after following up. Audited; the status never changes. */
  async markFollowedUp(id: string, user: AuthPrincipal, note?: string | null) {
    const existing = await this.resolveOrder(id, user);
    const result = await withTenantRls(this.prisma, user, (tx) =>
      markOrderFollowedUp(tx, {
        omsOrderId: existing.id,
        companyId: existing.companyId,
        actorId: user.id,
        actorEmail: user.email ?? null,
        note,
      }),
    );
    if (!result.cleared) throw new InvalidStateException('This order has no open follow-up flag.');
    this.emitOms('order.follow_up_cleared', existing.companyId, existing.id, existing.status);
    return this.findByIdForStaff(existing.id, user);
  }

  async markCompleted(_id: string, _user: AuthPrincipal) {
    throw new BadRequestException(
      'Delivered is the terminal success state. There is no separate Completed status.',
    );
  }

  /** Rejects when summed line qty per product exceeds aggregate available stock. */
  async assertSufficientStockForLines(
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
    const skuById = new Map(products.map((p) => [p.id, p.sku]));

    for (const [productId, requested] of requestedByProduct) {
      const available = availMap.get(productId) ?? new Prisma.Decimal(0);
      if (requested.greaterThan(available)) {
        const sku = skuById.get(productId) ?? productId;
        throw new BadRequestException(
          `Cannot approve: insufficient stock for ${sku} (requested ${requested.toString()}, available ${available.toString()}). Create and confirm are allowed without stock; approval requires available quantity.`,
        );
      }
    }
  }

  async findById(id: string, user: AuthPrincipal) {
    const order = await this.resolveOrder(id, user);
    const timeline = await this.events.listForOrder(order.id);
    const reservations = order.outboundOrderId
      ? await this.prisma.stockReservation.findMany({
          where: { outboundOrderId: order.outboundOrderId },
          orderBy: { createdAt: 'asc' },
        })
      : [];
    const actor = resolveOmsActorRole(user.role);
    const revertCancelToStatus = resolvePreviousOmsStatus({
      cancelledFromStatus: order.cancelledFromStatus,
      events: timeline,
    });
    const inboundTraceability = this.traceability
      ? await this.traceability.getTraceabilityForOrder(order.id, user)
      : [];
    let mayRevert = canRevertCancel({
      orderStatus: order.status,
      restoreTo: revertCancelToStatus,
      actor,
    });
    // FIN-0192: a client sees Undo only for a cancel made by its own company.
    if (mayRevert && actor === 'client' && this.cancellation && revertCancelToStatus) {
      const record = await withTenantRls(this.prisma, user, (tx) => this.cancellation!.openRecord(tx, order.id));
      mayRevert = clientMayUndo({ record, clientCompanyId: user.companyId ?? '', restoreTo: revertCancelToStatus }).ok;
    }
    // M1-07 (D-131): what may still be edited, with the reason when it may not (the forms show it).
    const hasCodRecord = !!(await this.prisma.codRecord.findUnique({
      where: { omsOrderId: order.id },
      select: { id: true },
    }));
    // D-138 (A2.1): staff see the carrier cost of ALL the order's shipments (a re-shipped order owes
    // each carrier); the list-only select above keeps just the active one.
    const staffUser = !String(user.role).startsWith('client');
    const costRows =
      staffUser && order.outboundOrderId
        ? await this.prisma.carrierShipment.findMany({
            where: { outboundOrderId: order.outboundOrderId },
            select: SHIPMENT_COST_SELECT,
          })
        : [];
    // D-183: a cost in lira at the rate of the order's settlement, before that at today's as an estimate.
    const costRate = await orderCostRate(this.prisma, [order.id, order.outboundOrderId], costRows);
    const costTotals = costRows.length > 1 ? orderCarrierCostTotals(costRows, costRate) : null;
    return {
      ...serializeOmsOrder(order, costRate),
      ...(costTotals
        ? {
            carrierCostUsd: costTotals.usd == null ? null : Number(costTotals.usd).toFixed(4),
            carrierCostByCurrency: costTotals.byCurrency,
            carrierCostShipments: costTotals.shipments,
            shippingMargin: shippingMargin(order.shippingFee, costTotals.usd),
          }
        : {}),
      cancelledFromStatus: order.cancelledFromStatus ?? null,
      revertCancelToStatus,
      canRevertCancel: mayRevert,
      editedByClient: isEditedByClient(order.status, timeline),
      editRules: this.editRulesFor(order, hasCodRecord, resolveOmsActorRole(user.role) !== 'client'),
      timeline,
      reservations: reservations.map((r) => ({
        ...r,
        quantity: r.quantity.toString(),
      })),
      inboundTraceability,
    };
  }

  /**
   * Owner 2026-12-11: removes a staff movement entry added by mistake (a built-in step, a custom movement
   * or a failed attempt). Allowed for the same people and order statuses as adding one. The row is kept
   * for the audit trail but hidden from both portals, the journey order rules, the follow-up count and
   * the failed-attempt filter. Its timeline line is marked removed (the client no longer sees it) and a
   * staff-only removal event is written. Carrier events cannot be removed. The status never changes.
   */
  async removeMovementEntry(id: string, user: AuthPrincipal, entryId: string) {
    if (isReadOnlyRole(user.role)) {
      throw new ForbiddenException('Your role cannot change the shipment movement.');
    }
    const existing = await this.resolveOrder(id, user);
    if (!MOVEMENT_ENTRY_ALLOWED_STATUSES.has(existing.status)) {
      throw new InvalidStateException('A movement entry can only be removed while the order is out for delivery or returning.');
    }

    await withTenantRls(this.prisma, user, async (tx) => {
      const row = await tx.carrierShipmentEvent.findFirst({
        where: {
          id: entryId,
          omsOrderId: existing.id,
          isCarrierEvent: false,
          eventType: { in: [...REMOVABLE_STAFF_EVENT_TYPES] },
          status: { not: REMOVED_MOVEMENT_ROW_STATUS },
        },
        select: {
          id: true,
          isCarrierEvent: true,
          eventType: true,
          normalizedStatus: true,
          eventDescription: true,
          providerCode: true,
          createdAt: true,
          status: true,
        },
      });
      if (
        !row ||
        row.isCarrierEvent !== false ||
        !(REMOVABLE_STAFF_EVENT_TYPES as readonly string[]).includes(row.eventType) ||
        row.status === REMOVED_MOVEMENT_ROW_STATUS
      ) {
        throw new NotFoundException('This movement entry was not found or cannot be removed.');
      }
      const label = labelForStoredRow(row);
      await tx.carrierShipmentEvent.updateMany({
        where: { id: row.id, status: { not: REMOVED_MOVEMENT_ROW_STATUS } },
        data: { status: REMOVED_MOVEMENT_ROW_STATUS },
      });

      // The timeline line written with the entry: linked by id (new entries) or, for older ones, the
      // event of the same kind written in the same transaction (closest in time, within 10 seconds).
      const orderEventType = row.eventType === FAILED_ATTEMPT_EVENT_TYPE ? 'order.failed_attempt' : 'order.movement_entry';
      const near = await tx.omsOrderEvent.findMany({
        where: {
          omsOrderId: existing.id,
          eventType: orderEventType,
          createdAt: { gte: new Date(row.createdAt.getTime() - 10_000), lte: new Date(row.createdAt.getTime() + 10_000) },
        },
        select: { id: true, payload: true, createdAt: true },
      });
      const payloadOf = (e: { payload: unknown }) => (e.payload && typeof e.payload === 'object' ? (e.payload as Record<string, unknown>) : {});
      const candidates = near.filter((e) => !payloadOf(e).removedAt);
      const linked =
        candidates.find((e) => payloadOf(e).movementEntryId === row.id) ??
        candidates
          .filter((e) => !payloadOf(e).movementEntryId)
          .filter((e) => orderEventType === 'order.failed_attempt' || payloadOf(e).labelKey === label.key)
          .sort(
            (a, b) =>
              Math.abs(a.createdAt.getTime() - row.createdAt.getTime()) - Math.abs(b.createdAt.getTime() - row.createdAt.getTime()),
          )[0];
      const removedAt = new Date().toISOString();
      if (linked) {
        await tx.omsOrderEvent.update({
          where: { id: linked.id },
          data: { payload: { ...payloadOf(linked), removedAt, removedBy: user.id } as Prisma.InputJsonValue },
        });
      }

      await evaluateContactFailureFollowUp(tx, existing.id, { afterRemoval: true });
      await this.events.record(tx, {
        omsOrderId: existing.id,
        outboundOrderId: existing.outboundOrderId ?? undefined,
        companyId: existing.companyId,
        eventType: MOVEMENT_ENTRY_REMOVED_EVENT,
        createdBy: user.id,
        payload: {
          entryId: row.id,
          labelKey: label.key,
          labelAr: label.ar,
          labelEn: label.en,
          actor: { id: user.id, email: user.email ?? null },
        },
      });
    });
    this.emitOms(MOVEMENT_ENTRY_REMOVED_EVENT, existing.companyId, existing.id, existing.status);

    const refreshed = await this.resolveOrder(id, user);
    return serializeOmsOrder(refreshed);
  }

  /**
   * Owner 2026-12-11: the staff labels, each marked whether it can be added now (journey steps once and
   * in order, nothing but a custom movement after a closing step). Staff only: the client service drops it.
   */
  private async staffLabelsWithAvailability(order: { id: string; outboundOrderId?: string | null }) {
    const journey = await loadCurrentJourneyLabels(this.prisma, order);
    const availability = staffMovementAvailability(
      journey.map((l) => l.key),
      STAFF_MOVEMENT_LABELS.map((l) => l.key),
    );
    return STAFF_MOVEMENT_LABELS.map((l) => {
      const check = availability[l.key];
      return check.ok ? { ...l, available: true } : { ...l, available: false, blockedReason: check.reason };
    });
  }

  /**
   * `savedOnly` (D-156): the steps we already stored, without asking the carrier (about a second or more). The
   * client page shows them at once and the live answer replaces them.
   */
  async getShippingMovement(id: string, user: AuthPrincipal, opts: { savedOnly?: boolean } = {}) {
    const order = await this.resolveOrder(id, user);
    const activeShipment = order.outboundOrderId
      ? await this.prisma.carrierShipment.findFirst({
          where: {
            outboundOrderId: order.outboundOrderId,
            ...ACTIVE_CARRIER_SHIPMENT_WHERE,
          },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            status: true,
            supersededAt: true,
            externalAwb: true,
            trackingNumber: true,
            providerCode: true,
            rawResultMeta: true,
            lastErrorSafe: true,
          },
        })
      : null;
    const historicalShipment =
      !activeShipment && order.outboundOrderId
        ? await this.prisma.carrierShipment.findFirst({
            where: { outboundOrderId: order.outboundOrderId },
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              status: true,
              supersededAt: true,
              externalAwb: true,
              trackingNumber: true,
              providerCode: true,
              rawResultMeta: true,
              lastErrorSafe: true,
            },
          })
        : null;

    const providerCode = activeShipment?.providerCode || order.shippingProviderCode;
    const resolvedName = resolveShippingCarrierName({
      carrier: order.carrier,
      shippingProviderCode: providerCode,
      shippingServiceId: order.shippingServiceId || order.outboundOrder?.shippingServiceId,
      outboundOrder: {
        carrier: order.outboundOrder?.carrier,
        shippingProviderCode: order.outboundOrder?.shippingProviderCode,
        shippingServiceId: order.outboundOrder?.shippingServiceId,
        carrierShipments: activeShipment
          ? [
              {
                status: 'created',
                supersededAt: null,
                providerCode: activeShipment.providerCode,
                rawResultMeta: activeShipment.rawResultMeta,
              },
            ]
          : order.outboundOrder?.carrierShipments,
      },
    });

    // M1-01b (D-127): every result also carries the order's stored movement rows (staff entries, store-only
    // catch-up events, events received while a switch was off), labelled with the EMDAD labels, and
    // whether this user may add a staff entry. The client service reduces it to labels only.
    const currentShipmentId = (activeShipment ?? historicalShipment)?.id ?? null;
    const finish = async <R extends { events?: UnifiedShipmentMovementEvent[]; providerCode?: string | null }>(
      result: R,
    ) => {
      const withRows = await this.shippingTracking.withStoredOrderMovement(result, {
        omsOrderId: order.id,
        shipmentId: currentShipmentId,
        providerCode: providerCode || result.providerCode,
      });
      const canAddEntry = MOVEMENT_ENTRY_ALLOWED_STATUSES.has(order.status) && !isReadOnlyRole(user.role);
      return {
        ...withRows,
        // D-145: "reached the delivery city" names the order's delivery city, whoever added it.
        // D-152: a polled return step reads as applied once the order really is in returns.
        events: withDeliveryCity(confirmPolledReturnSteps(withRows.events ?? [], order.status), { city: order.city, district: order.district }),
        canAddEntry,
        ...(canAddEntry ? { staffLabels: await this.staffLabelsWithAvailability(order) } : {}),
      };
    };

    if (historicalShipment) {
      return finish(
        await this.shippingTracking.getLocalShipmentMovement({
          shipment: historicalShipment,
          providerName: resolvedName || order.carrier,
        }),
      );
    }

    const awbPending = isAwbPendingReassignment(activeShipment?.rawResultMeta);
    let lookupAwb = '';
    if (!awbPending && activeShipment) {
      lookupAwb =
        activeShipment.providerCode === SILA_SY_CODE
          ? (activeShipment.externalAwb || '').trim()
          : (activeShipment.externalAwb || activeShipment.trackingNumber || '').trim();
    }

    if (!lookupAwb) {
      return finish({
        providerCode: providerCode || null,
        providerName: resolvedName || order.carrier || null,
        awb: null,
        awbPending: true,
        isDelivered: order.status === 'delivered' || order.status === 'completed',
        events: [] as UnifiedShipmentMovementEvent[],
        message: 'لا توجد بيانات لحركة الشحنة حالياً.',
      });
    }

    if (opts.savedOnly) {
      return finish({
        providerCode: providerCode || null,
        providerName: resolvedName || order.carrier || null,
        awb: lookupAwb,
        isDelivered: order.status === 'delivered' || order.status === 'completed',
        events: [] as UnifiedShipmentMovementEvent[],
      });
    }

    return finish(
      await this.shippingTracking.getShipmentTrackingHistory({
        awb: lookupAwb,
        providerCode,
        carrierName: resolvedName || order.carrier,
      }),
    );
  }

  async update(
    id: string,
    user: AuthPrincipal,
    dto: UpdateOmsOrderDto,
    opts?: { clientEdit?: boolean },
  ) {
    const existing = await this.resolveOrder(id, user);
    const actorRole = resolveOmsActorRole(user.role);

    // D-151 (owner 2026-12-20): staff edit every field in any status; only the client never changes.
    // Clients keep the M1-07 rules (D-131, D-004), enforced here and not only in the form.
    const staff = actorRole !== 'client';
    // D-163: the order keeps its currency; its prices are whole when it is in lira, and its dollar fee is for super admins.
    const currency = storedCurrency(existing.currency);
    assertSameCurrency(dto.currency, existing.currency);
    assertWholeLiraAmount(currency, 'codAmount', dto.codAmount);
    assertWholeLiraLines(currency, dto.lines ?? []);
    if (dto.shippingFee != null) assertMaySetDollarFee(currency, user);
    const editFacts = this.editFactsFor(existing);
    if (dto.codAmount !== undefined && !staff) {
      throw new ForbiddenException('Only warehouse staff can type the COD amount.');
    }
    let plannedLines: PlannedEditLine[] | null = null;
    let plannedProducts: Map<string, { weightKg: unknown; volumeCbm: unknown }> | null = null;
    if (!staff) {
      if (dto.lines !== undefined) {
        const hasCodRecord = !!(await this.prisma.codRecord.findUnique({
          where: { omsOrderId: existing.id },
          select: { id: true },
        }));
        const block = lineEditBlock({ ...editFacts, hasCodRecord });
        if (block) throw new InvalidStateException(block.message);
      }
      const detailsBlock = detailsEditBlock(editFacts);
      if (detailsBlock) throw new InvalidStateException(detailsBlock.message);
    }
    if (dto.codAmount !== undefined && (dto.paymentMethod ?? existing.paymentMethod) !== 'COD') {
      throw new BadRequestException('A COD amount can only be set on a COD order.');
    }
    const openedWith = orderEditVersion(existing as never);
    if (staff && dto.editVersion && dto.editVersion !== openedWith) {
      throw new InvalidStateException(ORDER_CHANGED_MESSAGE);
    }
    // An old ship date may stay on an old order; only a new date must be today or later.
    if (
      staff &&
      dto.requiredShipDate &&
      dto.requiredShipDate.slice(0, 10) !== existing.requiredShipDate?.toISOString().slice(0, 10)
    ) {
      assertCalendarDateNotBeforeToday(dto.requiredShipDate, 'Required ship date');
    }
    const shippingKeysChanged = changedShippingConfigKeys(
      dto,
      existing as unknown as Record<string, unknown>,
    );
    if (dto.lines !== undefined) {
      const checked = await this.validateEditLines(existing, dto.lines, dto.paymentMethod ?? existing.paymentMethod);
      plannedLines = checked.lines;
      plannedProducts = checked.products;
    }
    const changedFields = changedOrderFieldNames(
      existing as unknown as Record<string, unknown>,
      {
        recipientName: dto.recipientName,
        recipientPhone: dto.recipientPhone,
        city: dto.city,
        district: dto.district,
        addressLine1: dto.addressLine1,
        addressLine2: dto.addressLine2,
        deliveryInstructions: dto.deliveryInstructions,
        requiredShipDate: dto.requiredShipDate,
        notes: dto.notes,
        paymentMethod: dto.paymentMethod,
        shippingFee: dto.shippingFee,
        codAmount: dto.codAmount,
        clientReference: dto.clientReference,
      },
      {
        before: existing.lines.map((l) => ({
          productId: l.productId,
          quantity: l.requestedQuantity.toString(),
          unitPrice: l.unitPrice?.toString() ?? null,
          discount: l.discountAmount?.toString() ?? null,
        })),
        after: plannedLines
          ? plannedLines.map((l) => ({
              productId: l.productId,
              quantity: l.qty.toString(),
              unitPrice: l.unitPrice?.toString() ?? null,
              discount: l.discount?.toString() ?? null,
            }))
          : null,
      },
    );
    const linesChanged = changedFields.includes('lines');
    // M2-08: the street is optional. undefined = not sent (keep it); null / '' / spaces = clear it.
    const streetPatch =
      dto.addressLine2 === undefined ? undefined : (dto.addressLine2?.trim() || null);
    const streetAfter = streetPatch !== undefined ? streetPatch : existing.addressLine2;
    const contact = assertAndNormalizeRecipientContact(dto);
    const destination =
      dto.destinationAddress !== undefined
        ? composeDestinationAddress({
            destinationAddress: dto.destinationAddress,
            addressLine1: dto.addressLine1 ?? existing.addressLine1 ?? undefined,
            addressLine2: streetAfter ?? undefined,
            district: dto.district ?? existing.district ?? undefined,
            city: dto.city ?? existing.city ?? undefined,
          })
        : undefined;

    let incompletePatch: {
      needsInformation?: boolean;
      city?: string | null;
      district?: string | null;
      addressLine1?: string | null;
      addressLine2?: string | null;
      shippingReceiverLat?: number | null;
      shippingReceiverLng?: number | null;
      destinationAddress?: string;
    } = {};
    const hasAddressUpdate =
      dto.city !== undefined ||
      dto.district !== undefined ||
      dto.addressLine1 !== undefined ||
      dto.addressLine2 !== undefined;

    if (existing.needsInformation || hasAddressUpdate) {
      const resolved = await resolveOmsDeliveryLocation(this.geo, {
        governorate: dto.city !== undefined ? dto.city : existing.city,
        city: dto.district !== undefined ? dto.district : existing.district,
        neighborhood: dto.addressLine1 !== undefined ? dto.addressLine1 : existing.addressLine1,
        street: streetAfter,
      });
      // D-151: an old order may hold an area name that is not on today's list. Staff can still correct its
      // street or pin; the list is checked when they change the area itself.
      const sameText = (next: string | null | undefined, stored: string | null | undefined) =>
        next === undefined || (next ?? '').trim() === (stored ?? '').trim();
      const areaKept =
        staff &&
        !existing.needsInformation &&
        sameText(dto.city, existing.city) &&
        sameText(dto.district, existing.district) &&
        sameText(dto.addressLine1, existing.addressLine1);
      if (hasAddressUpdate && !resolved.complete && areaKept) {
        incompletePatch = {
          needsInformation: false,
          city: existing.city,
          district: existing.district,
          addressLine1: existing.addressLine1,
          addressLine2: streetAfter ?? null,
          shippingReceiverLat: existing.shippingReceiverLat != null ? Number(existing.shippingReceiverLat) : null,
          shippingReceiverLng: existing.shippingReceiverLng != null ? Number(existing.shippingReceiverLng) : null,
          destinationAddress: composeDestinationAddress({
            addressLine1: existing.addressLine1 ?? undefined,
            addressLine2: streetAfter ?? undefined,
            district: existing.district ?? undefined,
            city: existing.city ?? undefined,
          }),
        };
      } else if (hasAddressUpdate && !resolved.complete) {
        const errorMsg =
          resolved.reasons.governorate ||
          resolved.reasons.city ||
          resolved.reasons.neighborhood ||
          resolved.reasons.address ||
          'Delivery address is invalid.';
        throw new BadRequestException(errorMsg);
      }
      if (resolved.complete) {
        // Owner 2026-12-12: when the area (governorate, city/region, town) really changes and no new map
        // pin is sent with it, the old coordinates belong to the old address. They are replaced by the
        // new area's point (or cleared), never kept: the carrier must not get the old location.
        const normArea = (v?: string | null) => (v ?? '').trim().toLowerCase();
        const areaChanged =
          hasAddressUpdate &&
          (normArea(resolved.city) !== normArea(existing.city) ||
            normArea(resolved.district) !== normArea(existing.district) ||
            normArea(resolved.addressLine1) !== normArea(existing.addressLine1));
        const pinSent = dto.shippingReceiverLat != null && dto.shippingReceiverLng != null;
        const keepOld = !areaChanged || pinSent;
        const userLat = dto.shippingReceiverLat ?? (keepOld ? existing.shippingReceiverLat : null);
        const userLng = dto.shippingReceiverLng ?? (keepOld ? existing.shippingReceiverLng : null);
        incompletePatch = {
          needsInformation: false,
          city: resolved.city,
          district: resolved.district,
          addressLine1: resolved.addressLine1,
          addressLine2: resolved.addressLine2,
          shippingReceiverLat: userLat != null ? Number(userLat) : resolved.lat,
          shippingReceiverLng: userLng != null ? Number(userLng) : resolved.lng,
          destinationAddress:
            destination ||
            composeDestinationAddress({
              addressLine1: resolved.addressLine1 ?? undefined,
              addressLine2: resolved.addressLine2 ?? undefined,
              district: resolved.district ?? undefined,
              city: resolved.city ?? undefined,
            }),
        };
      }
    }

    if (dto.outboundOrderId) {
      // Soft-deprecate link-first: new links must go through approve → auto-generate outbound.
      if (!existing.outboundOrderId) {
        throw new BadRequestException(
          'Manual outbound linking is deprecated. Approve the OMS order to generate a warehouse order.',
        );
      }
      await this.assertOutboundLinkable(user, dto.outboundOrderId, existing.companyId, existing.id, existing.currency);
    }

    // The shipping lock only trips on a real change: a key sent with its stored value (or the phone
    // country, which belongs to the phone) is not a shipping edit. Before the lock nothing changes.
    const shippingLocked = isShippingConfigLocked(existing.outboundOrder?.status);
    // D-151: the map pin and the phone country belong to the address and the phone, so staff may always
    // change them; the carrier settings themselves keep their lock.
    const carrierKeysChanged = staff
      ? shippingKeysChanged.filter((k) => !LOCAL_SHIPPING_KEYS.has(k))
      : shippingKeysChanged;
    const shippingPatchActive =
      hasShippingConfigPatch(dto) &&
      !((shippingLocked || (staff && shippingKeysChanged.length > 0)) && carrierKeysChanged.length === 0);
    const staffPin = staff && !shippingPatchActive ? pinPatch(dto) : {};
    if (shippingPatchActive) {
      assertShippingConfigUnlocked(existing.outboundOrder?.status);
    }

    const weightByProductId = new Map(
      existing.lines.map((l) => [
        l.productId,
        (l as { product?: { weightKg?: { toString(): string } | null } }).product?.weightKg?.toString() ??
          null,
      ]),
    );
    const volumeByProductId = new Map(
      existing.lines.map((l) => [
        l.productId,
        (l as { product?: { volumeCbm?: { toString(): string } | null } }).product?.volumeCbm?.toString() ??
          null,
      ]),
    );
    // M1-07: when the product list changes, the weights come from the new products.
    if (plannedProducts) {
      weightByProductId.clear();
      volumeByProductId.clear();
      for (const [productId, p] of plannedProducts) {
        weightByProductId.set(productId, p.weightKg != null ? String(p.weightKg) : null);
        volumeByProductId.set(productId, p.volumeCbm != null ? String(p.volumeCbm) : null);
      }
    }
    // Prefer product weights/volumes from DB when not already on include.
    if (
      ([...weightByProductId.values()].every((v) => v == null) ||
        [...volumeByProductId.values()].every((v) => v == null)) &&
      existing.lines.length > 0
    ) {
      const products = await this.prisma.product.findMany({
        where: { id: { in: existing.lines.map((l) => l.productId) } },
        select: { id: true, weightKg: true, volumeCbm: true },
      });
      for (const p of products) {
        weightByProductId.set(p.id, p.weightKg?.toString() ?? null);
        volumeByProductId.set(p.id, p.volumeCbm?.toString() ?? null);
      }
    }

    const nextMethod = dto.shippingMethod ?? existing.shippingMethod;
    const lineQty = plannedLines
      ? plannedLines.map((l) => ({ productId: l.productId, requestedQuantity: l.qty.toString() }))
      : existing.lines.map((l) => ({
          productId: l.productId,
          requestedQuantity: l.requestedQuantity.toString(),
        }));
    // M1-07: a product or quantity change re-derives the weight and volume of a carrier order.
    const lineDerivedWeight =
      linesChanged && !shippingPatchActive
        ? {
            weight: resolveShippingWeightKg({
              method: nextMethod,
              explicit: undefined,
              lines: lineQty,
              weightByProductId,
            }),
            volume: resolveShippingVolumeCbm({
              method: nextMethod,
              explicit: undefined,
              lines: lineQty,
              volumeByProductId,
            }),
          }
        : null;
    const shippingWeightKg = shippingPatchActive
      ? resolveShippingWeightKg({
          method: nextMethod,
          explicit: dto.shippingWeightKg !== undefined ? dto.shippingWeightKg : existing.shippingWeightKg?.toString(),
          lines: lineQty,
          weightByProductId,
        })
      : undefined;
    const shippingVolumeCbm = shippingPatchActive
      ? resolveShippingVolumeCbm({
          method: nextMethod,
          explicit:
            dto.shippingVolumeCbm !== undefined
              ? dto.shippingVolumeCbm
              : (existing as { shippingVolumeCbm?: { toString(): string } | null }).shippingVolumeCbm?.toString(),
          lines: lineQty,
          volumeByProductId,
        })
      : undefined;

    const shippingPatch = shippingPatchActive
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
          shippingPhoneCountry:
            contact.shippingPhoneCountry !== undefined
              ? contact.shippingPhoneCountry
              : dto.shippingPhoneCountry,
        }
      : null;

    if (shippingPatch) {
      const nextFields = {
        shippingMethod: nextMethod,
        shippingProviderCode:
          dto.shippingProviderCode !== undefined
            ? dto.shippingProviderCode
            : existing.shippingProviderCode,
        shippingServiceId:
          dto.shippingServiceId !== undefined
            ? dto.shippingServiceId
            : existing.shippingServiceId,
        shippingHubId:
          dto.shippingHubId !== undefined
            ? dto.shippingHubId
            : (existing as { shippingHubId?: string | null }).shippingHubId,
        shippingReceiverLat:
          dto.shippingReceiverLat !== undefined
            ? dto.shippingReceiverLat
            : (existing.shippingReceiverLat?.toString() ?? null),
        shippingReceiverLng:
          dto.shippingReceiverLng !== undefined
            ? dto.shippingReceiverLng
            : (existing.shippingReceiverLng?.toString() ?? null),
        shippingPackageType:
          dto.shippingPackageType !== undefined
            ? dto.shippingPackageType
            : existing.shippingPackageType,
        shippingDeliveryType:
          dto.shippingDeliveryType !== undefined
            ? dto.shippingDeliveryType
            : existing.shippingDeliveryType,
        shippingPickupType:
          dto.shippingPickupType !== undefined
            ? dto.shippingPickupType
            : existing.shippingPickupType,
        shippingWeightKg:
          dto.shippingWeightKg !== undefined
            ? dto.shippingWeightKg
            : (existing.shippingWeightKg?.toString() ?? null),
        shippingVolumeCbm:
          dto.shippingVolumeCbm !== undefined
            ? dto.shippingVolumeCbm
            : ((existing as { shippingVolumeCbm?: { toString(): string } | null })
                .shippingVolumeCbm?.toString() ?? null),
      };
      assertShippingIntentReady(nextFields);
      await this.shipping.assertLiveCarrierSelection({
        fields: nextFields,
        governorate: dto.city ?? existing.city,
        city: dto.district ?? existing.district,
        neighborhood: dto.addressLine1 ?? existing.addressLine1,
      });
    }

    const leftWarehouse = orderLeftWarehouse(editFacts) || ['cancelled', 'rejected'].includes(String(existing.status));
    const editId = randomUUID();
    const editReason = dto.editNote?.trim() || EDIT_FORM_REASON;
    let money = null as OrderEditMoneyResult | null;
    let stockReleased = false as boolean;
    let codKeptManual = false as boolean;
    let stockInstructions: PickedStockInstruction[] = [];
    // Owner 2026-12-12: a shipping fee changed by staff in the edit form is a manual fee. It is fixed
    // (like the "Edit shipping fee" action), so the fee engine never writes the old rate back over it.
    const previousFee = existing.shippingFee ?? new Prisma.Decimal(0);
    const staffFeeChanged =
      actorRole !== 'client' && dto.shippingFee != null && !new Prisma.Decimal(dto.shippingFee).equals(previousFee);
    const updated = await withTenantRls(this.prisma, user, async (tx) => {
      const nextPayment = dto.paymentMethod ?? existing.paymentMethod;
      // One transaction. The order row is locked and compared with what was read before it: two people
      // saving at the same moment never overwrite each other.
      if (staff) await this.claimForStaffEdit(tx, existing.id, openedWith);
      // M1-07 (D-131): products and quantities. A stock shortage throws (409, product names) and rolls
      // everything back, so nothing changes.
      if (plannedLines && (linesChanged || !staff)) {
        if (staff) {
          const res = await this.replaceLinesForStaffInTx(tx, existing, plannedLines, user, editId);
          stockReleased = res.changed;
          stockInstructions = res.instructions;
        } else {
          stockReleased = await this.replaceLinesInTx(tx, existing, plannedLines, user);
        }
      }

      const linesSum = plannedLines
        ? plannedLines.reduce(
            (sum, l) => (l.lineTotal != null ? sum.add(l.lineTotal) : sum),
            new Prisma.Decimal(0),
          )
        : existing.lines.reduce((sum, l) => {
            if (l.lineTotal != null) return sum.add(l.lineTotal);
            if (l.unitPrice != null) {
              return sum.add(l.unitPrice.mul(l.requestedQuantity));
            }
            return sum;
          }, new Prisma.Decimal(0));

      // D-147: subtotal = sum of line totals only (always recalculated server-side); the fee is apart.
      const nextSubtotal = linesSum;

      // COD defaults to merchandise (linesSum) when COD. Shipping remains on subtotal / client billing.
      // M1-07 (D-131.2): unless the COD amount was typed by hand: then it is kept and the admin is warned.
      let nextCod: Prisma.Decimal | null | undefined;
      let nextCodManual: boolean | undefined;
      if (nextPayment === 'COD') {
        const resolved = resolveCodAmountAfterEdit({
          paymentIsCod: true,
          linesChanged,
          typedAmount: dto.codAmount ?? null,
          currentAmount: existing.codAmount?.toString() ?? null,
          // Owner 2026-12-12: staff change the COD by changing the product prices, so a staff product
          // change always brings the COD back to the products total (no hand-typed COD is kept).
          currentManual: actorRole !== 'client' && linesChanged ? false : existing.codAmountManual === true,
          linesTotal: linesSum.toString(),
          // D-151: for staff only a switch to COD asks for a new amount; re-sending the payment method or
          // changing the fee never moves the COD of an order by itself.
          recalcRequested: staff
            ? dto.paymentMethod !== undefined && dto.paymentMethod !== existing.paymentMethod
            : dto.paymentMethod !== undefined || dto.shippingFee !== undefined,
        });
        nextCod = resolved.amount === undefined ? undefined : new Prisma.Decimal(resolved.amount as string | number);
        nextCodManual = resolved.manual;
        codKeptManual = resolved.keptManual;
      } else if (dto.paymentMethod !== undefined) {
        nextCod = null;
        nextCodManual = false;
      }
      // FIN-0013: an edit may not leave an order without payment method or with an amount of 0.
      const paymentChanged = dto.paymentMethod !== undefined && dto.paymentMethod !== existing.paymentMethod;
      if (
        staff
          ? paymentChanged || linesChanged
          : dto.paymentMethod !== undefined || dto.shippingFee !== undefined || plannedLines
      ) {
        const payAmount = nextPayment === 'COD' ? (nextCod ?? existing.codAmount ?? linesSum) : linesSum;
        // D-146: a COD that staff set to 0 by hand (broken product) stays valid on later staff edits
        // (for example the shipping fee). Clients still never reach 0 (FIN-0013).
        // D-159: only an order that already was COD; a switch to COD needs an amount.
        const staffZeroCod =
          actorRole !== 'client' &&
          nextPayment === 'COD' &&
          existing.paymentMethod === 'COD' &&
          new Prisma.Decimal(payAmount ?? 0).isZero() &&
          (nextCodManual ?? existing.codAmountManual) === true;
        if (!staffZeroCod) assertOrderPayment(nextPayment, payAmount);
      }

      const codBefore = existing.paymentMethod === 'COD' ? (existing.codAmount ?? new Prisma.Decimal(0)) : new Prisma.Decimal(0);
      const codAfter = nextPayment === 'COD' ? (nextCod ?? existing.codAmount ?? new Prisma.Decimal(0)) : new Prisma.Decimal(0);
      const codChanged = !codAfter.equals(codBefore);
      // The converted COD belongs to the old amount. While a shipment is live it stays, as the record of
      // what that carrier was told (nothing is ever sent to it from here).
      const dropConvertedCod =
        staff && codChanged && !pickActiveCarrierShipment(existing.outboundOrder?.carrierShipments ?? []);
      const convertedCod = dropConvertedCod
        ? { codCollectionCurrency: null, codCollectionAmount: null, codFxRate: null, codFxSource: null, codFxAt: null }
        : {};

      const row = await tx.omsOrder.update({
        where: { id: existing.id },
        data: {
          ...convertedCod,
          recipientName:
            contact.recipientName !== undefined ? contact.recipientName : dto.recipientName,
          recipientPhone:
            contact.recipientPhone !== undefined ? contact.recipientPhone : dto.recipientPhone,
          ...(contact.shippingPhoneCountry !== undefined
            ? { shippingPhoneCountry: contact.shippingPhoneCountry }
            : {}),
          city: incompletePatch.city !== undefined ? incompletePatch.city : dto.city,
          district: incompletePatch.district !== undefined ? incompletePatch.district : dto.district,
          addressLine1:
            incompletePatch.addressLine1 !== undefined
              ? incompletePatch.addressLine1
              : dto.addressLine1,
          addressLine2:
            incompletePatch.addressLine2 !== undefined
              ? incompletePatch.addressLine2
              : streetPatch,
          deliveryInstructions: dto.deliveryInstructions,
          ...(incompletePatch.destinationAddress
            ? { destinationAddress: incompletePatch.destinationAddress }
            : destination
              ? { destinationAddress: destination }
              : {}),
          requiredShipDate: dto.requiredShipDate
            ? new Date(dto.requiredShipDate)
            : undefined,
          carrier: dto.carrier,
          trackingNumber: dto.trackingNumber,
          clientReference: dto.clientReference,
          notes: dto.notes,
          paymentMethod: dto.paymentMethod,
          subtotal: nextSubtotal,
          shippingFee:
            dto.shippingFee != null ? new Prisma.Decimal(dto.shippingFee) : undefined,
          ...(nextCod !== undefined ? { codAmount: nextCod } : {}),
          ...(nextCodManual !== undefined ? { codAmountManual: nextCodManual } : {}),
          ...(lineDerivedWeight?.weight !== undefined ? { shippingWeightKg: lineDerivedWeight.weight } : {}),
          ...(lineDerivedWeight?.volume !== undefined ? { shippingVolumeCbm: lineDerivedWeight.volume } : {}),
          ...((staff ? paymentChanged : dto.paymentMethod !== undefined)
            ? {
                codStatus:
                  deriveCodStatus(nextPayment, nextCod ?? existing.codAmount) ??
                  (nextPayment === 'COD' ? existing.codStatus : null),
              }
            : {}),
          storeChannel: dto.storeChannel,
          externalReference: dto.externalReference,
          ...(incompletePatch.needsInformation === false
            ? {
                needsInformation: false,
                city: incompletePatch.city,
                district: incompletePatch.district,
                addressLine1: incompletePatch.addressLine1,
                addressLine2: incompletePatch.addressLine2,
                shippingReceiverLat: incompletePatch.shippingReceiverLat,
                shippingReceiverLng: incompletePatch.shippingReceiverLng,
                ...(incompletePatch.destinationAddress
                  ? { destinationAddress: incompletePatch.destinationAddress }
                  : {}),
              }
            : {}),
          ...(dto.outboundOrderId !== undefined
            ? { outboundOrderId: dto.outboundOrderId }
            : {}),
          ...(shippingPatch ? shippingPrismaData(shippingPatch) : {}),
          ...staffPin,
        },
        include: ORDER_INCLUDE,
      });

      if (row.outboundOrderId) {
        const outboundSync: Record<string, unknown> = {
          recipientName: row.recipientName,
          recipientPhone: row.recipientPhone,
          city: row.city,
          district: row.district,
          addressLine1: row.addressLine1,
          addressLine2: row.addressLine2,
          shippingReceiverLat: row.shippingReceiverLat?.toString() ?? null,
          shippingReceiverLng: row.shippingReceiverLng?.toString() ?? null,
          // V-042: linked outbound always mirrors the OMS carrier.
          carrier: row.carrier,
          // D-159: what the carrier collects depends on it.
          paymentMethod: row.paymentMethod,
          codStatus: row.codStatus,
          ...convertedCod,
          // M1-07: the amounts follow a product or COD change (the outbound is a copy of the order).
          ...(plannedLines || nextCod !== undefined
            ? { subtotal: row.subtotal ?? undefined, codAmount: row.codAmount }
            : {}),
          ...(lineDerivedWeight?.weight !== undefined
            ? { shippingWeightKg: lineDerivedWeight.weight }
            : {}),
          ...(lineDerivedWeight?.volume !== undefined
            ? { shippingVolumeCbm: lineDerivedWeight.volume }
            : {}),
        };
        if (staffPin.shippingPhoneCountry !== undefined) {
          outboundSync.shippingPhoneCountry = staffPin.shippingPhoneCountry;
        }
        if (contact.shippingPhoneCountry !== undefined) {
          outboundSync.shippingPhoneCountry = contact.shippingPhoneCountry;
        }
        if (shippingPatch) {
          Object.assign(
            outboundSync,
            shippingPrismaData({
              shippingMethod: row.shippingMethod,
              shippingProviderCode: row.shippingProviderCode,
              shippingServiceId: row.shippingServiceId,
              shippingHubId: row.shippingHubId,
              shippingReceiverLat: row.shippingReceiverLat?.toString() ?? null,
              shippingReceiverLng: row.shippingReceiverLng?.toString() ?? null,
              shippingPackageType: row.shippingPackageType,
              shippingContents: row.shippingContents,
              shippingDeliveryType: row.shippingDeliveryType,
              shippingPickupType: row.shippingPickupType,
              shippingPayer: row.shippingPayer,
              shippingWeightKg: row.shippingWeightKg?.toString() ?? null,
              shippingVolumeCbm: row.shippingVolumeCbm?.toString() ?? null,
              shippingPhoneCountry: row.shippingPhoneCountry,
            }),
          );
        }
        await tx.outboundOrder.update({
          where: { id: row.outboundOrderId },
          data: outboundSync,
        });
      }

      const normLoc = (val?: string | null) => (val ?? '').trim().toLowerCase();
      const destinationChanged =
        normLoc(existing.city) !== normLoc(row.city) ||
        normLoc(existing.district) !== normLoc(row.district) ||
        normLoc(existing.addressLine1) !== normLoc(row.addressLine1);

      let refreshed = row;
      if (staffFeeChanged) {
        await this.recordEditFormFeeInTx(tx, user, existing, new Prisma.Decimal(dto.shippingFee as number), editReason);
        refreshed = (await tx.omsOrder.findUnique({ where: { id: row.id }, include: ORDER_INCLUDE })) ?? row;
      } else if (staff && leftWarehouse) {
        // D-151: the fee of an order that left the warehouse is fixed (D-004): correcting its address or
        // products never changes it by itself. Staff type a new fee when they want one.
      } else if (destinationChanged) {
        const isLocked = Boolean(existing.clientShippingRateAppliedAt);
        const rated = await this.shippingFees.syncClientRate(tx, row.id, {
          lock: isLocked,
          force: true,
        });
        if (rated.applied) {
          refreshed =
            (await tx.omsOrder.findUnique({ where: { id: row.id }, include: ORDER_INCLUDE })) ??
            row;

          const closedInvoice = await tx.invoice.findFirst({
            where: {
              companyId: row.companyId,
              status: { in: ['unpaid', 'paid'] },
              OR: [
                { lines: { some: { description: { contains: row.orderNumber } } } },
                ...(row.outboundOrderId
                  ? [{ lines: { some: { description: { contains: row.outboundOrderId } } } }]
                  : []),
              ],
            },
            select: { id: true, invoiceNumber: true, status: true },
          });

          const previousFeeDecimal = existing.shippingFee ?? new Prisma.Decimal(0);
          const nextFeeDecimal = refreshed.shippingFee ?? new Prisma.Decimal(0);
          const feeDelta = nextFeeDecimal.sub(previousFeeDecimal);

          await this.events.record(tx, {
            omsOrderId: row.id,
            outboundOrderId: row.outboundOrderId ?? undefined,
            companyId: row.companyId,
            eventType: 'oms.destination_changed',
            createdBy: user.id,
            payload: {
              previousDestination: {
                governorate: existing.city,
                cityRegion: existing.district,
                townNeighborhood: existing.addressLine1,
              },
              newDestination: {
                governorate: row.city,
                cityRegion: row.district,
                townNeighborhood: row.addressLine1,
              },
              previousShippingFee: previousFeeDecimal.toString(),
              newShippingFee: nextFeeDecimal.toString(),
              shippingFeeDelta: feeDelta.toString(),
              invoiceNumber: closedInvoice?.invoiceNumber ?? null,
              invoiceStatus: closedInvoice?.status ?? null,
              isInvoiceClosed: Boolean(closedInvoice),
              note: closedInvoice
                ? 'Destination updated on an order linked to a closed invoice. Delta logged for subsequent financial settlement; invoice was not mutated.'
                : undefined,
            },
          });
        }
      } else if (!existing.clientShippingRateAppliedAt) {
        // FIN-0032: until the fee is fixed, every edit (lines, weight) recalculates it.
        const rated = await this.shippingFees.syncClientRate(tx, row.id, { lock: false });
        if (rated.applied || rated.reason !== 'already_applied') {
          refreshed =
            (await tx.omsOrder.findUnique({ where: { id: row.id }, include: ORDER_INCLUDE })) ?? row;
        }
      }

      if (staff) {
        const feeAfter = refreshed.shippingFee ?? new Prisma.Decimal(0);
        if (codChanged || !feeAfter.equals(previousFee)) {
          money = await applyOrderEditMoney(tx, user, {
            sourceType: 'oms_order',
            sourceId: existing.id,
            companyId: existing.companyId,
            orderNumber: existing.orderNumber,
            ...(codChanged ? { cod: { before: codBefore, after: codAfter } } : {}),
            ...(feeAfter.equals(previousFee) ? {} : { shippingFee: { before: previousFee, after: feeAfter } }),
            reason: editReason,
          });
        }
        await this.recordStaffEditInTx(tx, user, existing, refreshed, changedFields, editReason);
      }

      const activeCarrierShipment = pickActiveCarrierShipment(
        existing.outboundOrder?.carrierShipments ?? [],
      );
      // M1-07 (D-131.1): a client edit after the client confirmed keeps the status and is logged for the
      // admin. Field NAMES only: no personal values in the log.
      if (opts?.clientEdit && existing.status === OmsOrderStatus.confirmed_waiting_for_admin_approval) {
        await this.events.record(tx, {
          omsOrderId: row.id,
          companyId: row.companyId,
          eventType: 'order.client_edited',
          createdBy: user.id,
          payload: { fields: changedFields, status: existing.status },
        });
      }
      await this.events.record(tx, {
        omsOrderId: row.id,
        outboundOrderId: row.outboundOrderId ?? undefined,
        companyId: row.companyId,
        eventType: dto.outboundOrderId === null ? 'warehouse.unlinked' : 'order.updated',
        createdBy: user.id,
        payload: {
          ...(dto.outboundOrderId !== undefined
            ? { outboundOrderId: dto.outboundOrderId }
            : {}),
          fields: changedFields,
          ...(staff
            ? {
                // Amounts and dates only: names, phones and addresses are in the audit log.
                changes: editedAmounts(existing, refreshed),
                ...(dto.editNote?.trim() ? { note: dto.editNote.trim() } : {}),
                ...(money?.nextSettlementAmount ? { nextSettlementAmount: money.nextSettlementAmount } : {}),
              }
            : {}),
          ...(linesChanged
            ? {
                linesBefore: existing.lines.map((l) => ({
                  productId: l.productId,
                  quantity: l.requestedQuantity.toString(),
                })),
                linesAfter: (plannedLines ?? []).map((l) => ({
                  productId: l.productId,
                  quantity: l.qty.toString(),
                })),
                reservationRemade: stockReleased,
                ...(stockInstructions.length ? { stockInstructions } : {}),
              }
            : {}),
          ...(codKeptManual ? { codKeptManual: true } : {}),
          ...(activeCarrierShipment
            ? {
                localOnly: true,
                carrierNotSynced: true,
                carrierProviderCode: activeCarrierShipment.providerCode ?? null,
                carrierAwb:
                  activeCarrierShipment.externalAwb ??
                  activeCarrierShipment.trackingNumber ??
                  null,
                carrierNote:
                  'Order fields updated in EMDAD only. Babel/Sila have no edit API — cancel the carrier shipment and resend if the carrier must see the change. Delivery Joud supports edit_order separately.',
              }
            : {}),
        },
      });
      return refreshed ?? row;
    });

    this.emitOms('order.updated', updated.companyId, updated.id, updated.status);
    if (stockReleased) {
      this.realtime.emitInventoryChanged(updated.companyId, {
        source: 'oms_line_edit',
        orderId: updated.id,
      });
    }
    // D-151: a delivered order that staff switched to COD gets its COD record, as on delivery.
    if (
      staff &&
      updated.status === OmsOrderStatus.delivered &&
      updated.paymentMethod === 'COD' &&
      existing.paymentMethod !== 'COD' &&
      (money?.codState ?? money?.state) !== 'settled'
    ) {
      await this.cod.generateForDeliveredOrder(user, updated.id);
    }
    const serialized = serializeOmsOrder(updated);
    // D-131.2: the admin is warned when a hand-typed COD amount was kept after a product change.
    return {
      ...serialized,
      ...(codKeptManual ? { codKeptManual: true } : {}),
      // Owner 2026-12-11: where to take extra units from / put returned units back to.
      ...(stockInstructions.length ? { stockInstructions } : {}),
      ...(money ? { editMoney: money } : {}),
    };
  }

  /** Locks the order for a staff edit and refuses when its editable fields changed since it was read. */
  private async claimForStaffEdit(tx: Prisma.TransactionClient, orderId: string, openedWith: string): Promise<void> {
    await lockSettlementOfOrder(tx, 'oms_order', orderId);
    await tx.$queryRaw`SELECT id FROM oms_orders WHERE id = ${orderId}::uuid FOR UPDATE`;
    const fresh = await tx.omsOrder.findUnique({ where: { id: orderId }, include: { lines: true } });
    if (!fresh) throw new NotFoundException('OMS order not found.');
    if (orderEditVersion(fresh as never) !== openedWith) throw new InvalidStateException(ORDER_CHANGED_MESSAGE);
  }

  /** Who changed what, with the old and the new value of every field (staff audit log). */
  private async recordStaffEditInTx(
    tx: Prisma.TransactionClient,
    user: AuthPrincipal,
    before: { id: string; companyId: string; lines: EditedLine[] },
    after: { lines: EditedLine[] },
    fields: string[],
    reason: string,
  ): Promise<void> {
    if (!fields.length) return;
    const pick = (o: object) =>
      Object.fromEntries(
        fields.map((f) => [f, f === 'lines' ? (o as { lines: EditedLine[] }).lines.map(editedLine) : auditValue((o as Record<string, unknown>)[f])]),
      );
    await this.audit.logTx(
      tx,
      this.audit.fromPrincipal(user, {
        action: 'OMS_ORDER_EDITED',
        resourceType: 'oms_order',
        resourceId: before.id,
        companyId: before.companyId,
        previousState: pick(before),
        newState: { ...pick(after), reason },
      }),
    );
  }

  /**
   * D-151: what the edit window needs besides the order itself: the fingerprint to send back, where the
   * order's money is, how its stock follows a product change, and whether a carrier has a live shipment.
   */
  async editContext(id: string, user: AuthPrincipal) {
    if (resolveOmsActorRole(user.role) === 'client') {
      throw new ForbiddenException('Only warehouse staff can edit an order here.');
    }
    const existing = await this.resolveOrder(id, user);
    return withTenantRls(this.prisma, user, async (tx) => {
      const shipment = pickActiveCarrierShipment(existing.outboundOrder?.carrierShipments ?? []);
      const returned = await returnedQtyByProduct(tx, existing.id);
      return {
        orderId: existing.id,
        editVersion: orderEditVersion(existing as never),
        stockStage: await this.staffStageInTx(tx, existing),
        money: await orderMoneyState(tx, 'oms_order', existing.id),
        carrier: shipment ? { name: shipment.providerCode ?? existing.carrier ?? null } : null,
        returned: [...returned].map(([productId, quantity]) => ({ productId, quantity: quantity.toString() })),
      };
    });
  }

  /**
   * Cancels an OMS order (Milestone 7, D-012 / D-090..D-094): staff give a reason; a client may.
   * Never waits for the carrier (FIN-0197); `alsoCancelAtCarrier` sends a separate Sila request
   * after the cancel is saved and records its result.
   */
  async cancel(
    id: string,
    user: AuthPrincipal,
    opts?: { strict?: boolean; reason?: string | null; alsoCancelAtCarrier?: boolean; source?: CancelSource },
  ) {
    const existing = await this.resolveOrder(id, user);
    if (existing.status === OmsOrderStatus.cancelled) {
      if (opts?.strict) throw new InvalidStateException('Order is already cancelled.');
      return serializeOmsOrder(existing);
    }

    const actor = resolveOmsActorRole(user.role);
    // Clients may cancel only while waiting for confirmation or admin approval (D-015).
    if (actor === 'client' && !CLIENT_CANCELLABLE.includes(existing.status)) {
      throw new InvalidStateException(
        'This order has already been approved. Only warehouse admin can cancel it now.',
      );
    }
    if (existing.status === OmsOrderStatus.delivered && actor !== 'admin') {
      throw new InvalidStateException('Delivered orders cannot be cancelled.');
    }
    assertOmsTransition(existing.status, 'cancel', actor);
    // FIN-0181: staff must give a reason; FIN-0187: a client may (never required).
    const reason = normalizeCancelReason(opts?.reason, actor !== 'client');
    const source: CancelSource = opts?.source ?? (actor === 'client' ? 'client_cancel' : 'cancel');

    let result: CancelResult | null = null;
    const updated = await withTenantRls(this.prisma, user, async (tx) => {
      // Compare-and-set lock: a concurrent cancel/approve on the same state is refused.
      const claimed = await tx.omsOrder.updateMany({
        where: { id: existing.id, status: existing.status },
        data: { updatedAt: new Date() },
      });
      if (claimed.count !== 1) {
        throw new InvalidStateException('Order changed state concurrently; refresh and retry.');
      }
      result = await this.cancellation!.cancelInTx(tx, {
        order: existing,
        actor: { kind: actor === 'client' ? 'client' : 'staff', principal: user },
        source,
        reason,
      });
      return tx.omsOrder.findUniqueOrThrow({ where: { id }, include: ORDER_INCLUDE });
    });
    this.emitOms('oms.cancelled', updated.companyId, updated.id, updated.status);
    await this.notifications
      ?.dismissPendingAdminNotifications('oms_order', updated.id)
      .catch(() => undefined);
    void this.notifications?.notifyAdminsCancelledLiveShipments?.()?.catch(() => undefined);
    if (existing.status === OmsOrderStatus.delivered) {
      await this.notifications
        ?.dismissAdminOrderEventNotification(
          'oms_order',
          updated.id,
          ADMIN_NOTIFICATION_TYPES.omsOrderDelivered,
        )
        .catch(() => undefined);
    }
    await this.audit.logBestEffort(
      this.audit.fromPrincipal(user, {
        action: 'OMS_ORDER_CANCELLED',
        resourceType: 'oms_order',
        resourceId: updated.id,
        companyId: updated.companyId,
        previousState: {
          id: existing.id,
          orderNumber: existing.orderNumber,
          status: existing.status,
        },
        newState: {
          id: updated.id,
          orderNumber: updated.orderNumber,
          status: updated.status,
          reason,
          source,
        },
      }),
    );
    if (updated.outboundOrderId) {
      this.realtime.emitInventoryChanged(updated.companyId, {
        source: 'oms_cancel_release_allocation',
        orderId: updated.id,
      });
    }
    const done = result as CancelResult | null;
    if (opts?.alsoCancelAtCarrier && actor !== 'client' && done?.shipment) {
      await this.requestCarrierCancelAfter(updated, done);
    }
    return serializeOmsOrder(updated);
  }

  /** D-092: the optional carrier cancel, sent after the cancel is saved; its result is recorded. */
  private async requestCarrierCancelAfter(
    order: { id: string; orderNumber: string; outboundOrderId: string | null },
    done: CancelResult,
  ): Promise<void> {
    let outcome: Record<string, unknown>;
    if (done.shipment?.providerCode !== SILA_SY_CODE) {
      outcome = { outcome: 'not_supported', message: 'This carrier has no cancel request; cancel it in the carrier portal.' };
    } else {
      try {
        const res = await this.shippingTracking.requestSilaCancel({
          outboundOrderId: order.outboundOrderId,
          orderNumber: order.orderNumber,
        });
        outcome = res ? { ...res } : { outcome: 'not_sent' };
      } catch (e) {
        outcome = { outcome: 'error', message: e instanceof Error ? e.message : 'Carrier cancel failed.' };
      }
    }
    await this.prisma.omsOrderCancellation.update({
      where: { id: done.cancellationId },
      data: {
        carrierCancelRequested: true,
        carrierCancelResult: JSON.parse(JSON.stringify({ ...outcome, at: new Date().toISOString() })),
      },
    });
  }

  /** D-095: what "Revert cancellation" would restore, or why it cannot (read only). */
  async revertCancelPreview(id: string, user: AuthPrincipal) {
    const existing = await this.resolveOrder(id, user);
    if (existing.status !== OmsOrderStatus.cancelled) {
      throw new InvalidStateException('Only cancelled orders can be reverted.');
    }
    return withTenantRls(this.prisma, user, async (tx) => {
      const events = await this.events.listForOrderTx(tx, id);
      const restoreTo = resolvePreviousOmsStatus({ cancelledFromStatus: existing.cancelledFromStatus, events });
      const plan = await this.cancellation!.revertPlan(tx, id);
      const r = plan.record;
      return {
        orderId: id,
        restoreTo,
        hasRecord: !!r,
        reason: existing.cancellationReason ?? null,
        outboundStatus: r?.outboundStatusBefore ?? existing.cancelledFromOutboundStatus ?? null,
        stockRowsToTakeAgain: plan.retake.length,
        stockWaitingToComeBack: r?.stockState === 'awaiting_return',
        codStatusToRestore: r?.codInvalidated ? r.codStatusBefore : null,
        blockers: plan.blockers,
        canRevert: !!restoreTo && plan.blockers.length === 0,
      };
    });
  }

  async revertCancel(id: string, user: AuthPrincipal, opts?: { reason?: string | null }) {
    const existing = await this.resolveOrder(id, user);
    const actor = resolveOmsActorRole(user.role);
    assertOmsCancelRevert(existing.status, actor);
    // D-095: staff must give a reason; a client may.
    const reason = normalizeCancelReason(opts?.reason, actor !== 'client', REVERT_REASON_REQUIRED_MESSAGE);

    const updated = await withTenantRls(this.prisma, user, async (tx) => {
      const order = await tx.omsOrder.findUnique({
        where: { id },
        include: ORDER_INCLUDE,
      });
      if (!order) throw new NotFoundException('Order not found.');
      this.companyAccess.validateResourceOwnership(user, order);
      assertOmsCancelRevert(order.status, actor);

      const events = await this.events.listForOrderTx(tx, id);
      const restoreTo = assertPreviousOmsStatusOrThrow(
        resolvePreviousOmsStatus({
          cancelledFromStatus: order.cancelledFromStatus,
          events,
        }),
      );
      if (actor === 'client') {
        // FIN-0192: only a cancel made by the client's own company, back to a pre-approval stage.
        const record = await this.cancellation!.openRecord(tx, id);
        const check = clientMayUndo({ record, clientCompanyId: user.companyId ?? '', restoreTo });
        if (!check.ok) throw new InvalidStateException(check.reason);
      }

      // Stock and COD of the cancellation (D-095); refused with the blockers when anything changed.
      const reverted = await this.cancellation!.revertInTx(tx, { omsOrderId: id, actor: user, reason });

      let restoredOutboundStatus: OutboundOrderStatus | null = null;
      if (order.outboundOrderId) {
        const outbound = await tx.outboundOrder.findUnique({
          where: { id: order.outboundOrderId },
          include: { lines: true },
        });
        if (outbound?.status === OutboundOrderStatus.cancelled) {
          const hasActiveReservations = await this.allocation.hasActiveReservations(
            tx,
            outbound.id,
          );
          let auditPreviousStatus: OutboundOrderStatus | null = null;
          if (outbound.cancelledAt != null && !order.cancelledFromOutboundStatus) {
            const auditRows = await tx.$queryRaw<Array<{ previous_state: unknown }>>`
              SELECT previous_state
              FROM audit_logs
              WHERE action = 'OUTBOUND_ORDER_CANCELLED'
                AND resource_id = ${outbound.id}::uuid
              ORDER BY created_at DESC
              LIMIT 1
            `;
            const prev = auditRows[0]?.previous_state;
            const statusVal =
              prev && typeof prev === 'object'
                ? (prev as { status?: unknown }).status
                : null;
            auditPreviousStatus = parseOutboundStatus(statusVal);
          }
          const outboundRestore = resolveOutboundRestoreStatus({
            cancelledFromOutboundStatus: order.cancelledFromOutboundStatus,
            outboundCancelledAt: outbound.cancelledAt,
            hasActiveReservations,
            auditPreviousStatus,
          });
          if (!outboundRestore) {
            throw new InvalidStateException(
              'Cannot safely restore the linked outbound order.',
            );
          }
          await tx.outboundOrder.update({
            where: { id: outbound.id },
            data: {
              status: outboundRestore,
              cancelledAt: null,
              cancelledBy: null,
            },
          });
          restoredOutboundStatus = outboundRestore;

          if (
            needsReallocation({
              omsStatus: restoreTo,
              hasActiveReservations,
            })
          ) {
            await this.allocation.allocateOrder(tx, {
              outboundOrderId: outbound.id,
              companyId: outbound.companyId,
              actorUserId: user.id,
              previousStatus: outboundRestore,
              lines: outbound.lines.map((line) => ({
                outboundOrderLineId: line.id,
                productId: line.productId,
                requestedQty: line.requestedQuantity,
                specificLotId: line.specificLotId,
              })),
            });
          }
        }
      }

      const row = await tx.omsOrder.update({
        where: { id },
        data: {
          status: restoreTo,
          cancelledAt: null,
          cancelledBy: null,
          cancelledFromStatus: null,
          cancelledFromOutboundStatus: null,
          cancellationReason: null,
          ...(order.rejectedAt
            ? { rejectedAt: null, rejectedBy: null, rejectionReason: null }
            : {}),
        },
        include: ORDER_INCLUDE,
      });
      await this.events.record(tx, {
        omsOrderId: id,
        outboundOrderId: row.outboundOrderId ?? undefined,
        companyId: row.companyId,
        eventType: 'oms.cancel_reverted',
        createdBy: user.id,
        payload: {
          previousStatus: OmsOrderStatus.cancelled,
          restoredStatus: restoreTo,
          restoredOutboundStatus,
          reason,
          cancellationId: reverted.record?.id ?? null,
          stockRowsTakenAgain: reverted.record ? (reverted.retaken ?? 0) : 0,
          codRestoredTo: reverted.record ? (reverted.revertCodStatus ?? null) : null,
        },
      });
      return row;
    });

    this.emitOms('oms.cancel_reverted', updated.companyId, updated.id, updated.status);
    void this.notifications?.dismissCancelledLiveShipment?.(updated.id)?.catch(() => undefined);
    if (updated.status === OmsOrderStatus.confirmed_waiting_for_admin_approval) {
      await this.notifications
        ?.notifyAdminsOmsPendingApproval(
          {
            companyName: updated.company?.name,
            orderId: updated.id,
            orderNumber: updated.orderNumber,
          },
          { allowRenotifyIfAllRead: true },
        )
        .catch(() => undefined);
    }
    return serializeOmsOrder(updated);
  }

  /** FIN-0193 "Goods are back": staff put the waiting stock back (D-091). */
  async restoreCancelledStock(id: string, user: AuthPrincipal, locations?: Record<string, string>) {
    if (!['super_admin', 'wh_manager'].includes(String(user.role))) {
      throw new ForbiddenException('Only a super admin or warehouse manager can do this.');
    }
    const existing = await this.resolveOrder(id, user);
    if (existing.status !== OmsOrderStatus.cancelled) throw new InvalidStateException('The order is not cancelled.');
    const res = await withTenantRls(this.prisma, user, (tx) =>
      this.cancellation!.restoreStockInTx(tx, { omsOrderId: existing.id, actor: user, locations }),
    );
    this.realtime.emitInventoryChanged(existing.companyId, { source: 'oms_cancel_stock_restored', orderId: existing.id });
    return res;
  }

  /** FIN-0188: cancelled orders whose carrier shipment is still live and not handled. */
  async listCancelledLiveShipments(user: AuthPrincipal) {
    // FIN-0186 (D-093): staff also see what the carrier charges for it; clients never do.
    const staff = !String(user.role).startsWith('client');
    const { rows, shipments, costRate } = await withTenantRls(this.prisma, user, async (tx) => {
      const rows = await this.cancellation!.listLiveShipments(tx);
      const outboundIds = staff ? rows.map((r) => r.outboundOrderId).filter((v): v is string => !!v) : [];
      const shipments = outboundIds.length
        ? await tx.carrierShipment.findMany({ where: { outboundOrderId: { in: outboundIds } }, select: SHIPMENT_COST_SELECT })
        : [];
      return { rows, shipments, costRate: await todaysCostRate(tx, shipments) };
    });
    const costOf = (outboundOrderId: string | null) => {
      const active = pickActiveCarrierShipment(shipments.filter((s) => s.outboundOrderId === outboundOrderId));
      return active ? effectiveCarrierCost(active, costRate).usd : null;
    };
    return rows.map((r) => ({
      ...(staff ? { carrierCostUsd: costOf(r.outboundOrderId) } : {}),
      orderId: r.omsOrderId,
      orderNumber: r.omsOrder.orderNumber,
      companyId: r.companyId,
      reason: r.reason,
      cancelledAt: r.createdAt,
      shipment: r.shipment,
      stockState: r.stockState,
      carrierCancelResult: r.carrierCancelResult,
    }));
  }

  async markCancelShipmentHandled(id: string, user: AuthPrincipal, note: string) {
    if (!['super_admin', 'wh_manager'].includes(String(user.role))) {
      throw new ForbiddenException('Only a super admin or warehouse manager can do this.');
    }
    const existing = await this.resolveOrder(id, user);
    const clean = normalizeCancelReason(note, true, 'A note is required (at least 3 characters).')!;
    await withTenantRls(this.prisma, user, (tx) =>
      this.cancellation!.markShipmentHandledInTx(tx, { omsOrderId: existing.id, actor: user, note: clean }),
    );
    void this.notifications?.dismissCancelledLiveShipment?.(existing.id)?.catch(() => undefined);
    return { ok: true };
  }

  /** The cancellation records of an order (FIN-0196), newest first, for the order page. */
  async cancellations(id: string, user: AuthPrincipal) {
    const existing = await this.resolveOrder(id, user);
    return withTenantRls(this.prisma, user, async (tx) => {
      const rows = await tx.omsOrderCancellation.findMany({
        where: { omsOrderId: existing.id },
        orderBy: { createdAt: 'desc' },
        take: 20,
      });
      // Q-32: the page names each location and says whether it can still hold stock.
      const ids = new Set<string>();
      for (const r of rows) {
        for (const m of (r.stockMovements as Array<{ locationId?: string; restoredTo?: string }> | null) ?? []) {
          if (m.locationId) ids.add(m.locationId);
          if (m.restoredTo) ids.add(m.restoredTo);
        }
      }
      const locs = ids.size
        ? await tx.location.findMany({
            where: { id: { in: [...ids] } },
            select: { id: true, fullPath: true, barcode: true, warehouseId: true, status: true },
          })
        : [];
      const locations = Object.fromEntries(
        locs.map((l) => [
          l.id,
          { name: l.fullPath || l.barcode, warehouseId: l.warehouseId, usable: l.status !== 'blocked' && l.status !== 'archived' },
        ]),
      );
      return rows.map((r) => ({ ...r, locations }));
    });
  }

  async cancelShipment(id: string, user: AuthPrincipal, reason?: string, force?: boolean) {
    const existing = await this.resolveOrder(id, user);
    const result = await this.shippingTracking.cancelCarrierShipmentForOrder({
      omsOrderId: existing.id,
      user,
      reason,
      force,
    });
    const fresh = result.success
      ? await this.prisma.omsOrder.findUnique({
          where: { id: existing.id },
          include: ORDER_INCLUDE,
        })
      : existing;
    return {
      result,
      order: serializeOmsOrder(fresh ?? existing),
    };
  }

  async cancelShipmentsBulk(ids: string[], user: AuthPrincipal, reason?: string) {
    if (!ids || ids.length === 0) {
      return [];
    }
    const results = [];
    for (const id of ids) {
      try {
        const res = await this.shippingTracking.cancelCarrierShipmentForOrder({
          omsOrderId: id,
          user,
          reason,
        });
        results.push(res);
      } catch (err: any) {
        results.push({
          success: false,
          status: 'error',
          message: err?.message || 'Cancellation error',
          orderId: id,
          orderNumber: id,
          errorCode: 'exception',
        });
      }
    }
    return results;
  }

  async allocate(id: string, user: AuthPrincipal, dto: AllocateOmsOrderDto) {
    const order = await this.resolveOrder(id, user);
    if (!order.outboundOrderId) {
      throw new BadRequestException('Link an outbound order before allocating inventory.');
    }
    await withTenantRls(this.prisma, user, async (tx) => {
      await this.allocateLinkedOutbound(tx, user, order.id, order.outboundOrderId!, dto);
    });
    const fresh = await this.resolveOrder(id, user);
    this.emitOms('order.allocated', fresh.companyId, fresh.id, fresh.status);
    this.emitOms('inventory.allocated', fresh.companyId, fresh.id, fresh.status);
    this.realtime.emitInventoryChanged(fresh.companyId, {
      source: 'oms_allocate',
      orderId: fresh.id,
    });
    return serializeOmsOrder(fresh);
  }

  async releaseAllocation(id: string, user: AuthPrincipal) {
    const order = await this.resolveOrder(id, user);
    if (!order.outboundOrderId) {
      throw new BadRequestException('No linked outbound order.');
    }
    await withTenantRls(this.prisma, user, async (tx) => {
      const full = await tx.outboundOrder.findUnique({ where: { id: order.outboundOrderId! } });
      if (!full) throw new NotFoundException('Linked outbound order not found.');
      await this.allocation.releaseAllocation(tx, {
        outboundOrderId: order.outboundOrderId!,
        companyId: full.companyId,
        actorUserId: user.id,
      });
      await tx.omsOrder.update({
        where: { id: order.id },
        data: { allocationStatus: 'released' },
      });
      await this.events.record(tx, {
        omsOrderId: order.id,
        outboundOrderId: order.outboundOrderId!,
        companyId: order.companyId,
        eventType: 'inventory.released',
        createdBy: user.id,
      });
    });
    const fresh = await this.resolveOrder(id, user);
    this.emitOms('inventory.released', fresh.companyId, fresh.id, fresh.status);
    this.realtime.emitInventoryChanged(fresh.companyId, {
      source: 'oms_release_allocation',
      orderId: fresh.id,
    });
    return serializeOmsOrder(fresh);
  }

  async markOutForDelivery(id: string, user: AuthPrincipal) {
    const existing = await this.resolveOrder(id, user);

    // Recover from Field Delivery / pending return when retrying delivery.
    if (
      existing.status === OmsOrderStatus.failed_delivery ||
      existing.status === OmsOrderStatus.return_pending_receipt
    ) {
      assertOmsTransition(existing.status, 'resume_shipping', 'admin');
      await this.autoReturn.cancelUnconfirmedDraftReturns({
        omsOrderId: existing.id,
        companyId: existing.companyId,
        reason: 'Auto-cancelled: admin resumed out-for-delivery.',
      });
      return this.transition(id, user, {
        allowed: [existing.status],
        next: OmsOrderStatus.out_for_delivery,
        event: 'oms.out_for_delivery_resumed',
        extra: { outForDeliveryAt: existing.outForDeliveryAt ?? new Date() },
      });
    }

    // Deprecated as a free commercial transition — WMS sync owns the hand-over.
    // Kept for compatibility: only allow moving into out_for_delivery from prep states.
    // M1-01 (D-127): OMS 'shipped' is never written; the hand-over is Out for delivery.
    return this.transition(id, user, {
      allowed: [
        OmsOrderStatus.processing,
        OmsOrderStatus.pending,
        OmsOrderStatus.ready_to_ship,
        OmsOrderStatus.allocated,
        OmsOrderStatus.picking,
        OmsOrderStatus.packing,
        OmsOrderStatus.approved,
      ],
      next: OmsOrderStatus.out_for_delivery,
      event: 'oms.shipped',
      extra: { outForDeliveryAt: new Date() },
    });
  }

  /**
   * Record commercial fulfillment outside the warehouse.
   * Same NEW path for future admins and for migrated B7b-style rows after normalization.
   * Does not allocate, deduct, create tasks, or call carriers.
   */
  async recordExternalFulfillment(id: string, user: AuthPrincipal) {
    const existing = await this.resolveOrder(id, user);

    if (
      (existing.status === OmsOrderStatus.out_for_delivery ||
        existing.status === OmsOrderStatus.shipped) &&
      existing.outboundOrder?.status === OutboundOrderStatus.externally_fulfilled
    ) {
      return serializeOmsOrder(existing);
    }

    assertOmsTransition(existing.status, 'record_external_fulfillment' as never, 'admin');

    if (!existing.outboundOrderId) {
      throw new InvalidStateException(
        'External fulfillment requires a linked outbound order. Approve the order first.',
      );
    }

    const updated = await withTenantRls(this.prisma, user, async (tx) => {
      const outbound = await tx.outboundOrder.findUnique({
        where: { id: existing.outboundOrderId! },
        select: { id: true, status: true },
      });
      if (!outbound) {
        throw new NotFoundException('Linked outbound order not found.');
      }
      if (
        outbound.status !== OutboundOrderStatus.draft &&
        outbound.status !== OutboundOrderStatus.allocated &&
        outbound.status !== OutboundOrderStatus.pending_approval &&
        outbound.status !== OutboundOrderStatus.externally_fulfilled
      ) {
        throw new InvalidStateException(
          `External fulfillment is only allowed while outbound is draft/allocated (current: ${outbound.status}).`,
        );
      }

      if (outbound.status !== OutboundOrderStatus.externally_fulfilled) {
        await tx.outboundOrder.update({
          where: { id: outbound.id },
          data: { status: OutboundOrderStatus.externally_fulfilled },
        });
      }

      const row = await tx.omsOrder.update({
        where: { id },
        data: {
          status: OmsOrderStatus.out_for_delivery,
          outForDeliveryAt: existing.outForDeliveryAt ?? new Date(),
        },
        include: ORDER_INCLUDE,
      });

      await this.events.record(tx, {
        omsOrderId: id,
        outboundOrderId: outbound.id,
        companyId: row.companyId,
        eventType: 'oms.externally_fulfilled',
        createdBy: user.id,
        payload: {
          omsFrom: existing.status,
          omsTo: OmsOrderStatus.out_for_delivery,
          outboundFrom: outbound.status,
          outboundTo: OutboundOrderStatus.externally_fulfilled,
        },
      });
      return row;
    });

    this.emitOms('oms.externally_fulfilled', updated.companyId, updated.id, updated.status);
    if (updated.outboundOrderId) {
      this.realtime.emitOutboundOrderUpdated(updated.companyId, {
        orderId: updated.outboundOrderId,
        status: OutboundOrderStatus.externally_fulfilled,
        reason: 'external_fulfillment',
      });
    }
    return serializeOmsOrder(updated);
  }

  async markDelivered(id: string, user: AuthPrincipal) {
    const existing = await this.resolveOrder(id, user);

    if (existing.status === OmsOrderStatus.delivered) {
      if (
        existing.paymentMethod === 'COD' &&
        existing.codGenerationStatus !== 'ok'
      ) {
        await this.cod.generateForDeliveredOrder(user, existing.id);
        const refreshed = await this.resolveOrder(id, user);
        return serializeOmsOrder(refreshed);
      }
      return serializeOmsOrder(existing);
    }

    assertOmsTransition(existing.status, 'mark_delivered', 'admin');

    if (
      existing.status === OmsOrderStatus.failed_delivery ||
      existing.status === OmsOrderStatus.return_pending_receipt
    ) {
      await this.autoReturn.cancelUnconfirmedDraftReturns({
        omsOrderId: existing.id,
        companyId: existing.companyId,
        reason: `Auto-cancelled: admin marked order delivered.`,
      });
    }

    const updated = await withTenantRls(this.prisma, user, async (tx) => {
      const row = await tx.omsOrder.update({
        where: { id },
        data: {
          status: OmsOrderStatus.delivered,
          deliveredAt: new Date(),
          codGenerationStatus:
            existing.paymentMethod === 'COD' ? 'pending' : 'none',
        },
        include: ORDER_INCLUDE,
      });
      await syncOutboundOnOmsTerminal(tx, row.outboundOrderId, 'delivered');
      await this.events.record(tx, {
        omsOrderId: id,
        outboundOrderId: row.outboundOrderId ?? undefined,
        companyId: row.companyId,
        eventType: 'oms.delivered',
        createdBy: user.id,
      });
      // D-141 (owner 2026-12-16): delivering closes the movement with "Delivered successfully".
      await recordAutoDeliveredInTx(tx, {
        omsOrderId: row.id,
        companyId: row.companyId,
        outboundOrderId: row.outboundOrderId,
        actorId: user.id,
      });
      return row;
    });

    this.emitOms('oms.delivered', updated.companyId, updated.id, updated.status);
    await this.notifications
      ?.notifyAdminsOmsDelivered({
        companyName: updated.company?.name,
        orderId: updated.id,
        orderNumber: updated.orderNumber,
      })
      .catch(() => undefined);

    if (updated.paymentMethod === 'COD') {
      try {
        await this.cod.generateForDeliveredOrder(user, updated.id);
      } catch {
        await this.prisma.omsOrder.update({
          where: { id: updated.id },
          data: { codGenerationStatus: 'failed' },
        });
      }
    }

    const fresh = await this.resolveOrder(id, user);
    return serializeOmsOrder(fresh);
  }

  async revertDelivery(
    id: string,
    user: AuthPrincipal,
    dto: { reason: string },
  ) {
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new BadRequestException('A reason is required to revert delivery.');
    }

    // D-126 (D-007): a revert invalidates the COD, a finance write: super_admin, wh_manager, finance.
    assertFinanceLevel(user, 'write');
    const existing = await this.resolveOrder(id, user);
    assertOmsTransition(existing.status, 'delivery_revert', 'admin');

    // M1-02: one transaction with the order row locked, so the COD is voided only when the order
    // really leaves Delivered, and an Available COD refuses the whole revert with nothing changed.
    const { row: updated, voided } = await withTenantRls(this.prisma, user, async (tx) => {
      await tx.$queryRaw`SELECT id FROM oms_orders WHERE id = ${existing.id}::uuid FOR UPDATE`;
      const current = await tx.omsOrder.findUniqueOrThrow({ where: { id: existing.id }, select: { status: true } });
      const next = assertOmsTransition(current.status, 'delivery_revert', 'admin');

      // Void COD before status leaves Delivered so portals stop showing a stale COD record.
      const voided = await this.cod.voidForDeliveryRevertInTx(tx, user, existing.id, reason);

      const row = await tx.omsOrder.update({
        where: { id: existing.id },
        data: {
          status: next,
          deliveredAt: null,
        },
        include: ORDER_INCLUDE,
      });
      await syncOutboundOnOmsTerminal(tx, row.outboundOrderId, 'delivery_reverted');
      await this.events.record(tx, {
        omsOrderId: row.id,
        outboundOrderId: row.outboundOrderId ?? undefined,
        companyId: row.companyId,
        eventType: 'oms.delivery_reverted',
        createdBy: user.id,
        payload: { reason, previousStatus: OmsOrderStatus.delivered, newStatus: next },
      });
      return { row, voided };
    });

    if (voided) this.cod.emitDeliveryRevertVoid(updated.companyId, updated.id, voided.codRecordId);
    this.emitOms('oms.delivery_reverted', updated.companyId, updated.id, updated.status);
    await this.notifications
      ?.dismissAdminOrderEventNotification(
        'oms_order',
        updated.id,
        ADMIN_NOTIFICATION_TYPES.omsOrderDelivered,
      )
      .catch(() => undefined);
    return serializeOmsOrder(updated);
  }

  async markReturned(id: string, user: AuthPrincipal) {
    const existing = await this.resolveOrder(id, user);

    // M1-01 (D-127): Out for delivery -> Return pending receipt is the staff return start
    // (Failed delivery no longer exists as a status).
    assertOmsTransition(existing.status, 'mark_returned', 'admin');

    const res = await this.autoReturn.processCarrierReturnEvent({
      omsOrderId: existing.id,
      awb: existing.trackingNumber || 'MANUAL',
      stage: 'return_created',
      reason: 'Admin coordinated return / تنسيق المرتجع',
      timestamp: new Date(),
      principal: user,
    });
    if (!res.success) {
      throw new BadRequestException(res.message || 'Failed to create return pending receipt.');
    }

    const refreshed = await this.resolveOrder(id, user);
    return serializeOmsOrder(refreshed);
  }

  async undoConfirmedReturn(id: string, user: AuthPrincipal) {
    const existing = await this.resolveOrder(id, user);
    return this.autoReturn.undoConfirmedReturn(user, existing.id);
  }

  async rollbackReturn(
    id: string,
    user: AuthPrincipal,
    options?: { targetStatus?: 'out_for_delivery' | 'ready_to_ship' },
  ) {
    const existing = await this.resolveOrder(id, user);
    const completedReturn = await this.prisma.omsReturn.findFirst({
      where: { omsOrderId: existing.id, status: 'completed' },
      orderBy: { completedAt: 'desc' },
      select: { id: true },
    });
    if (!completedReturn) {
      throw new NotFoundException('No completed return found for this order to rollback.');
    }
    return this.omsReturns.rollbackReturn(completedReturn.id, user, options);
  }

  /** M1-05 (D-134): `dto.lines` is the receipt form (good quantity per line); no lines = full receipt. */
  async confirmReturnReceipt(id: string, user: AuthPrincipal, dto: ConfirmReturnReceiptDto = {}) {
    const existing = await this.resolveOrder(id, user);
    const res = await this.autoReturn.confirmWarehouseReturnReceiptForOrder(
      user,
      existing.id,
      undefined,
      dto.lines,
    );
    if (!res.success) {
      throw new BadRequestException(res.message || 'Failed to confirm return receipt.');
    }
    const fresh = await this.prisma.omsOrder.findUnique({
      where: { id: existing.id },
      include: ORDER_INCLUDE,
    });
    return serializeOmsOrder(fresh!);
  }

  async collectCod(_id: string, _user: AuthPrincipal) {
    throw new BadRequestException(
      'Use COD module: PATCH /cod/records/:id/status. Legacy collect on OMS order is removed.',
    );
  }

  async settleCod(_id: string, _user: AuthPrincipal) {
    throw new BadRequestException(
      'Use COD module: PATCH /cod/records/:id/status to paid_out. Legacy settle on OMS order is removed.',
    );
  }

  async timeline(id: string, user: AuthPrincipal) {
    const order = await this.resolveOrder(id, user);
    return this.events.listForOrder(order.id);
  }

  /** D-182: with the currency of the order, so the answer filter knows whether a changed fee may be read. */
  async staffTimeline(id: string, user: AuthPrincipal) {
    const order = await this.resolveOrder(id, user);
    const events = await this.events.listForOrder(order.id);
    return events.map((e) => ({ ...e, orderCurrency: order.currency }));
  }

  /** Called from outbound.create when OMS extras are supplied — keeps legacy path working. */
  async mirrorFromOutbound(
    tx: Prisma.TransactionClient,
    params: {
      outbound: {
        id: string;
        companyId: string;
        createdBy: string;
        destinationAddress: string;
        requiredShipDate: Date;
        carrier: string | null;
        clientReference: string | null;
        notes: string | null;
        requiresPacking: boolean;
        recipientName: string | null;
        recipientPhone: string | null;
        city: string | null;
        district: string | null;
        addressLine1: string | null;
        addressLine2: string | null;
        deliveryInstructions: string | null;
        paymentMethod: string | null;
        subtotal: Prisma.Decimal | null;
        shippingFee: Prisma.Decimal | null;
        codAmount: Prisma.Decimal | null;
        currency: string | null;
        codStatus: string | null;
        allocationStatus: string;
        storeChannel: string | null;
        externalReference: string | null;
        status: string;
        createdAt: Date;
        updatedAt: Date;
      };
      lines: Array<{
        productId: string;
        requestedQuantity: Prisma.Decimal;
        specificLotId: string | null;
        lineNumber: number;
        unitPrice: Prisma.Decimal | null;
        lineTotal: Prisma.Decimal | null;
        discountAmount: Prisma.Decimal | null;
      }>;
      actorUserId: string;
      recordEvent?: boolean;
    },
  ) {
    const o = params.outbound;
    const feeEstimateRate = await estimateRate(tx, storedCurrency(o.currency));
    const created = await tx.omsOrder.create({
      data: {
        companyId: o.companyId,
        outboundOrderId: o.id,
        destinationAddress: o.destinationAddress,
        requiredShipDate: o.requiredShipDate,
        carrier: o.carrier,
        clientReference: o.clientReference,
        notes: o.notes,
        requiresPacking: o.requiresPacking,
        recipientName: o.recipientName,
        recipientPhone: o.recipientPhone,
        city: o.city,
        district: o.district,
        addressLine1: o.addressLine1,
        addressLine2: o.addressLine2,
        deliveryInstructions: o.deliveryInstructions,
        paymentMethod: o.paymentMethod as never,
        subtotal: o.subtotal ?? undefined,
        shippingFee: o.shippingFee ?? undefined,
        codAmount: o.codAmount ?? undefined,
        currency: o.currency ?? 'USD',
        feeEstimateRate,
        codStatus: o.codStatus as never,
        allocationStatus: o.allocationStatus as never,
        storeChannel: o.storeChannel,
        externalReference: o.externalReference,
        status: mapOutboundStatusToOms(o.status) ?? OmsOrderStatus.processing,
        createdBy: o.createdBy,
        createdAt: o.createdAt,
        updatedAt: o.updatedAt,
        lines: {
          create: params.lines.map((line) => ({
            productId: line.productId,
            requestedQuantity: line.requestedQuantity,
            specificLotId: line.specificLotId,
            lineNumber: line.lineNumber,
            unitPrice: line.unitPrice ?? undefined,
            lineTotal: line.lineTotal ?? undefined,
            discountAmount: line.discountAmount ?? undefined,
          })),
        },
      },
    });

    if (params.recordEvent !== false) {
      await this.events.record(tx, {
        omsOrderId: created.id,
        outboundOrderId: o.id,
        companyId: o.companyId,
        eventType: 'order.created',
        createdBy: params.actorUserId,
        payload: { source: 'wms-outbound' },
      });
    }

    return created;
  }

  /** M1-07 (D-131): what may still be edited on this order, and why not (one rule for API and forms). */
  private editRulesFor(
    order: Parameters<OmsOrdersService['editFactsFor']>[0] & {
      outboundOrder?: {
        carrierShipments?: Array<{
          status?: string | null;
          supersededAt?: Date | string | null;
          providerCode?: string | null;
          lastTrackingStatus?: string | null;
          originalCarrierStatus?: string | null;
        }> | null;
      } | null;
    },
    hasCodRecord: boolean,
    staff = false,
  ) {
    const facts = { ...this.editFactsFor(order), hasCodRecord };
    const shipment = pickActiveCarrierShipment(order.outboundOrder?.carrierShipments ?? []);
    // D-151: staff edit everything in any status; the client's rules are unchanged.
    const details = staff ? null : detailsEditBlock(facts);
    const lines = staff ? null : lineEditBlock(facts);
    const carrier = carrierChangeDecision(
      facts,
      shipment
        ? {
            providerCode: shipment.providerCode,
            lastTrackingStatus: shipment.lastTrackingStatus,
            originalCarrierStatus: shipment.originalCarrierStatus,
          }
        : null,
    );
    return {
      details: { editable: !details, reason: details?.message ?? null },
      lines: { editable: !lines, reason: lines?.message ?? null },
      contact: { editable: !details, reason: details?.message ?? null },
      carrierChange: carrier.allowed
        ? { allowed: true, requiresCancel: carrier.requiresCancel, reason: null }
        : { allowed: false, requiresCancel: false, reason: carrier.reason },
      hasActiveShipment: !!shipment,
    };
  }

  /**
   * M1-07 (D-131; REMAINING-WORK-AGREED.md section 8): change the carrier before the carrier has the parcel.
   * Reuses the M6 pre-handover cancel-and-unlink (`cancelCarrierShipmentForOrder`), so exactly one active
   * shipment exists afterwards (FIN-0035). After handover the carrier cannot cancel: 409 with the reason,
   * and the return flow applies. Nothing is cancelled when the rule refuses.
   */
  async changeCarrier(id: string, user: AuthPrincipal, dto: ChangeOmsCarrierDto) {
    // Same roles as cancelling a carrier shipment (the same action, plus choosing the next carrier).
    if (user.role !== 'super_admin' && user.role !== 'wh_manager' && user.role !== 'wh_operator') {
      throw new ForbiddenException('Changing the carrier is restricted to warehouse staff and administrators.');
    }
    const existing = await this.resolveOrder(id, user);
    const shipment = pickActiveCarrierShipment(existing.outboundOrder?.carrierShipments ?? []);
    const decision = carrierChangeDecision(
      this.editFactsFor(existing),
      shipment
        ? {
            providerCode: shipment.providerCode,
            lastTrackingStatus: (shipment as { lastTrackingStatus?: string | null }).lastTrackingStatus,
            originalCarrierStatus: (shipment as { originalCarrierStatus?: string | null }).originalCarrierStatus,
          }
        : null,
    );
    if (!decision.allowed) throw new InvalidStateException(decision.reason);
    if (dto.force === true) {
      throw new BadRequestException(
        'A carrier change never uses force release: the old carrier must confirm the cancel first (D-133).',
      );
    }

    const newCode = dto.shippingProviderCode?.trim() || null;
    const previousCode = shipment?.providerCode ?? existing.shippingProviderCode ?? null;
    if (newCode) {
      // Same checks as choosing a carrier in an edit: the carrier must be live and connected.
      await this.shipping.assertLiveCarrierSelection({
        fields: {
          shippingMethod: ShippingMethod.carrier,
          shippingProviderCode: newCode,
          shippingServiceId: dto.shippingServiceId ?? null,
          shippingHubId: dto.shippingHubId ?? null,
        } as never,
        governorate: existing.city,
        city: existing.district,
        neighborhood: existing.addressLine1,
      });
    }

    if (decision.requiresCancel) {
      const cancelled = await this.shippingTracking.cancelCarrierShipmentForOrder({
        omsOrderId: existing.id,
        user,
        reason: dto.reason?.trim() || 'Carrier changed before handover (M1-07)',
        // D-133 (b): never "force release" for a carrier change; the old carrier must confirm the cancel.
        force: false,
      });
      if (!cancelled.success) {
        // The carrier did not confirm the cancel: nothing changed, and the reason is shown as it is.
        throw new InvalidStateException(cancelled.message || 'The carrier shipment could not be cancelled.');
      }
    }

    const updated = await withTenantRls(this.prisma, user, async (tx) => {
      const current = await tx.omsOrder.findUnique({
        where: { id: existing.id },
        select: { outboundOrderId: true },
      });
      if (newCode) {
        const selection = {
          shippingMethod: ShippingMethod.carrier,
          shippingProviderCode: newCode,
          shippingServiceId: dto.shippingServiceId ?? null,
          shippingHubId: dto.shippingHubId ?? null,
        };
        await tx.omsOrder.update({ where: { id: existing.id }, data: selection });
        if (current?.outboundOrderId) {
          await tx.outboundOrder.update({ where: { id: current.outboundOrderId }, data: selection });
        }
      }
      await this.events.record(tx, {
        omsOrderId: existing.id,
        outboundOrderId: current?.outboundOrderId ?? undefined,
        companyId: existing.companyId,
        eventType: 'order.carrier_changed',
        createdBy: user.id,
        payload: { fromProvider: previousCode, toProvider: newCode, cancelledShipment: decision.requiresCancel },
      });
      return tx.omsOrder.findUnique({ where: { id: existing.id }, include: ORDER_INCLUDE });
    });
    if (!updated) throw new NotFoundException('OMS order not found.');
    this.emitOms('order.updated', updated.companyId, updated.id, updated.status);
    return serializeOmsOrder(updated);
  }

  /** M1-07 (D-131): the facts the edit rules read, from a loaded order. */
  private editFactsFor(order: {
    status: string;
    outboundOrder?: {
      status?: string | null;
      pickingStartedAt?: Date | string | null;
      shippedAt?: Date | string | null;
    } | null;
  }): EditFacts {
    return {
      omsStatus: String(order.status),
      outboundStatus: order.outboundOrder?.status ?? null,
      pickingStartedAt: order.outboundOrder?.pickingStartedAt ?? null,
      shippedAt: order.outboundOrder?.shippedAt ?? null,
    };
  }

  /**
   * M1-07 (D-131): validates a new product list with the same rules as create (one line per product, same
   * company, orderable, measured, whole units for discrete products) and prepares the stored lines. A line
   * that keeps its product keeps its price and discount when the request does not send them. A price sent as
   * null is cleared, on a prepaid order only (D-159).
   */
  private async validateEditLines(
    existing: {
      companyId: string;
      status?: OmsOrderStatus | string | null;
      outboundOrderId?: string | null;
      lines: Array<{
        productId: string;
        unitPrice?: Prisma.Decimal | null;
        discountAmount?: Prisma.Decimal | null;
        specificLotId?: string | null;
      }>;
    },
    lines: Array<{
      productId: string;
      requestedQuantity: number;
      unitPrice?: number | null;
      discountAmount?: number;
      specificLotId?: string;
    }>,
    paymentMethod?: string | null,
  ): Promise<{ lines: PlannedEditLine[]; products: Map<string, { weightKg: unknown; volumeCbm: unknown }> }> {
    if (!lines.length) {
      throw new BadRequestException('An order needs at least one product line.');
    }
    const productIds = Array.from(new Set(lines.map((l) => l.productId)));
    const products = await this.prisma.product.findMany({
      where: { id: { in: productIds } },
      select: {
        id: true,
        companyId: true,
        status: true,
        uom: true,
        sku: true,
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
    if (products.some((p) => p.companyId !== existing.companyId)) {
      throw new BadRequestException('All line products must belong to the same company as the order.');
    }
    const productById = new Map(products.map((p) => [p.id, p]));
    const onOrder = new Map(existing.lines.map((l) => [l.productId, l]));
    // Products already on the order stay allowed even if they were archived since (their line is kept).
    const added = products.filter((p) => !onOrder.has(p.id));
    for (const p of added) assertProductOrderableForOrders(p.status);
    // Owner 2026-12-13: before approval an unmeasured product only holds the order; once approved, an
    // added product must already be measured.
    if (existing.outboundOrderId || !OMS_PRE_FULFILLMENT.has(existing.status as OmsOrderStatus)) {
      assertAddedProductsMeasured(added);
    }

    const seen = new Set<string>();
    const planned: PlannedEditLine[] = [];
    for (const l of lines) {
      const p = productById.get(l.productId)!;
      if (seen.has(l.productId)) {
        throw new BadRequestException(
          `Duplicate product line: SKU "${p.sku}" appears more than once in the order. Each product can only appear once.`,
        );
      }
      seen.add(l.productId);
      assertDiscreteUomPositiveIntegerQuantity(p.uom, l.requestedQuantity, 'Requested quantity');
      const kept = onOrder.get(l.productId);
      const qty = new Prisma.Decimal(l.requestedQuantity);
      const clearsPrice = l.unitPrice === null;
      if (clearsPrice && kept?.unitPrice != null && paymentMethod !== undefined && paymentMethod !== 'PREPAID') {
        throw new BadRequestException(
          'A price can be removed only on a prepaid order. / يمكن حذف السعر في الطلب المدفوع مسبقاً فقط.',
        );
      }
      const unitPrice =
        l.unitPrice != null ? storedUnitPrice(paymentMethod, l.unitPrice) : clearsPrice ? null : (kept?.unitPrice ?? null);
      const discount =
        l.discountAmount != null
          ? new Prisma.Decimal(l.discountAmount)
          : (kept?.discountAmount ?? null);
      const lineTotal =
        unitPrice != null
          ? Prisma.Decimal.max(0, unitPrice.mul(qty).sub(discount ?? new Prisma.Decimal(0)))
          : null;
      planned.push({
        productId: l.productId,
        qty,
        unitPrice,
        discount,
        lineTotal,
        specificLotId: l.specificLotId ?? kept?.specificLotId ?? null,
      });
    }
    return {
      lines: planned,
      products: new Map(products.map((p) => [p.id, { weightKg: p.weightKg, volumeCbm: p.volumeCbm }])),
    };
  }

  /** 409 with the names of the products that are short (nothing was changed). */
  private stockShortConflict(
    rows: Array<{ sku: string; name: string; requested: string; available: string; productId: string }>,
  ): DomainException {
    const names = rows
      .map((r) => `${r.sku} - ${r.name} (requested ${r.requested}, available ${r.available})`)
      .join('; ');
    return new DomainException(
      'INSUFFICIENT_STOCK',
      `Not enough stock to change the products: ${names}. Nothing was changed.`,
      HttpStatus.CONFLICT,
      rows,
    );
  }

  /** Available stock per product (own reservation already released) against the new lines. */
  private async assertStockForEditedLines(
    tx: Prisma.TransactionClient,
    companyId: string,
    planned: PlannedEditLine[],
  ): Promise<void> {
    const ids = planned.map((p) => p.productId);
    const availability = await tx.currentStock.groupBy({
      by: ['productId'],
      where: { companyId, productId: { in: ids }, status: 'available' },
      _sum: { quantityAvailable: true },
    });
    const availMap = new Map(
      availability.map((a) => [a.productId, a._sum.quantityAvailable ?? new Prisma.Decimal(0)]),
    );
    const short = planned.filter((p) => p.qty.greaterThan(availMap.get(p.productId) ?? new Prisma.Decimal(0)));
    if (!short.length) return;
    const products = await tx.product.findMany({
      where: { id: { in: short.map((p) => p.productId) } },
      select: { id: true, sku: true, name: true },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    throw this.stockShortConflict(
      short.map((p) => ({
        productId: p.productId,
        sku: byId.get(p.productId)?.sku ?? p.productId,
        name: byId.get(p.productId)?.name ?? '',
        requested: p.qty.toString(),
        available: (availMap.get(p.productId) ?? new Prisma.Decimal(0)).toString(),
      })),
    );
  }

  /** OMS lines: a product that stays keeps its line (and its traceability links). */
  private async writeOmsLinesInTx(
    tx: Prisma.TransactionClient,
    existing: { id: string; lines: Array<{ id: string; productId: string }> },
    planned: PlannedEditLine[],
  ): Promise<void> {
    const keep = new Set(planned.map((p) => p.productId));
    const removeIds = existing.lines.filter((l) => !keep.has(l.productId)).map((l) => l.id);
    if (removeIds.length) await tx.omsOrderLine.deleteMany({ where: { id: { in: removeIds } } });
    const omsByProduct = new Map(existing.lines.map((l) => [l.productId, l]));
    let lineNumber = 0;
    for (const p of planned) {
      lineNumber += 1;
      const data = {
        requestedQuantity: p.qty,
        unitPrice: p.unitPrice,
        lineTotal: p.lineTotal,
        discountAmount: p.discount,
        specificLotId: p.specificLotId,
        lineNumber,
      };
      const cur = omsByProduct.get(p.productId);
      if (cur) {
        await tx.omsOrderLine.update({ where: { id: cur.id }, data });
      } else {
        await tx.omsOrderLine.create({
          data: { omsOrderId: existing.id, productId: p.productId, ...data },
        });
      }
    }
  }

  private async staffStageInTx(
    tx: Prisma.TransactionClient,
    order: Parameters<OmsOrdersService['editFactsFor']>[0] & { outboundOrderId: string | null },
  ) {
    const facts = this.editFactsFor(order);
    return staffLineStage({
      ...facts,
      hasOutbound: !!order.outboundOrderId,
      hasTakenStock:
        facts.shippedAt && order.outboundOrderId && this.pickedEdit
          ? await this.pickedEdit.hasTakenStock(tx, order.outboundOrderId)
          : false,
    });
  }

  /**
   * D-151: staff change the products of an order in any status. The order row is already locked. The OMS
   * lines are written, then the stock follows by the difference, the way the order's stage needs it
   * (`staffLineStage`). Throws (409) on a shortage, so the caller's transaction rolls everything back.
   */
  private async replaceLinesForStaffInTx(
    tx: Prisma.TransactionClient,
    existing: Parameters<OmsOrdersService['editFactsFor']>[0] & {
      id: string;
      companyId: string;
      status: OmsOrderStatus;
      outboundOrderId: string | null;
      lines: Array<{ id: string; productId: string; specificLotId?: string | null }>;
    },
    planned: PlannedEditLine[],
    user: AuthPrincipal,
    editId: string,
  ): Promise<{ changed: boolean; instructions: PickedStockInstruction[] }> {
    const fresh = await tx.omsOrder.findUniqueOrThrow({
      where: { id: existing.id },
      select: {
        status: true,
        outboundOrderId: true,
        outboundOrder: { select: { id: true, status: true, pickingStartedAt: true, shippedAt: true } },
      },
    });
    await this.assertNotBelowReturned(tx, existing.id, planned);
    const stage = await this.staffStageInTx(tx, fresh);
    const outboundId = existing.outboundOrderId;
    if (stage === 'before_picking') {
      const changed = await this.replaceLinesInTx(tx, existing, planned, user, true);
      await this.pickedEdit?.syncWaitingPickTasks(tx, outboundId!);
      return { changed, instructions: [] };
    }
    await this.writeOmsLinesInTx(tx, existing, planned);
    if (!outboundId) return { changed: false, instructions: [] };
    if (!this.pickedEdit) throw new InvalidStateException('The stock of this order cannot be corrected right now.');
    if (stage === 'lines_only') {
      await this.pickedEdit.writeOutboundLines(tx, outboundId, planned, false);
      return { changed: false, instructions: [] };
    }
    if (stage === 'sent') return this.pickedEdit.applySentInTx(tx, outboundId, planned, { operatorId: user.id, editId });
    const res = await this.pickedEdit.applyInTx(tx, outboundId, planned);
    await this.pickedEdit.syncWaitingPickTasks(tx, outboundId);
    return res;
  }

  /** A product can never go below what the customer already sent back (an open return counts too). */
  private async assertNotBelowReturned(tx: Prisma.TransactionClient, orderId: string, planned: PlannedEditLine[]): Promise<void> {
    const returned = await returnedQtyByProduct(tx, orderId);
    const low = [...returned].filter(([productId, qty]) => qty.greaterThan(planned.find((p) => p.productId === productId)?.qty ?? 0));
    if (!low.length) return;
    const products = await tx.product.findMany({ where: { id: { in: low.map(([id]) => id) } }, select: { id: true, sku: true, name: true } });
    const name = (id: string) => {
      const p = products.find((x) => x.id === id);
      return p ? `${p.sku} - ${p.name}` : id;
    };
    throw new InvalidStateException(
      `The quantity cannot be lower than what was already returned: ${low.map(([id, q]) => `${name(id)} (returned ${q.toString()})`).join('; ')}.`,
    );
  }

  /**
   * Owner 2026-12-11: the edit window shows, before saving, where to take extra units from and where to
   * put removed units back (orders already picked). Read only. Staff only.
   */
  async previewPickedLineStock(id: string, user: AuthPrincipal, lines: UpdateOmsOrderDto['lines']) {
    if (resolveOmsActorRole(user.role) === 'client') {
      throw new ForbiddenException('Only warehouse staff can preview stock changes.');
    }
    const existing = await this.resolveOrder(id, user);
    if (!lines?.length || !existing.outboundOrderId || !this.pickedEdit) {
      return { picked: false, instructions: [], shortages: [] };
    }
    const { lines: planned } = await this.validateEditLines(existing, lines);
    const pickedEdit = this.pickedEdit;
    const outboundOrderId = existing.outboundOrderId;
    const out = await withTenantRls(this.prisma, user, async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL TRANSACTION READ ONLY');
      const stage = await this.staffStageInTx(tx, existing);
      if (stage !== 'reserved' && stage !== 'sent') return null;
      return pickedEdit.preview(tx, outboundOrderId, planned, stage === 'sent');
    });
    return out ? { picked: true, ...out } : { picked: false, instructions: [], shortages: [] };
  }

  /**
   * M1-07 (D-131; REMAINING-WORK-AGREED.md section 8): replace the product list of an order that picking
   * has not started on. Runs inside the caller's transaction: the order row is locked, the rule is checked
   * again on fresh facts, the old stock reservation is released (existing helper), the OMS and outbound
   * lines are updated (a product that stays keeps its line id), stock is checked and the new reservation
   * is made (existing helper). Any failure throws and the caller's transaction rolls everything back.
   * Fees, settlements and COD records are not touched here. Returns true when a reservation was re-made.
   */
  private async replaceLinesInTx(
    tx: Prisma.TransactionClient,
    existing: {
      id: string;
      companyId: string;
      status: OmsOrderStatus;
      outboundOrderId: string | null;
      lines: Array<{ id: string; productId: string; specificLotId?: string | null }>;
    },
    planned: PlannedEditLine[],
    user: AuthPrincipal,
    staff = false,
  ): Promise<boolean> {
    const claimed = await tx.omsOrder.updateMany({
      where: { id: existing.id, status: existing.status },
      data: { updatedAt: new Date() },
    });
    if (claimed.count !== 1) {
      throw new InvalidStateException('Order changed state concurrently; refresh and retry.');
    }
    const fresh = await tx.omsOrder.findUnique({
      where: { id: existing.id },
      select: {
        status: true,
        outboundOrder: { select: { id: true, status: true, pickingStartedAt: true, shippedAt: true } },
        codRecord: { select: { id: true } },
      },
    });
    if (!fresh) throw new NotFoundException('OMS order not found.');
    const block = lineEditBlock({
      ...this.editFactsFor(fresh),
      hasCodRecord: !!fresh.codRecord,
    });
    if (block && !staff) throw new InvalidStateException(block.message);

    const outboundId = existing.outboundOrderId;
    let released = false;
    if (outboundId && this.allocation.isEnabled()) {
      await this.allocation.releaseAllocation(tx, {
        outboundOrderId: outboundId,
        companyId: existing.companyId,
        actorUserId: user.id,
      });
      released = true;
    }

    // OMS lines: a product that stays keeps its line (and its traceability links).
    const keep = new Set(planned.map((p) => p.productId));
    await this.writeOmsLinesInTx(tx, existing, planned);
    let lineNumber = 0;

    if (!outboundId) return false;

    // Outbound lines (the warehouse copy), then stock and the new reservation.
    const outLines = await tx.outboundOrderLine.findMany({ where: { outboundOrderId: outboundId } });
    const outRemove = outLines.filter((l) => !keep.has(l.productId)).map((l) => l.id);
    if (outRemove.length) await tx.outboundOrderLine.deleteMany({ where: { id: { in: outRemove } } });
    const outByProduct = new Map(outLines.map((l) => [l.productId, l]));
    lineNumber = 0;
    for (const p of planned) {
      lineNumber += 1;
      const data = {
        requestedQuantity: p.qty,
        unitPrice: p.unitPrice,
        lineTotal: p.lineTotal,
        discountAmount: p.discount,
        specificLotId: p.specificLotId,
        lineNumber,
      };
      const cur = outByProduct.get(p.productId);
      if (cur) {
        await tx.outboundOrderLine.update({ where: { id: cur.id }, data });
      } else {
        await tx.outboundOrderLine.create({
          data: { outboundOrderId: outboundId, productId: p.productId, ...data },
        });
      }
    }

    await this.assertStockForEditedLines(tx, existing.companyId, planned);

    if (this.allocation.isEnabled()) {
      const lines = await tx.outboundOrderLine.findMany({
        where: { outboundOrderId: outboundId },
        orderBy: { lineNumber: 'asc' },
      });
      try {
        await this.allocation.allocateOrder(tx, {
          outboundOrderId: outboundId,
          companyId: existing.companyId,
          actorUserId: user.id,
          previousStatus: fresh.outboundOrder?.status,
          omsOrderId: existing.id,
          lines: lines.map((line) => ({
            outboundOrderLineId: line.id,
            productId: line.productId,
            requestedQty: line.requestedQuantity,
            specificLotId: line.specificLotId,
          })),
        });
      } catch (err) {
        if (err instanceof InsufficientStockException) {
          // A race with another order: say which products, and roll back (the old reservation stays).
          const names = await tx.product.findMany({
            where: { id: { in: planned.map((p) => p.productId) } },
            select: { id: true, sku: true, name: true },
          });
          const byId = new Map(names.map((p) => [p.id, p]));
          throw this.stockShortConflict(
            planned.map((p) => ({
              productId: p.productId,
              sku: byId.get(p.productId)?.sku ?? p.productId,
              name: byId.get(p.productId)?.name ?? '',
              requested: p.qty.toString(),
              available: 'less than requested',
            })),
          );
        }
        throw err;
      }
    }
    return released;
  }

  private async resolveOrder(id: string, user: AuthPrincipal) {
    return withTenantRls(this.prisma, user, async (tx) => {
      let order = await tx.omsOrder.findUnique({
        where: { id },
        include: ORDER_INCLUDE,
      });
      if (!order) {
        order = await tx.omsOrder.findFirst({
          where: { outboundOrderId: id },
          include: ORDER_INCLUDE,
        });
      }
      if (!order) throw new NotFoundException('OMS order not found.');
      this.companyAccess.validateResourceOwnership(user, order);
      return order;
    });
  }

  private async assertOutboundLinkable(
    user: AuthPrincipal,
    outboundOrderId: string,
    companyId: string,
    excludeOmsOrderId?: string,
    currency?: string | null,
  ) {
    const outbound = await this.outbound.findById(outboundOrderId, user);
    if (outbound.companyId !== companyId) {
      throw new BadRequestException('Outbound order must belong to the same company.');
    }
    // The warehouse order takes the amounts of the online order, so both are in one currency.
    assertSameCurrency(currency ?? 'USD', outbound.currency);
    const existing = await this.prisma.omsOrder.findFirst({
      where: {
        outboundOrderId,
        ...(excludeOmsOrderId ? { NOT: { id: excludeOmsOrderId } } : {}),
      },
      select: { id: true },
    });
    if (existing) {
      throw new BadRequestException('Outbound order is already linked to another OMS order.');
    }
  }

  private async allocateLinkedOutbound(
    tx: Prisma.TransactionClient,
    user: AuthPrincipal,
    omsOrderId: string,
    outboundOrderId: string,
    dto: AllocateOmsOrderDto,
  ) {
    await this.allocation.assertAllocatable(tx, outboundOrderId);
    const full = await tx.outboundOrder.findUnique({
      where: { id: outboundOrderId },
      include: { lines: true },
    });
    if (!full) throw new NotFoundException('Linked outbound order not found.');

    await this.allocation.allocateOrder(tx, {
      outboundOrderId: full.id,
      companyId: full.companyId,
      warehouseId: dto.warehouseId,
      actorUserId: user.id,
      previousStatus: full.status,
      lines: full.lines.map((line) => ({
        outboundOrderLineId: line.id,
        productId: line.productId,
        requestedQty: line.requestedQuantity,
        specificLotId: line.specificLotId,
      })),
    });

    const currentOms = await tx.omsOrder.findUnique({
      where: { id: omsOrderId },
      select: { status: true },
    });
    const keepCommercial =
      currentOms?.status === OmsOrderStatus.processing ||
      currentOms?.status === OmsOrderStatus.ready_to_ship ||
      currentOms?.status === OmsOrderStatus.shipped ||
      currentOms?.status === OmsOrderStatus.out_for_delivery;

    await tx.omsOrder.update({
      where: { id: omsOrderId },
      data: {
        allocationStatus: 'allocated',
        allocatedAt: new Date(),
        ...(keepCommercial ? {} : { status: OmsOrderStatus.processing }),
      },
    });
    await this.events.record(tx, {
      omsOrderId,
      outboundOrderId,
      companyId: full.companyId,
      eventType: 'order.allocated',
      createdBy: user.id,
    });
  }

  private async transition(
    id: string,
    user: AuthPrincipal,
    opts: {
      allowed: OmsOrderStatus[];
      next: OmsOrderStatus;
      event: string;
      extra: Prisma.OmsOrderUpdateInput;
      outboundAllowed?: OutboundOrderStatus[];
      outboundNext?: OutboundOrderStatus;
    },
  ) {
    const updated = await withTenantRls(this.prisma, user, async (tx) => {
      const cur = await tx.omsOrder.findUnique({ where: { id } });
      if (!cur) throw new NotFoundException('Order not found.');
      this.companyAccess.validateResourceOwnership(user, cur);
      if (!opts.allowed.includes(cur.status)) {
        throw new InvalidStateException(
          `Cannot transition from ${cur.status} to ${opts.next}.`,
        );
      }

      if (
        cur.outboundOrderId &&
        opts.outboundAllowed &&
        opts.outboundNext
      ) {
        const outbound = await tx.outboundOrder.findUnique({
          where: { id: cur.outboundOrderId },
        });
        if (outbound && opts.outboundAllowed.includes(outbound.status)) {
          await tx.outboundOrder.update({
            where: { id: cur.outboundOrderId },
            data: { status: opts.outboundNext },
          });
          this.realtime.emitOutboundOrderUpdated(outbound.companyId, {
            orderId: outbound.id,
            status: opts.outboundNext,
            listItem: adminOutboundListItem({ ...outbound, status: opts.outboundNext }),
            reason: opts.event,
          });
        }
      }

      const row = await tx.omsOrder.update({
        where: { id },
        data: { status: opts.next, ...opts.extra },
        include: ORDER_INCLUDE,
      });
      await this.events.record(tx, {
        omsOrderId: id,
        outboundOrderId: row.outboundOrderId ?? undefined,
        companyId: row.companyId,
        eventType: opts.event,
        createdBy: user.id,
      });
      // Owner 2026-12-12: leaving the warehouse adds the first movement step (staff may delete it).
      if (opts.event === 'oms.shipped' && opts.next === OmsOrderStatus.out_for_delivery) {
        await recordAutoLeftWarehouseInTx(tx, {
          omsOrderId: row.id,
          companyId: row.companyId,
          outboundOrderId: row.outboundOrderId,
          actorId: user.id,
        });
      }
      return row;
    });

    this.emitOms(opts.event, updated.companyId, updated.id, updated.status);
    if (opts.event === 'oms.shipped' && opts.next === OmsOrderStatus.out_for_delivery) {
      // Owner 2026-12-16: the client is told the order is out for delivery (once).
      void this.notifications?.notifyClientOmsStatus?.(updated.id, 'out_for_delivery')?.catch(() => undefined);
    }
    return serializeOmsOrder(updated);
  }

  /**
   * Manually adjusts the client-facing shipping fee on an OMS order.
   * Can be performed by Admin / Super Admin regardless of order lifecycle status.
   * Updates shippingFee (the subtotal stays the products total, D-147) and creates an auditable order event.
   * Carrier shipment records, tracking numbers, and actual costs remain untouched.
   */
  /**
   * Owner 2026-12-12: the shipping fee typed in the order edit form. Same effect as the "Edit shipping
   * fee" action: the fee is fixed as a manual fee (so the fee engine keeps it), the outbound copy follows,
   * an open "missing fee" item is resolved, and the change is audited and shown on the timeline.
   */
  private async recordEditFormFeeInTx(
    tx: Prisma.TransactionClient,
    user: AuthPrincipal,
    existing: { id: string; orderNumber: string; companyId: string; outboundOrderId: string | null; shippingFee: Prisma.Decimal | null; clientShippingRateAppliedAt: Date | null; clientShippingRateBreakdown: unknown },
    newFee: Prisma.Decimal,
    reason: string,
  ) {
    const previousFee = existing.shippingFee ?? new Prisma.Decimal(0);
    const diff = newFee.sub(previousFee);
    const breakdown =
      typeof existing.clientShippingRateBreakdown === 'object' && existing.clientShippingRateBreakdown !== null
        ? (existing.clientShippingRateBreakdown as object)
        : {};
    await tx.omsOrder.update({
      where: { id: existing.id },
      data: {
        clientShippingRateAppliedAt: existing.clientShippingRateAppliedAt ?? new Date(),
        clientShippingRateBreakdown: {
          ...breakdown,
          manualOverride: true,
          adjustedAt: new Date().toISOString(),
          adjustedByUserId: user.id,
          adjustmentReason: reason,
          previousFee: previousFee.toString(),
          newFee: newFee.toString(),
          difference: diff.toString(),
        },
      },
    });
    if (existing.outboundOrderId) {
      await tx.outboundOrder.update({ where: { id: existing.outboundOrderId }, data: { shippingFee: newFee } });
    }
    await recordFinanceAudit(tx, user, {
      action: FINANCE_AUDIT_ACTIONS.SHIPPING_FEE_ADJUSTED,
      resourceType: 'oms_order',
      resourceId: existing.id,
      companyId: existing.companyId,
      reason,
      before: { shippingFee: previousFee.toFixed(2), fixedAt: existing.clientShippingRateAppliedAt?.toISOString() ?? null },
      after: { shippingFee: newFee.toFixed(2), mode: 'edit_form' },
    });
    await resolveOpenMissingValue(tx, {
      entityType: 'oms_order',
      entityId: existing.id,
      field: SHIPPING_FEE_FIELD,
      value: newFee.toFixed(2),
      userId: user.id,
    });
    await this.events.record(tx, {
      omsOrderId: existing.id,
      outboundOrderId: existing.outboundOrderId ?? undefined,
      companyId: existing.companyId,
      eventType: 'shipping_fee.adjusted',
      createdBy: user.id,
      payload: {
        orderId: existing.id,
        orderNumber: existing.orderNumber,
        previousShippingFee: previousFee.toString(),
        newShippingFee: newFee.toString(),
        difference: diff.toString(),
        reason,
        mode: 'edit_form',
      },
    });
  }

  async adjustShippingFee(
    user: AuthPrincipal,
    id: string,
    dto: { shippingFee: number; reason?: string },
    context?: { mode?: 'single' | 'bulk'; bulkBatchId?: string },
  ) {
    if (!isInternalAdminRole(user.role)) {
      throw new ForbiddenException('Only Admin and Super Admin users can adjust shipping fees.');
    }

    if (
      typeof dto.shippingFee !== 'number' ||
      !Number.isFinite(dto.shippingFee) ||
      dto.shippingFee < 0
    ) {
      throw new BadRequestException('Shipping fee must be a valid non-negative number.');
    }
    // FIN-0039: every manual change of what the client pays says why.
    const reason = typeof dto.reason === 'string' ? dto.reason.trim() : '';
    if (reason.length < 3) {
      throw new BadRequestException('A reason is required when adjusting the shipping fee. / السبب مطلوب عند تعديل رسوم الشحن.');
    }

    const result = await withTenantRls(this.prisma, user, async (tx) => {
      // Settlement first, then the order, as settling does: a payment and a second change wait for this one.
      await lockSettlementOfOrder(tx, 'oms_order', id);
      await tx.$queryRaw`SELECT id FROM oms_orders WHERE id = ${id}::uuid FOR UPDATE`;
      const order = await tx.omsOrder.findUnique({
        where: { id },
        include: {
          lines: true,
        },
      });

      if (!order) {
        throw new NotFoundException(`OMS order ${id} not found.`);
      }

      if (user.companyId && order.companyId !== user.companyId) {
        throw new ForbiddenException('Access to company resource denied.');
      }
      assertMaySetDollarFee(storedCurrency(order.currency), user);

      const previousFee = order.shippingFee != null ? order.shippingFee : new Prisma.Decimal(0);
      const newFee = new Prisma.Decimal(dto.shippingFee);
      const diff = newFee.sub(previousFee);

      const linesSum = order.lines.reduce((sum, l) => {
        if (l.lineTotal != null) return sum.add(l.lineTotal);
        if (l.unitPrice != null) return sum.add(l.unitPrice.mul(l.requestedQuantity));
        return sum;
      }, new Prisma.Decimal(0));

      const newSubtotal = linesSum; // D-147: the subtotal never includes the shipping fee

      const closedInvoice = await tx.invoice.findFirst({
        where: {
          companyId: order.companyId,
          status: { in: ['unpaid', 'paid', 'open', 'overdue'] },
          OR: [
            { lines: { some: { description: { contains: order.orderNumber } } } },
            ...(order.outboundOrderId
              ? [{ lines: { some: { description: { contains: order.outboundOrderId } } } }]
              : []),
          ],
        },
        select: { id: true, invoiceNumber: true, status: true },
      });

      const updated = await tx.omsOrder.update({
        where: { id: order.id },
        data: {
          shippingFee: newFee,
          subtotal: newSubtotal,
          clientShippingRateAppliedAt: order.clientShippingRateAppliedAt ?? new Date(),
          clientShippingRateBreakdown: {
            ...(typeof order.clientShippingRateBreakdown === 'object' &&
            order.clientShippingRateBreakdown !== null
              ? (order.clientShippingRateBreakdown as object)
              : {}),
            manualOverride: true,
            adjustedAt: new Date().toISOString(),
            adjustedByUserId: user.id,
            adjustmentReason: dto.reason?.trim() || null,
            previousFee: previousFee.toString(),
            newFee: newFee.toString(),
            difference: diff.toString(),
          },
        },
      });

      if (order.outboundOrderId) {
        await tx.outboundOrder.update({
          where: { id: order.outboundOrderId },
          data: { shippingFee: newFee },
        });
      }

      await recordFinanceAudit(tx, user, {
        action: FINANCE_AUDIT_ACTIONS.SHIPPING_FEE_ADJUSTED,
        resourceType: 'oms_order',
        resourceId: order.id,
        companyId: order.companyId,
        reason,
        before: { shippingFee: previousFee.toFixed(2), fixedAt: order.clientShippingRateAppliedAt?.toISOString() ?? null },
        after: { shippingFee: newFee.toFixed(2), mode: context?.mode ?? 'single' },
      });
      // D-151: the settlement the order is on follows; after payment the difference goes to the next one.
      const editMoney = diff.isZero()
        ? null
        : await applyOrderEditMoney(tx, user, {
            sourceType: 'oms_order',
            sourceId: order.id,
            companyId: order.companyId,
            orderNumber: order.orderNumber,
            shippingFee: { before: previousFee, after: newFee },
            reason,
          });
      await resolveOpenMissingValue(tx, {
        entityType: 'oms_order',
        entityId: order.id,
        field: SHIPPING_FEE_FIELD,
        value: newFee.toFixed(2),
        userId: user.id,
      });

      const mode = context?.mode ?? 'single';
      await this.events.record(tx, {
        omsOrderId: order.id,
        outboundOrderId: order.outboundOrderId ?? undefined,
        companyId: order.companyId,
        eventType: 'shipping_fee.adjusted',
        createdBy: user.id,
        payload: {
          orderId: order.id,
          orderNumber: order.orderNumber,
          previousShippingFee: previousFee.toString(),
          newShippingFee: newFee.toString(),
          difference: diff.toString(),
          reason: dto.reason?.trim() || null,
          mode,
          bulkBatchId: context?.bulkBatchId ?? null,
          invoiceNumber: closedInvoice?.invoiceNumber ?? null,
          invoiceStatus: closedInvoice?.status ?? null,
          isInvoiceClosed: Boolean(closedInvoice),
          timestamp: new Date().toISOString(),
        },
      });

      return {
        id: updated.id,
        orderNumber: updated.orderNumber,
        companyId: updated.companyId,
        shippingFee: newFee.toString(),
        newShippingFee: newFee.toString(),
        previousShippingFee: previousFee.toString(),
        difference: diff.toString(),
        subtotal: newSubtotal.toString(),
        status: updated.status,
        invoiceNumber: closedInvoice?.invoiceNumber ?? null,
        isInvoiceClosed: Boolean(closedInvoice),
        ...(editMoney ? { editMoney } : {}),
      };
    });

    this.emitOms('order.updated', result.companyId, result.id, result.status);
    return result;
  }

  /**
   * Manual change of the INTERNAL carrier cost (what EMDAD pays). Admin / Super Admin only; never
   * sent to the carrier. FIN-0039: reason required and audited. FIN-0213: the cost may be entered in
   * USD or SYP (with the admin's rate), or only the rate may be entered for the carrier's SYP cost.
   */
  async adjustCarrierCost(
    user: AuthPrincipal,
    id: string,
    dto: {
      carrierCostUsd?: number;
      amount?: number;
      currency?: string;
      fxRate?: number;
      fxRateDate?: string;
      reason?: string;
    },
  ) {
    if (!isInternalAdminRole(user.role)) {
      throw new ForbiddenException('Only Admin and Super Admin users can adjust carrier cost.');
    }
    const rateOnly = dto.amount == null && dto.carrierCostUsd == null;
    const amount = dto.amount ?? dto.carrierCostUsd;
    if (rateOnly) {
      if (typeof dto.fxRate !== 'number') {
        throw new BadRequestException('Enter a carrier cost, or the exchange rate for the carrier SYP cost.');
      }
    } else if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) {
      throw new BadRequestException('Carrier cost must be a valid non-negative number.');
    }

    const reason = typeof dto.reason === 'string' ? dto.reason.trim() : '';
    if (reason.length < 3) {
      throw new BadRequestException('A reason is required when adjusting the carrier cost.');
    }

    const updated = await withTenantRls(this.prisma, user, async (tx) => {
      const order = await tx.omsOrder.findUnique({
        where: { id },
        include: ORDER_INCLUDE,
      });

      if (!order) {
        throw new NotFoundException(`OMS order ${id} not found.`);
      }

      if (user.companyId && order.companyId !== user.companyId) {
        throw new ForbiddenException('Access to company resource denied.');
      }

      const result = rateOnly
        ? await setCarrierCostRate(tx, user, { omsOrderId: order.id, fxRate: dto.fxRate as number, fxRateDate: dto.fxRateDate, reason })
        : await setManualCarrierCost(tx, user, {
            omsOrderId: order.id,
            amount: amount as number,
            currency: dto.amount != null ? dto.currency : 'USD',
            fxRate: dto.fxRate,
            fxRateDate: dto.fxRateDate,
            reason,
          });

      // D-183: the history keeps no estimate; the amount itself is beside it.
      const usd4 = (c: { usd: string | null; estimated: boolean }) => (c.usd == null || c.estimated ? null : new Prisma.Decimal(c.usd).toFixed(4));
      await this.events.record(tx, {
        omsOrderId: order.id,
        outboundOrderId: order.outboundOrderId ?? undefined,
        companyId: order.companyId,
        eventType: 'oms.carrier_cost_adjusted',
        createdBy: user.id,
        payload: {
          orderId: order.id,
          orderNumber: order.orderNumber,
          carrierShipmentId: result.shipmentId,
          previousCarrierCostUsd: usd4(result.before),
          newCarrierCostUsd: usd4(result.after),
          originalAmount: result.after.originalAmount,
          originalCurrency: result.after.originalCurrency,
          fxRate: result.after.estimated ? null : result.after.fxRate,
          fxRateDate: result.after.fxRateDate,
          reason,
          actorUserId: user.id,
          timestamp: new Date().toISOString(),
        },
      });

      const refreshed = await tx.omsOrder.findUnique({
        where: { id: order.id },
        include: ORDER_INCLUDE,
      });
      if (!refreshed) throw new NotFoundException(`OMS order ${id} not found.`);
      return serializeOmsOrder(refreshed as any);
    });

    this.emitOms('order.updated', updated.companyId, updated.id, String(updated.status));
    return updated;
  }

  private emitOms(
    event: string,
    companyId: string,
    orderId: string,
    status: string,
  ): void {
    this.realtime.emitOmsOrderEvent(companyId, { orderId, status, event });
  }
}

/**
 * Owner 2026-12-07: export rows sorted by the group-by levels, each with its group labels (the file
 * shows one column per level first). No levels: the usual order and no labels.
 */
function withGroupLabels<T extends Parameters<typeof serializeOmsOrderListItem>[0]>(rows: T[], keys: OmsGroupKey[]) {
  return sortByOmsGroups(rows, keys, (o) => serializeOmsOrderListItem(o)).map((o) => {
    const item = serializeOmsOrderListItem(o);
    return { ...serializeOmsOrder(o), groupLabels: keys.map((k) => omsGroupLabel(item, k)) };
  });
}
