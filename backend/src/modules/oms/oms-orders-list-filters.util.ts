import { splitOrderSearchTerms } from './oms-search-terms.util';
import { Prisma } from '@prisma/client';

import type { ListOmsOrdersQueryDto } from './dto/list-oms-orders-query.dto';
import { buildCarrierFilterPrismaCondition } from '../shipping/shipping-carrier-filter';
import { buildOmsOrderNumberRangePrismaCondition } from './oms-order-number-range.util';

const FULL_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type OmsTotalOperator = 'eq' | 'gt' | 'gte' | 'lt' | 'lte';

/** Parse a finite non-negative money amount from query text. */
export function parseOmsTotalFilterValue(raw: string | undefined): Prisma.Decimal | null {
  if (raw == null) return null;
  const t = raw.trim();
  if (!t) return null;
  if (!/^\d+(\.\d{1,4})?$/.test(t)) return null;
  try {
    const d = new Prisma.Decimal(t);
    if (!d.isFinite() || d.isNegative()) return null;
    return d;
  } catch {
    return null;
  }
}

/**
 * Append field-specific OMS list filters (AND semantics).
 * Shared by list + CSV export via buildListWhere.
 */
export function appendOmsOrderFieldFilters(
  query: Pick<
    ListOmsOrdersQueryDto,
    | 'orderSearch'
    | 'orderId'
    | 'customer'
    | 'phone'
    | 'city'
    | 'carrier'
    | 'shippingPayer'
    | 'startOrderNo'
    | 'endOrderNo'
    | 'totalOp'
    | 'totalValue'
  >,
  where: Prisma.OmsOrderWhereInput,
  andParts: Prisma.OmsOrderWhereInput[],
  /** A client never learns of the carrier, so it cannot find an order by the carrier's name or number. */
  opts: { hideCarrier?: boolean } = {},
): void {
  const byCarrierNumber = (t: string): Prisma.OmsOrderWhereInput[] =>
    opts.hideCarrier
      ? []
      : [
          { trackingNumber: { contains: t, mode: 'insensitive' } },
          {
            outboundOrder: {
              carrierShipments: {
                some: {
                  OR: [
                    { externalAwb: { contains: t, mode: 'insensitive' } },
                    { trackingNumber: { contains: t, mode: 'insensitive' } },
                  ],
                },
              },
            },
          },
        ];
  const rangeCondition = buildOmsOrderNumberRangePrismaCondition(
    query.startOrderNo,
    query.endOrderNo,
  );
  if (rangeCondition) {
    andParts.push(rangeCondition);
  }

  const searchTerms = splitOrderSearchTerms(query.orderSearch);
  if (searchTerms.length > 0) {
    const termMatches: Prisma.OmsOrderWhereInput[] = [];
    for (const t of searchTerms) {
      const orParts: Prisma.OmsOrderWhereInput[] = [
        { orderNumber: { contains: t, mode: 'insensitive' } },
        { recipientName: { contains: t, mode: 'insensitive' } },
        { recipientPhone: { contains: t, mode: 'insensitive' } },
        ...(opts.hideCarrier ? [] : [{ carrier: { contains: t, mode: 'insensitive' as const } }]),
        { externalReference: { contains: t, mode: 'insensitive' } },
        { clientReference: { contains: t, mode: 'insensitive' } },
        ...byCarrierNumber(t),
      ];
      if (FULL_UUID.test(t)) orParts.push({ id: t });
      termMatches.push(...orParts);
    }
    andParts.push({ OR: termMatches });
  }

  if (query.orderId?.trim()) {
    const t = query.orderId.trim();
    const orParts: Prisma.OmsOrderWhereInput[] = [
      { orderNumber: { contains: t, mode: 'insensitive' } },
      { externalReference: { contains: t, mode: 'insensitive' } },
      { clientReference: { contains: t, mode: 'insensitive' } },
      ...byCarrierNumber(t),
    ];
    if (FULL_UUID.test(t)) orParts.push({ id: t });
    andParts.push({ OR: orParts });
  }

  if (query.customer?.trim()) {
    andParts.push({
      recipientName: { contains: query.customer.trim(), mode: 'insensitive' },
    });
  }

  if (query.phone?.trim()) {
    andParts.push({
      recipientPhone: { contains: query.phone.trim(), mode: 'insensitive' },
    });
  }

  if (query.city?.trim()) {
    andParts.push({
      city: { contains: query.city.trim(), mode: 'insensitive' },
    });
  }

  if (query.carrier?.trim() && !opts.hideCarrier) {
    const carrierCondition = buildCarrierFilterPrismaCondition(query.carrier.trim());
    if (carrierCondition) andParts.push(carrierCondition);
  }

  if (
    query.shippingPayer === 'sender' ||
    query.shippingPayer === 'receiver' ||
    query.shippingPayer === 'reseller'
  ) {
    const matchPayers =
      query.shippingPayer === 'receiver'
        ? (['receiver'] as const)
        : (['sender', 'reseller'] as const);
    andParts.push({
      OR: [
        { shippingPayer: { in: matchPayers as any } },
        { outboundOrder: { shippingPayer: { in: matchPayers as any } } },
      ],
    });
  }

  const totalValue = parseOmsTotalFilterValue(query.totalValue);
  const op = query.totalOp;
  if (totalValue != null && op) {
    const filter: Prisma.DecimalNullableFilter =
      op === 'eq'
        ? { equals: totalValue }
        : op === 'gt'
          ? { gt: totalValue }
          : op === 'gte'
            ? { gte: totalValue }
            : op === 'lt'
              ? { lt: totalValue }
              : { lte: totalValue };
    // Displayed list total is maintained on write as `subtotal` (products only, D-147).
    where.subtotal = filter;
  }
}
