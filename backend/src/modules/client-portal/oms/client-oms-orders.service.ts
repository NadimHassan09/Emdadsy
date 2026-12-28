import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { CLIENT_CANCELLABLE } from '../../oms/oms-cancellation.rules';
import { CodRecordStatus, Prisma } from '@prisma/client';

import { clientAuthPrincipal } from '../../../common/auth/client-auth-principal';
import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { withTenantRls } from '../../../common/prisma/tenant-rls';
import { ListOmsOrdersQueryDto } from '../../oms/dto/list-oms-orders-query.dto';
import { CreateOmsOrderDto } from '../../oms/dto/oms-order.dto';
import { serializeOmsOrder } from '../../oms/oms-order.mapper';
import { OmsOrdersService } from '../../oms/oms-orders.service';
import { buildOmsOrderDateWhere } from '../../oms/oms-order-status-filter.util';
import { ExcelExportColumn } from '../../../common/utils/excel-export.util';
import {
  buildTabularExport,
  type TabularExportFormat,
} from '../../../common/utils/tabular-export.util';
import { CreateClientOmsOrderDto } from './dto/create-client-oms-order.dto';
import { UpdateClientOmsOrderDto } from './dto/update-client-oms-order.dto';
import {
  CLIENT_EDITABLE_OMS_STATUSES,
  clientLockMessage,
} from './client-oms-order-lock';
import { shownCode, totalsByCurrency } from '../../../common/money/currency-totals';
import { ClientCodReportQueryDto } from './dto/client-cod-report-query.dto';
import { ClientOmsStatusSummaryQueryDto } from './dto/client-oms-status-summary-query.dto';
import { ListClientOmsOrdersQueryDto } from './dto/list-client-oms-orders-query.dto';
import { clientSafeText, clientTimelineEvents, scrubInternalKeys } from '../shared/client-payload-scrub';
import { clientReturnView } from '../shared/client-return-view';
import { scrubCarrierNames } from './client-carrier-scrub';
import { toClientMovementEvent } from '../../shipping/movement-events';
import { stripPersonalData } from '../../ai-assistant/assistant-text-safety';
import { clientLatestMovement } from './client-latest-movement';
import { portalCodStatusFromRecord } from './portal-cod-status.util';
import { ClientSheetsGoogleService } from '../sheets/client-sheets-google.service';

/** Clients see the configured shipping fee. Carrier quotes, actual costs, and cost history stay internal. */
function stripClientCarrierCosts<T extends Record<string, unknown>>(order: T): T {
  const linked = order.linkedOutboundOrder;
  const next = { ...order } as T & {
    clientShippingRateBreakdown?: unknown;
    clientShippingRateGroupId?: unknown;
    carrier?: unknown;
    shippingCarrierName?: unknown;
    shippingProviderCode?: unknown;
    shippingServiceId?: unknown;
    shippingHubId?: unknown;
    lastCarrierEvent?: unknown;
  };
  delete next.lastCarrierEvent;
  // Owner 2026-12-12: the carrier fee is internal (clients never learn an outside carrier is used).
  delete (next as Record<string, unknown>).carrierCostUsd;
  delete (next as Record<string, unknown>).carrierCostOriginal;
  delete next.clientShippingRateBreakdown;
  delete next.clientShippingRateGroupId;
  delete next.carrier;
  delete next.shippingCarrierName;
  delete next.shippingProviderCode;
  delete next.shippingServiceId;
  delete next.shippingHubId;
  if (linked && typeof linked === 'object') {
    const copy = { ...(linked as Record<string, unknown>) };
    delete copy.shippingCost;
    delete copy.shippingCostCurrency;
    delete copy.shippingQuotedPrice;
    delete copy.shippingQuotedCurrency;
    delete copy.shippingProviderCode;
    delete copy.shippingServiceId;
    delete copy.carrier;
    delete copy.shippingCarrierName;
    delete copy.shippingHubId;
    (next as { linkedOutboundOrder?: unknown }).linkedOutboundOrder = copy;
  }
  // Before the carrier fields go: they tell whose words the reason of a return is.
  for (const key of ['activeReturn', 'omsReturns', 'returns'] as const) {
    if (key in next) (next as Record<string, unknown>)[key] = clientReturnView((next as Record<string, unknown>)[key]);
  }
  for (const key of ['cancellationReason', 'rejectionReason'] as const) {
    if (key in next) (next as Record<string, unknown>)[key] = clientSafeText((next as Record<string, unknown>)[key]);
  }
  const raw = (next as { outboundOrder?: Record<string, unknown> | null }).outboundOrder;
  if (raw && typeof raw === 'object') {
    // Raw outbound relation (carrier + shipments) is internal; the client only gets `linkedOutboundOrder`.
    const { id, orderNumber, status } = raw as { id?: unknown; orderNumber?: unknown; status?: unknown };
    (next as { outboundOrder?: unknown }).outboundOrder = { id, orderNumber, status };
  }
  return scrubInternalKeys(next);
}


/** D-154: never a word about a carrier. The portal shows them in its own language (client-movement-label.ts). */
export const CLIENT_NO_MOVEMENT_TEXT = 'لا توجد بيانات لحركة الشحنة حالياً.';
export const CLIENT_MOVEMENT_ERROR_TEXT = 'تعذر جلب حركة الشحنة حالياً.';

type MovementEventInput = {
  title?: string | null;
  notes?: string | null;
  source?: 'carrier' | 'emdad';
  labelAr?: string;
  labelEn?: string;
  recordedOnly?: boolean;
  /** P-010: internal naming hint; never sent to the client. */
  cancelKeepsLabel?: boolean;
  /** D-152: internal; never sent to the client. */
  polledOnly?: boolean;
  [key: string]: unknown;
};

/** One event for a client: our label, our reason and a comment staff shared. Never the carrier's words. */
function clientMovementEvent(event: MovementEventInput): MovementEventInput {
  const out = toClientMovementEvent(event as never) as unknown as MovementEventInput;
  // D-145: a shared staff comment never carries a carrier name, a phone number or an email.
  const comment = typeof out.comment === 'string' ? scrubCarrierNames(stripPersonalData(out.comment)) : null;
  return { ...out, comment: comment?.trim() || null };
}

/**
 * M2-02a: one row of the client Orders table. Adds the latest movement (computed before
 * the carrier event is stripped) and hides tracking numbers, as the client detail page does.
 */
function clientListItem(
  item: Record<string, unknown>,
  latest: Parameters<typeof clientLatestMovement>[1],
): Record<string, unknown> {
  const latestMovement = clientLatestMovement(item as Parameters<typeof clientLatestMovement>[0], latest);
  const next = stripClientCarrierCosts(item) as Record<string, unknown>;
  next.latestMovement = latestMovement;
  next.trackingNumber = null;
  const linked = next.linkedOutboundOrder;
  if (linked && typeof linked === 'object') {
    next.linkedOutboundOrder = { ...(linked as Record<string, unknown>), trackingNumber: null };
  }
  return next;
}

/**
 * FIN-0052 / R-010: the client sees COD only for orders that were delivered. COD records made by the
 * old system before delivery (D-124: old data is converted later, never deleted, D-002) are not shown
 * or counted. Delivered = a delivery time is recorded, or the order is Delivered now.
 */
export const DELIVERED_ORDER_WHERE: Prisma.OmsOrderWhereInput = {
  OR: [{ deliveredAt: { not: null } }, { status: 'delivered' }],
};

function matchesPortalCodFilter(
  portalStatus: string | null | undefined,
  filter?: string,
): boolean {
  if (!filter?.trim()) return true;
  const f = filter.trim();
  if (f === 'settled') return portalStatus === 'remitted' || portalStatus === 'settled';
  if (f === 'available') return portalStatus === 'collected';
  if (f === 'paid_out') return portalStatus === 'remitted';
  if (f === 'returned') return portalStatus === 'returned';
  return portalStatus === f;
}

@Injectable()
export class ClientOmsOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly omsOrders: OmsOrdersService,
    private readonly sheets: ClientSheetsGoogleService,
  ) {}

  async list(client: ClientPrincipal, query: ListClientOmsOrdersQueryDto) {
    const user = clientAuthPrincipal(client);
    const scoped: ListOmsOrdersQueryDto = {
      ...query,
      companyId: client.companyId,
    };
    const result = await this.omsOrders.list(user, scoped);
    // P-012: why an order is under "With a failed attempt". Yes / no only: never the count, the time or who.
    const [flags, latest] = await Promise.all([
      this.omsOrders.followUpFlagsFor(result.items.map((o) => o.id)),
      // D-154: the newest card of each order page, never the carrier's own text.
      this.omsOrders.latestStoredMovementFor(result.items),
    ]);
    return {
      ...result,
      items: result.items.map((item) => ({
        ...clientListItem(item as Record<string, unknown>, latest.get(item.id)),
        needsFollowUp: flags.has(item.id),
      })),
    };
  }

  /**
   * Status-card counts for the Online orders list.
   * Same filters as the list except status, so cards stay stable while switching status.
   */
  async statusNavCounts(client: ClientPrincipal, query: ListClientOmsOrdersQueryDto) {
    const user = clientAuthPrincipal(client);
    return this.omsOrders.statusNavCounts(user, {
      ...query,
      companyId: client.companyId,
      status: undefined,
      operationalStage: undefined,
    });
  }

  async listForExport(
    client: ClientPrincipal,
    query: Omit<ListOmsOrdersQueryDto, 'companyId' | 'limit' | 'offset'>,
    opts: { maxRows: number; ids?: string[] },
  ) {
    const user = clientAuthPrincipal(client);
    if (opts.ids?.length) {
      const unique = Array.from(new Set(opts.ids.map((id) => id.trim()).filter(Boolean)));
      return withTenantRls(this.prisma, user, async (tx) => {
        const rows = await tx.omsOrder.findMany({
          where: {
            companyId: client.companyId,
            id: { in: unique.slice(0, opts.maxRows) },
          },
          orderBy: { createdAt: 'desc' },
          include: {
            company: { select: { id: true, name: true } },
            outboundOrder: { select: { id: true, orderNumber: true, status: true } },
            lines: {
              orderBy: { lineNumber: 'asc' },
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
                  },
                },
              },
            },
          },
        });
        return {
          items: rows.map((row) => stripClientCarrierCosts(serializeOmsOrder(row))),
          total: rows.length,
          truncated: unique.length > rows.length,
        };
      });
    }
    const result = await this.omsOrders.listForExport(
      user,
      { ...query, companyId: client.companyId, limit: opts.maxRows, offset: 0 },
      { maxRows: opts.maxRows },
    );
    return { ...result, items: result.items.map((row) => stripClientCarrierCosts(row)) };
  }

  /**
   * Full-set status counts for dashboard Order summary / pie charts.
   * Avoids the client-side limit:500 truncation bug.
   */
  async statusSummary(
    client: ClientPrincipal,
    query: ClientOmsStatusSummaryQueryDto,
  ) {
    const user = clientAuthPrincipal(client);

    const fromStr = query.dateFrom ?? query.createdFrom;
    const toStr = query.dateTo ?? query.createdTo;

    const dateMode = query.dateMode ?? 'created';
    const fromDate = fromStr ? new Date(`${fromStr}T00:00:00.000Z`) : undefined;
    const toDate = toStr ? new Date(`${toStr}T23:59:59.999Z`) : undefined;

    const dateWhere = buildOmsOrderDateWhere(dateMode, fromDate, toDate);

    const where: Prisma.OmsOrderWhereInput = {
      companyId: client.companyId,
      ...(dateWhere ?? {}),
    };

    if (query.storeChannel?.trim()) {
      where.storeChannel = {
        contains: query.storeChannel.trim(),
        mode: 'insensitive',
      };
    }

    return withTenantRls(this.prisma, user, async (tx) => {
      const [grouped, channelRows] = await Promise.all([
        tx.omsOrder.groupBy({
          by: ['status'],
          where,
          _count: { _all: true },
        }),
        tx.omsOrder.findMany({
          where: {
            companyId: client.companyId,
            ...(dateWhere ?? {}),
            storeChannel: { not: null },
          },
          select: { storeChannel: true },
          distinct: ['storeChannel'],
          take: 200,
        }),
      ]);

      const byStatus: Record<string, number> = {};
      let total = 0;
      for (const row of grouped) {
        const n = row._count._all;
        byStatus[row.status] = n;
        total += n;
      }

      const storeChannels = channelRows
        .map((r) => r.storeChannel?.trim())
        .filter((c): c is string => !!c)
        .sort((a, b) => a.localeCompare(b));

      // `counts` mirrors `byStatus` (contract alias used by API consumers/QA; sum(counts) === total).
      return { total, byStatus, counts: byStatus, storeChannels };
    });
  }

  async create(client: ClientPrincipal, dto: CreateClientOmsOrderDto) {
    const user = clientAuthPrincipal(client);
    const payload: CreateOmsOrderDto = {
      companyId: client.companyId,
      requiredShipDate: dto.requiredShipDate,
      recipientName: dto.recipientName,
      recipientPhone: dto.recipientPhone,
      city: dto.city,
      district: dto.district,
      addressLine1: dto.addressLine1,
      addressLine2: dto.addressLine2,
      notes: dto.notes,
      storeChannel: dto.storeChannel,
      paymentMethod: dto.paymentMethod,
      currency: dto.currency,
      shippingPhoneCountry: dto.shippingPhoneCountry,
      shippingReceiverLat: dto.shippingReceiverLat,
      shippingReceiverLng: dto.shippingReceiverLng,
      babelNeighbourhoodId: dto.babelNeighbourhoodId,
      // Clients must not set shipping fee — admin sets it before/at approval.
      lines: dto.lines.map((l) => ({
        productId: l.productId,
        requestedQuantity: l.requestedQuantity,
        unitPrice: l.unitPrice,
      })),
    };
    const result = await this.omsOrders.create(user, payload);
    this.sheets.syncCompanyOrders(client.companyId);
    return stripClientCarrierCosts(result as Record<string, unknown>) as unknown as typeof result;
  }

  /** The currency of new orders (D-167). */
  newOrderCurrency() {
    return this.omsOrders.newOrderCurrency();
  }

  async createFromApi(
    client: ClientPrincipal,
    dto: CreateClientOmsOrderDto & {
      externalReference: string;
      clientReference?: string;
      addressLine2?: string;
      shippingReceiverLat: number;
      shippingReceiverLng: number;
    },
  ) {
    const user = clientAuthPrincipal(client);
    const payload: CreateOmsOrderDto = {
      companyId: client.companyId,
      requiredShipDate: dto.requiredShipDate,
      recipientName: dto.recipientName,
      recipientPhone: dto.recipientPhone,
      city: dto.city,
      district: dto.district,
      addressLine1: dto.addressLine1,
      addressLine2: dto.addressLine2,
      notes: dto.notes,
      storeChannel: dto.storeChannel,
      paymentMethod: dto.paymentMethod,
      currency: dto.currency,
      shippingPhoneCountry: dto.shippingPhoneCountry,
      externalReference: dto.externalReference,
      clientReference: dto.clientReference,
      shippingReceiverLat: dto.shippingReceiverLat,
      shippingReceiverLng: dto.shippingReceiverLng,
      lines: dto.lines.map((l) => ({
        productId: l.productId,
        requestedQuantity: l.requestedQuantity,
        unitPrice: l.unitPrice,
      })),
    };
    return this.omsOrders.create(user, payload);
  }

  async findByExternalReference(client: ClientPrincipal, externalReference: string) {
    const user = clientAuthPrincipal(client);
    return this.omsOrders.findExistingByExternalReference(
      user,
      client.companyId,
      externalReference,
    );
  }

  async findByOrderNumber(client: ClientPrincipal, orderNumber: string) {
    const user = clientAuthPrincipal(client);
    return this.omsOrders.findExistingByOrderNumber(user, client.companyId, orderNumber);
  }

  async resolveSkus(companyId: string, skus: string[]): Promise<Map<string, string>> {
    const unique = Array.from(new Set(skus.map((s) => s.trim()).filter(Boolean)));
    const products = await this.omsOrders.findProductsBySkus(companyId, unique);
    const map = new Map<string, string>();
    for (const p of products) {
      map.set(p.sku.trim().toUpperCase(), p.id);
    }
    const missing = unique.filter((sku) => !map.has(sku.toUpperCase()));
    if (missing.length) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: `Unknown SKU(s): ${missing.join(', ')}`,
        fields: { sku: `Unknown SKU(s): ${missing.join(', ')}` },
      });
    }
    return map;
  }

  async updateEditable(client: ClientPrincipal, id: string, dto: UpdateClientOmsOrderDto) {
    const user = clientAuthPrincipal(client);
    const existing = await this.omsOrders.findById(id, user);
    if (!CLIENT_EDITABLE_OMS_STATUSES.has(String(existing.status))) {
      throw new ForbiddenException(clientLockMessage(String(existing.status)));
    }
    // M1-07 (D-131.1): an edit in `confirmed_waiting_for_admin_approval` keeps that status, is logged as
    // `order.client_edited` (field names only) and marks the order "Edited by client" for the admin.
    const result = await this.omsOrders.update(id, user, dto, { clientEdit: true });
    this.sheets.syncCompanyOrders(client.companyId);
    return stripClientCarrierCosts(result as Record<string, unknown>) as unknown as typeof result;
  }

  async confirm(client: ClientPrincipal, id: string) {
    const user = clientAuthPrincipal(client);
    const res = await this.omsOrders.confirm(id, user);
    return stripClientCarrierCosts(res as Record<string, unknown>) as unknown as typeof res;
  }

  /**
   * Confirm many OMS orders (client). Each id is confirmed independently;
   * failures do not roll back successes.
   */
  async confirmBulk(client: ClientPrincipal, ids: string[]) {
    const uniqueIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)));
    const confirmed: Array<{ id: string; orderNumber: string }> = [];
    const failed: Array<{ id: string; orderNumber: string | null; error: string }> = [];

    for (const id of uniqueIds) {
      try {
        const order = await this.confirm(client, id);
        confirmed.push({
          id: order.id,
          orderNumber: order.orderNumber,
        });
      } catch (err) {
        let orderNumber: string | null = null;
        try {
          const existing = await this.findOne(client, id);
          orderNumber = existing.orderNumber ?? null;
        } catch {
          /* ignore lookup failure */
        }
        failed.push({
          id,
          orderNumber,
          error: err instanceof Error ? err.message : 'Confirm failed.',
        });
      }
    }

    return {
      requested: uniqueIds.length,
      confirmed: confirmed.length,
      failed: failed.length,
      confirmedOrders: confirmed,
      failures: failed,
    };
  }

  /**
   * Cancel many OMS orders (client). D-015 / FIN-0187: Waiting for Confirmation and Waiting for
   * Admin Approval (legacy pending approval) may be cancelled; other statuses are reported as failures.
   */
  async cancelBulk(client: ClientPrincipal, ids: string[], reason?: string) {
    const uniqueIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)));
    const cancelled: Array<{ id: string; orderNumber: string }> = [];
    const failed: Array<{ id: string; orderNumber: string | null; error: string }> = [];

    for (const id of uniqueIds) {
      try {
        const existing = await this.findOne(client, id);
        if (!(CLIENT_CANCELLABLE as readonly string[]).includes(existing.status)) {
          failed.push({
            id,
            orderNumber: existing.orderNumber ?? null,
            error: 'Only orders waiting for confirmation or admin approval can be cancelled.',
          });
          continue;
        }
        const order = await this.cancel(client, id, reason, 'client_bulk_cancel');
        cancelled.push({
          id: order.id,
          orderNumber: order.orderNumber,
        });
      } catch (err) {
        let orderNumber: string | null = null;
        try {
          const existing = await this.findOne(client, id);
          orderNumber = existing.orderNumber ?? null;
        } catch {
          /* ignore */
        }
        failed.push({
          id,
          orderNumber,
          error: err instanceof Error ? err.message : 'Cancel failed.',
        });
      }
    }

    return {
      requested: uniqueIds.length,
      cancelled: cancelled.length,
      failed: failed.length,
      cancelledOrders: cancelled,
      failures: failed,
    };
  }

  async cancel(
    client: ClientPrincipal,
    id: string,
    reason?: string,
    source: 'client_cancel' | 'client_bulk_cancel' = 'client_cancel',
  ) {
    const user = clientAuthPrincipal(client);
    const res = await this.omsOrders.cancel(id, user, { reason, source });
    return stripClientCarrierCosts(res as Record<string, unknown>) as unknown as typeof res;
  }

  async revertCancel(client: ClientPrincipal, id: string, reason?: string) {
    const user = clientAuthPrincipal(client);
    const res = await this.omsOrders.revertCancel(id, user, { reason });
    return stripClientCarrierCosts(res as Record<string, unknown>) as unknown as typeof res;
  }

  async findOne(client: ClientPrincipal, id: string) {
    const user = clientAuthPrincipal(client);
    const order = await this.omsOrders.findById(id, user);
    const flags = await this.omsOrders.followUpFlagsFor([order.id]);
    return stripClientCarrierCosts({
      ...order,
      // P-012: yes / no only (see list()).
      needsFollowUp: flags.has(order.id),
      // M1-01b (D-127.5): the event list carries labels only (no staff comment, no carrier payload).
      timeline: clientTimelineEvents(order.timeline),
      trackingNumber: null,
      carrier: null,
      linkedOutboundOrder: order.linkedOutboundOrder
        ? {
            ...order.linkedOutboundOrder,
            trackingNumber: null,
            shippingProviderCode: null,
            shippingServiceId: null,
          }
        : order.linkedOutboundOrder,
    });
  }

  /**
   * Full shipment movement log for the client portal.
   * M1-01b (D-127): the client sees the EMDAD label only. Never the raw carrier text, a staff comment, a
   * location, a carrier name or code, a stored-only carrier entry ("Not applied"), or a staff-only field.
   * The response keeps its old shape (`events[].title` now holds the label) so the latest-movement
   * column and older clients keep working.
   */
  async getShippingMovement(client: ClientPrincipal, id: string, opts: { savedOnly?: boolean } = {}) {
    const user = clientAuthPrincipal(client);
    const result = await this.omsOrders.getShippingMovement(id, user, opts);
    const rest = result as {
      isDelivered?: boolean;
      statusColor?: string;
      events?: Array<MovementEventInput>;
      message?: string;
      error?: string;
      lookupState?: string;
      shipmentState?: string;
      cancellationUnconfirmed?: boolean;
    };

    // Only steps with an EMDAD label: a step without one holds nothing but carrier wording.
    const events = (rest.events ?? [])
      .filter((event) => event.recordedOnly !== true && Boolean(event.labelAr))
      .map((event) => clientMovementEvent(event));

    // D-154: every field is named here, so nothing the carrier answers reaches the client by default. The
    // carrier's own status text is never used, not even when there is no step to show.
    return {
      isDelivered: rest.isDelivered,
      statusColor: rest.statusColor,
      lookupState: rest.lookupState,
      shipmentState: rest.shipmentState,
      cancellationUnconfirmed: rest.cancellationUnconfirmed,
      events,
      statusLabel: events[0]?.labelAr,
      // These say "الناقل" / "provider": the client gets one neutral sentence instead.
      message: rest.message ? CLIENT_NO_MOVEMENT_TEXT : undefined,
      error: rest.error ? CLIENT_MOVEMENT_ERROR_TEXT : undefined,
      awb: null,
      providerName: null,
      providerCode: null,
    };
  }

  async timeline(client: ClientPrincipal, id: string) {
    const user = clientAuthPrincipal(client);
    return clientTimelineEvents(scrubInternalKeys(await this.omsOrders.timeline(id, user)));
  }

  /**
   * Client COD report: built only from COD records (current amount + adjustments).
   * FIN-0052: an order without a COD record (not delivered, or historical) is never shown as COD;
   * a COD record exists only once the order is delivered (R-010).
   */
  async codReport(client: ClientPrincipal, query: ClientCodReportQueryDto) {
    const user = clientAuthPrincipal(client);

    const createdAt: Prisma.DateTimeFilter | undefined =
      query.dateFrom || query.dateTo
        ? {
            ...(query.dateFrom
              ? { gte: new Date(`${query.dateFrom}T00:00:00.000Z`) }
              : {}),
            ...(query.dateTo
              ? { lte: new Date(`${query.dateTo}T23:59:59.999Z`) }
              : {}),
          }
        : undefined;

    return withTenantRls(this.prisma, user, async (tx) => {
      const [codRecords] = await Promise.all([
        tx.codRecord.findMany({
          where: {
            companyId: client.companyId,
            // FIN-0044 + D-140 (owner 2026-12-16): only COD of orders that are Delivered now. Returned,
            // cancelled or reverted orders keep their COD record in the database, but it is not shown.
            status: { notIn: [CodRecordStatus.invalidated, CodRecordStatus.returned] },
            ...(createdAt
              ? {
                  omsOrder: {
                    paymentMethod: 'COD',
                    status: 'delivered',
                    createdAt,
                    ...(query.storeChannel?.trim()
                      ? {
                          storeChannel: {
                            contains: query.storeChannel.trim(),
                            mode: 'insensitive',
                          },
                        }
                      : {}),
                  },
                }
              : {
                  omsOrder: {
                    paymentMethod: 'COD',
                    status: 'delivered',
                    ...(query.storeChannel?.trim()
                      ? {
                          storeChannel: {
                            contains: query.storeChannel.trim(),
                            mode: 'insensitive',
                          },
                        }
                      : {}),
                  },
                }),
          },
          include: {
            adjustments: { select: { amount: true } },
            omsOrder: {
              select: {
                id: true,
                orderNumber: true,
                status: true,
                recipientName: true,
                currency: true,
                createdAt: true,
                deliveredAt: true,
                storeChannel: true,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        }),
      ]);

      type Row = {
        id: string;
        orderNumber: string;
        status: string;
        recipientName: string | null;
        codAmount: string | null;
        codStatus: string | null;
        codCollectedAt: Date | null;
        codRemittedAt: Date | null;
        currency: string | null;
        createdAt: Date;
        deliveredAt: Date | null;
        codRecordId?: string;
      };

      const rows: Row[] = [];

      for (const rec of codRecords) {
        const adjSum = rec.adjustments.reduce(
          (s, a) => s.add(a.amount),
          new Prisma.Decimal(0),
        );
        const current = rec.originalAmount.add(adjSum);
        const portalStatus = portalCodStatusFromRecord(rec.status);
        rows.push({
          id: rec.omsOrder.id,
          orderNumber: rec.omsOrder.orderNumber,
          status: rec.omsOrder.status,
          recipientName: rec.omsOrder.recipientName,
          codAmount: current.toString(),
          codStatus: portalStatus,
          codCollectedAt: rec.availableAt,
          codRemittedAt: rec.paidOutAt,
          currency: shownCode(rec.currency),
          createdAt: rec.omsOrder.createdAt,
          deliveredAt: rec.omsOrder.deliveredAt,
          codRecordId: rec.id,
        });
      }


      const filtered = rows.filter((r) =>
        matchesPortalCodFilter(r.codStatus, query.codStatus),
      );
      filtered.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

      const total = filtered.length;
      const page = filtered.slice(query.offset, query.offset + query.limit);
      // FIN-0054: returned COD is listed but never counted in the total.
      // D-165: added up by the stored code, so an old row in "SYP" is never counted as new lira.
      const stored = new Map(codRecords.map((rec) => [rec.id, rec.currency]));
      const totals = totalsByCurrency(
        filtered
          .filter((r) => r.codStatus !== 'returned')
          .map((r) => ({ currency: stored.get(r.codRecordId ?? '') ?? 'USD', amount: new Prisma.Decimal(r.codAmount ?? 0) })),
      ).map((x) => ({ currency: shownCode(x.currency), amount: x.amount }));

      const statusCounts = {
        all: rows.length,
        pending: rows.filter((r) => matchesPortalCodFilter(r.codStatus, 'pending')).length,
        collected: rows.filter((r) => matchesPortalCodFilter(r.codStatus, 'collected')).length,
        remitted: rows.filter((r) => matchesPortalCodFilter(r.codStatus, 'remitted')).length,
        settled: rows.filter((r) => matchesPortalCodFilter(r.codStatus, 'settled')).length,
        returned: rows.filter((r) => matchesPortalCodFilter(r.codStatus, 'returned')).length,
      };

      return {
        items: page,
        total,
        limit: query.limit,
        offset: query.offset,
        summary: {
          orderCount: total,
          /** D-165: one total per currency. */
          totals,
          /** Dollars only, as it always was; the shop's dashboard reads it. */
          totalCodAmount: String(Number(totals.find((x) => x.currency === 'USD')?.amount ?? 0)),
          statusCounts,
        },
      };
    });
  }

  async exportCodReport(
    client: ClientPrincipal,
    query: ClientCodReportQueryDto,
    format: TabularExportFormat = 'xlsx',
  ) {
    const report = await this.codReport(client, {
      ...query,
      offset: 0,
      limit: 10_000,
    });

    const columns: ExcelExportColumn[] = [
      { header: 'Order #', key: 'orderNumber', width: 20 },
      { header: 'Recipient', key: 'recipientName', width: 25 },
      { header: 'COD Amount', key: 'codAmount', width: 16 },
      { header: 'Currency', key: 'currency', width: 12 },
      { header: 'COD Status', key: 'codStatus', width: 16 },
      { header: 'Created At', key: 'createdAt', width: 22 },
      { header: 'Delivered At', key: 'deliveredAt', width: 22 },
      { header: 'Collected At', key: 'codCollectedAt', width: 22 },
      { header: 'Remitted At', key: 'codRemittedAt', width: 22 },
    ];

    const rows = report.items.map((r) => ({
      orderNumber: r.orderNumber,
      recipientName: r.recipientName ?? '',
      codAmount: r.codAmount ?? '0',
      currency: r.currency ?? 'USD',
      codStatus: r.codStatus ?? '',
      createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : '',
      deliveredAt: r.deliveredAt ? new Date(r.deliveredAt).toISOString() : '',
      codCollectedAt: r.codCollectedAt ? new Date(r.codCollectedAt).toISOString() : '',
      codRemittedAt: r.codRemittedAt ? new Date(r.codRemittedAt).toISOString() : '',
    }));

    return buildTabularExport({
      format,
      baseName: 'cod-report',
      sheetName: 'COD Report',
      title: 'COD Report',
      columns,
      rows,
    });
  }

  /** @deprecated prefer exportCodReport(format) */
  async exportCodReportXlsx(client: ClientPrincipal, query: ClientCodReportQueryDto) {
    const result = await this.exportCodReport(client, query, 'xlsx');
    return {
      filename: result.filename,
      buffer: Buffer.isBuffer(result.body) ? result.body : Buffer.from(String(result.body)),
      rowCount: result.rowCount,
    };
  }
}
