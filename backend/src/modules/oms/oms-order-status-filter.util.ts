import { OmsOrderStatus, Prisma } from '@prisma/client';

/** Date filter modes supported on OMS Dashboard and OMS Orders list (M1-08); `shipped` is P-005 (D-157). */
export const OMS_ORDER_DATE_MODES = ['created', 'closed', 'shipped'] as const;
export type OmsOrderDateMode = (typeof OMS_ORDER_DATE_MODES)[number];

/** Terminal/closed OMS statuses that have a single final closing date. */
export const OMS_CLOSED_ORDER_STATUSES: OmsOrderStatus[] = [
  OmsOrderStatus.delivered,
  OmsOrderStatus.completed,
  OmsOrderStatus.returned,
  OmsOrderStatus.cancelled,
  OmsOrderStatus.rejected,
];

function makeDateRangeFilter(fromDate?: Date, toDate?: Date): Prisma.DateTimeFilter | null {
  if (!fromDate && !toDate) return null;
  const dateFilter: Prisma.DateTimeFilter = {};
  if (fromDate) dateFilter.gte = fromDate;
  if (toDate) dateFilter.lte = toDate;
  return dateFilter;
}

/**
 * Single source of truth for OMS order date filtering (M1-08).
 *
 * - `created`: filters strictly by `createdAt`. Every order has one creation date.
 * - `shipped`: the day the order went out (`outForDeliveryAt`, the export's "تاريخ الشحن"), whatever its status is
 *   now. Never the planned `requiredShipDate`.
 * - `closed`: filters strictly to terminal orders (`delivered`/`completed`, `returned`,
 *   `cancelled`, `rejected`) using ONLY each order's own final-status closing timestamp:
 *     * delivered / completed -> deliveredAt (fallback updatedAt only if deliveredAt is null)
 *     * returned              -> returnedAt  (fallback updatedAt only if returnedAt is null)
 *     * cancelled             -> cancelledAt (fallback rejectedAt, then updatedAt if both null)
 *     * rejected              -> rejectedAt  (fallback updatedAt only if rejectedAt is null)
 *
 * Because each order has one current status and one closing timestamp for that status,
 * an order can never be counted twice across statuses or across disjoint date ranges
 * (even when legacy/carrier-reverted rows carry both deliveredAt and returnedAt).
 */
export function buildOmsOrderDateWhere(
  mode: OmsOrderDateMode = 'created',
  fromDate?: Date,
  toDate?: Date,
): Prisma.OmsOrderWhereInput | null {
  const dateFilter = makeDateRangeFilter(fromDate, toDate);

  if (mode === 'created') {
    if (!dateFilter) return null;
    return { createdAt: dateFilter };
  }

  if (mode === 'shipped') {
    return { outForDeliveryAt: dateFilter ?? { not: null } };
  }

  // `closed` mode without date bounds still restricts to terminal/closed orders.
  if (!dateFilter) {
    return { status: { in: OMS_CLOSED_ORDER_STATUSES } };
  }

  return {
    OR: [
      {
        status: { in: [OmsOrderStatus.delivered, OmsOrderStatus.completed] },
        OR: [
          { deliveredAt: dateFilter },
          { deliveredAt: null, updatedAt: dateFilter },
        ],
      },
      {
        status: OmsOrderStatus.returned,
        OR: [
          { returnedAt: dateFilter },
          { returnedAt: null, updatedAt: dateFilter },
        ],
      },
      {
        status: OmsOrderStatus.cancelled,
        OR: [
          { cancelledAt: dateFilter },
          { cancelledAt: null, rejectedAt: dateFilter },
          { cancelledAt: null, rejectedAt: null, updatedAt: dateFilter },
        ],
      },
      {
        status: OmsOrderStatus.rejected,
        OR: [
          { rejectedAt: dateFilter },
          { rejectedAt: null, updatedAt: dateFilter },
        ],
      },
    ],
  };
}

/**
 * Legacy helper retained for backwards compatibility — builds OR conditions matching
 * orders by their current-status transition timestamp (now also includes return_pending_receipt).
 */
export function buildOmsOrderStatusDateFilter(
  fromDate?: Date,
  toDate?: Date,
): Prisma.OmsOrderWhereInput[] {
  const dateFilter = makeDateRangeFilter(fromDate, toDate);
  if (!dateFilter) {
    return [];
  }

  return [
    {
      status: { in: [OmsOrderStatus.delivered, OmsOrderStatus.completed] },
      OR: [
        { deliveredAt: dateFilter },
        { deliveredAt: null, updatedAt: dateFilter },
      ],
    },
    {
      // M1-01 (D-127): legacy shipped / failed_delivery rows count as Out for delivery.
      status: {
        in: [
          OmsOrderStatus.out_for_delivery,
          OmsOrderStatus.shipped,
          OmsOrderStatus.failed_delivery,
        ],
      },
      OR: [
        { outForDeliveryAt: dateFilter },
        { outForDeliveryAt: null, updatedAt: dateFilter },
      ],
    },
    {
      status: OmsOrderStatus.returned,
      OR: [
        { returnedAt: dateFilter },
        { returnedAt: null, updatedAt: dateFilter },
      ],
    },
    {
      status: OmsOrderStatus.return_pending_receipt,
      updatedAt: dateFilter,
    },
    {
      status: OmsOrderStatus.cancelled,
      OR: [
        { cancelledAt: dateFilter },
        { cancelledAt: null, rejectedAt: dateFilter },
        { cancelledAt: null, rejectedAt: null, updatedAt: dateFilter },
      ],
    },
    {
      status: OmsOrderStatus.rejected,
      OR: [
        { rejectedAt: dateFilter },
        { rejectedAt: null, updatedAt: dateFilter },
      ],
    },
    {
      status: {
        in: [
          OmsOrderStatus.waiting_for_confirmation,
          OmsOrderStatus.pending_approval,
        ],
      },
      OR: [
        { submittedAt: dateFilter },
        { submittedAt: null, createdAt: dateFilter },
      ],
    },
    {
      status: OmsOrderStatus.confirmed_waiting_for_admin_approval,
      OR: [
        { confirmedAt: dateFilter },
        { confirmedAt: null, submittedAt: dateFilter },
        { confirmedAt: null, submittedAt: null, createdAt: dateFilter },
      ],
    },
    {
      status: OmsOrderStatus.draft,
      createdAt: dateFilter,
    },
    {
      status: OmsOrderStatus.allocated,
      OR: [
        { allocatedAt: dateFilter },
        { allocatedAt: null, approvedAt: dateFilter },
        { allocatedAt: null, approvedAt: null, updatedAt: dateFilter },
      ],
    },
    {
      status: {
        in: [
          OmsOrderStatus.pending,
          OmsOrderStatus.approved,
          OmsOrderStatus.confirmed,
          OmsOrderStatus.processing,
          OmsOrderStatus.picking,
          OmsOrderStatus.packing,
          OmsOrderStatus.ready_to_ship,
        ],
      },
      OR: [
        { approvedAt: dateFilter },
        { approvedAt: null, confirmedAt: dateFilter },
        { approvedAt: null, confirmedAt: null, allocatedAt: dateFilter },
        {
          approvedAt: null,
          confirmedAt: null,
          allocatedAt: null,
          updatedAt: dateFilter,
        },
      ],
    },
  ];
}
