import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { clientAuthPrincipal } from '../../../common/auth/client-auth-principal';
import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { withTenantRls } from '../../../common/prisma/tenant-rls';
import { ListOmsOrdersQueryDto } from '../../oms/dto/list-oms-orders-query.dto';
import { CreateOmsOrderDto } from '../../oms/dto/oms-order.dto';
import { serializeOmsOrder } from '../../oms/oms-order.mapper';
import { OmsOrdersService } from '../../oms/oms-orders.service';
import { buildOmsOrderStatusDateFilter } from '../../oms/oms-order-status-filter.util';
import { ExcelExportColumn } from '../../../common/utils/excel-export.util';
import {
  buildTabularExport,
  type TabularExportFormat,
} from '../../../common/utils/tabular-export.util';
import { CreateClientOmsOrderDto } from './dto/create-client-oms-order.dto';
import { UpdateClientOmsOrderDto } from './dto/update-client-oms-order.dto';
import {
  CLIENT_DELETABLE_OMS_STATUSES,
  CLIENT_EDITABLE_OMS_STATUSES,
  clientLockMessage,
} from './client-oms-order-lock';
import { ClientCodReportQueryDto } from './dto/client-cod-report-query.dto';
import { ClientOmsStatusSummaryQueryDto } from './dto/client-oms-status-summary-query.dto';
import { ListClientOmsOrdersQueryDto } from './dto/list-client-oms-orders-query.dto';
import { scrubInternalKeys } from '../shared/client-payload-scrub';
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
  const raw = (next as { outboundOrder?: Record<string, unknown> | null }).outboundOrder;
  if (raw && typeof raw === 'object') {
    // Raw outbound relation (carrier + shipments) is internal; the client only gets `linkedOutboundOrder`.
    const { id, orderNumber, status } = raw as { id?: unknown; orderNumber?: unknown; status?: unknown };
    (next as { outboundOrder?: unknown }).outboundOrder = { id, orderNumber, status };
  }
  return scrubInternalKeys(next);
}

/**
 * M2-02a: one row of the client Orders table. Adds the cleaned latest movement (computed before
 * the carrier event is stripped) and hides tracking numbers, as the client detail page does.
 */
function clientListItem(item: Record<string, unknown>): Record<string, unknown> {
  const latestMovement = clientLatestMovement(item as Parameters<typeof clientLatestMovement>[0]);
  const next = stripClientCarrierCosts(item) as Record<string, unknown>;
  next.latestMovement = latestMovement;
  next.trackingNumber = null;
  const linked = next.linkedOutboundOrder;
  if (linked && typeof linked === 'object') {
    next.linkedOutboundOrder = { ...(linked as Record<string, unknown>), trackingNumber: null };
  }
  return next;
}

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
    return {
      ...result,
      items: result.items.map((item) => clientListItem(item as Record<string, unknown>)),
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
    return this.omsOrders.listForExport(
      user,
      { ...query, companyId: client.companyId, limit: opts.maxRows, offset: 0 },
      { maxRows: opts.maxRows },
    );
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

    const fromDate = fromStr ? new Date(`${fromStr}T00:00:00.000Z`) : undefined;
    const toDate = toStr ? new Date(`${toStr}T23:59:59.999Z`) : undefined;

    const statusDateConditions = buildOmsOrderStatusDateFilter(fromDate, toDate);

    const where: Prisma.OmsOrderWhereInput = {
      companyId: client.companyId,
      ...(statusDateConditions.length > 0 ? { OR: statusDateConditions } : {}),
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
            ...(statusDateConditions.length > 0 ? { OR: statusDateConditions } : {}),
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
      currency: dto.currency ?? 'USD',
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
      currency: dto.currency ?? 'USD',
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
    const result = await this.omsOrders.update(id, user, dto);
    this.sheets.syncCompanyOrders(client.companyId);
    return stripClientCarrierCosts(result as Record<string, unknown>) as unknown as typeof result;
  }

  async removeUnconfirmed(client: ClientPrincipal, id: string) {
    const user = clientAuthPrincipal(client);
    const existing = await this.omsOrders.findById(id, user);
    if (!CLIENT_DELETABLE_OMS_STATUSES.has(String(existing.status))) {
      throw new ForbiddenException(
        'Only orders that are not confirmed yet can be deleted. Use Cancel for a confirmed order.',
      );
    }
    return this.omsOrders.delete(id, user);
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
   * Cancel many OMS orders (client). Only `waiting_for_confirmation` is allowed
   * for bulk cancel; other statuses are reported as failures.
   */
  async cancelBulk(client: ClientPrincipal, ids: string[]) {
    const uniqueIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)));
    const cancelled: Array<{ id: string; orderNumber: string }> = [];
    const failed: Array<{ id: string; orderNumber: string | null; error: string }> = [];

    for (const id of uniqueIds) {
      try {
        const existing = await this.findOne(client, id);
        if (existing.status !== 'waiting_for_confirmation') {
          failed.push({
            id,
            orderNumber: existing.orderNumber ?? null,
            error: 'Only orders waiting for confirmation can be cancelled in bulk.',
          });
          continue;
        }
        const order = await this.cancel(client, id);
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

  async cancel(client: ClientPrincipal, id: string) {
    const user = clientAuthPrincipal(client);
    const res = await this.omsOrders.cancel(id, user);
    return stripClientCarrierCosts(res as Record<string, unknown>) as unknown as typeof res;
  }

  async revertCancel(client: ClientPrincipal, id: string) {
    const user = clientAuthPrincipal(client);
    const res = await this.omsOrders.revertCancel(id, user);
    return stripClientCarrierCosts(res as Record<string, unknown>) as unknown as typeof res;
  }

  async findOne(client: ClientPrincipal, id: string) {
    const user = clientAuthPrincipal(client);
    const order = await this.omsOrders.findById(id, user);
    return stripClientCarrierCosts({
      ...order,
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
   * Full carrier shipment movement history for the client portal.
   * Omits provider/company display name by design.
   */
  async getShippingMovement(client: ClientPrincipal, id: string) {
    const user = clientAuthPrincipal(client);
    const result = await this.omsOrders.getShippingMovement(id, user);
    const { providerName: _providerName, providerCode: _providerCode, ...rest } = result as {
      providerName?: string | null;
      providerCode?: string | null;
      awb?: string | null;
      isDelivered?: boolean;
      statusLabel?: string;
      statusColor?: string;
      events?: Array<{ title?: string; notes?: string | null; [key: string]: unknown }>;
      message?: string;
      error?: string;
    };

    // Strip known carrier brand strings from client-visible titles/notes.
    const brandPattern =
      /\b(sila(?:-sy)?(?:\.com)?|babel(?:\s*express)?|sena(?:\s*express)?|سينا|masarat|مسارات|بابيل|بابل|صلة|ترابط|logestechs|deliveroo(?:\s*joud)?|ديليفرو)\b/gi;
    const scrub = (value: unknown): string | null | undefined => {
      if (typeof value !== 'string') return value as null | undefined;
      const cleaned = value.replace(brandPattern, '').replace(/\s{2,}/g, ' ').trim();
      return cleaned || value;
    };

    const events = Array.isArray(rest.events)
      ? rest.events.map((event) => ({
          ...event,
          title: scrub(event.title) ?? event.title,
          notes: scrub(event.notes) ?? event.notes,
        }))
      : rest.events;

    return {
      ...rest,
      events,
      statusLabel: scrub(rest.statusLabel) ?? rest.statusLabel,
      awb: null,
      providerName: null,
      providerCode: null,
    };
  }

  /** Imdad shipping-fee changes on the client's own order: old, new, when and why (not who). */
  async shippingFeeHistory(client: ClientPrincipal, id: string) {
    const order = await this.prisma.omsOrder.findFirst({ where: { id, companyId: client.companyId }, select: { id: true } });
    if (!order) throw new NotFoundException('Order not found.');
    const rows = await this.prisma.omsOrderShippingFeeChange.findMany({
      where: { omsOrderId: id, companyId: client.companyId },
      orderBy: { createdAt: 'asc' },
      select: { previousAmount: true, newAmount: true, reason: true, createdAt: true },
    });
    return rows.map((r) => ({
      from: r.previousAmount?.toFixed(2) ?? null,
      to: r.newAmount.toFixed(2),
      reason: r.reason,
      at: r.createdAt,
    }));
  }

  async timeline(client: ClientPrincipal, id: string) {
    const user = clientAuthPrincipal(client);
    return scrubInternalKeys(await this.omsOrders.timeline(id, user));
  }

  /**
   * Client COD report: prefer CodRecord (current amount + adjustments),
   * fall back to OMS order COD fields for legacy rows without a CodRecord.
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
      const [codRecords, legacyOrders] = await Promise.all([
        tx.codRecord.findMany({
          where: {
            companyId: client.companyId,
            ...(createdAt
              ? {
                  omsOrder: {
                    paymentMethod: 'COD',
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
        tx.omsOrder.findMany({
          where: {
            companyId: client.companyId,
            paymentMethod: 'COD',
            codRecord: null,
            ...(createdAt ? { createdAt } : {}),
            ...(query.storeChannel?.trim()
              ? {
                  storeChannel: {
                    contains: query.storeChannel.trim(),
                    mode: 'insensitive',
                  },
                }
              : {}),
          },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            orderNumber: true,
            status: true,
            recipientName: true,
            codAmount: true,
            codStatus: true,
            codCollectedAt: true,
            codRemittedAt: true,
            currency: true,
            createdAt: true,
            deliveredAt: true,
          },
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
          currency: rec.currency ?? rec.omsOrder.currency,
          createdAt: rec.omsOrder.createdAt,
          deliveredAt: rec.omsOrder.deliveredAt,
          codRecordId: rec.id,
        });
      }

      for (const order of legacyOrders) {
        rows.push({
          id: order.id,
          orderNumber: order.orderNumber,
          status: order.status,
          recipientName: order.recipientName,
          codAmount: order.codAmount?.toString() ?? null,
          codStatus: order.codStatus,
          codCollectedAt: order.codCollectedAt,
          codRemittedAt: order.codRemittedAt,
          currency: order.currency,
          createdAt: order.createdAt,
          deliveredAt: order.deliveredAt,
        });
      }

      const filtered = rows.filter((r) =>
        matchesPortalCodFilter(r.codStatus, query.codStatus),
      );
      filtered.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

      const total = filtered.length;
      const page = filtered.slice(query.offset, query.offset + query.limit);
      const totalCodAmount = filtered.reduce((sum, r) => {
        const n = Number(r.codAmount);
        return sum + (Number.isFinite(n) ? n : 0);
      }, 0);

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
          totalCodAmount: String(totalCodAmount),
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
