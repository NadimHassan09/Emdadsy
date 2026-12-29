import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { readManagedUsdToSypRate, toAccountAmount } from './account-currency';

@Injectable()
export class FinancialCarrierCostsService {
  constructor(private readonly prisma: PrismaService) {}

  async listCarrierCosts(params: {
    page?: number;
    limit?: number;
    providerCode?: string;
    search?: string;
    paidStatus?: 'paid' | 'unpaid' | 'all';
  }) {
    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(100, Math.max(1, params.limit ?? 25));
    const skip = (page - 1) * limit;

    // Owner 2026-12-16 (the filters "did not work"): codes are stored upper case (BABEL_EXPRESS) and the
    // screen sent lower case, so a provider never matched; the match is now case-insensitive. Search also
    // finds the client's name.
    const search = params.search?.trim();
    const baseWhere: Prisma.CarrierShipmentWhereInput = {
      ...(params.providerCode?.trim()
        ? { providerCode: { equals: params.providerCode.trim(), mode: 'insensitive' } }
        : {}),
      ...(search
        ? {
            OR: [
              { externalAwb: { contains: search, mode: 'insensitive' } },
              { trackingNumber: { contains: search, mode: 'insensitive' } },
              { outboundOrder: { orderNumber: { contains: search, mode: 'insensitive' } } },
              { outboundOrder: { omsOrder: { orderNumber: { contains: search, mode: 'insensitive' } } } },
              { outboundOrder: { company: { name: { contains: search, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };
    const where: Prisma.CarrierShipmentWhereInput = {
      ...baseWhere,
      ...(params.paidStatus === 'paid'
        ? { costPaidAt: { not: null } }
        : params.paidStatus === 'unpaid'
          ? { costPaidAt: null }
          : {}),
    };

    // The provider filter offers every carrier that has shipments (not a hard-coded list), with counts;
    // the paid/unpaid counts follow the other filters, so "Paid (0)" reads as an answer, not a failure.
    const [providerGroups, providerRows, paidCount, unpaidCount] = await Promise.all([
      this.prisma.carrierShipment.groupBy({ by: ['providerCode'], _count: { _all: true } }),
      this.prisma.shippingProvider.findMany({ select: { code: true, name: true } }),
      this.prisma.carrierShipment.count({ where: { ...baseWhere, costPaidAt: { not: null } } }),
      this.prisma.carrierShipment.count({ where: { ...baseWhere, costPaidAt: null } }),
    ]);
    const providerName = new Map(providerRows.map((p) => [p.code.toUpperCase(), p.name]));
    const providers = providerGroups
      .map((g) => ({ code: g.providerCode, name: providerName.get(g.providerCode.toUpperCase()) ?? g.providerCode, count: g._count._all }))
      .sort((x, y) => y.count - x.count);

    const [total, items] = await Promise.all([
      this.prisma.carrierShipment.count({ where }),
      this.prisma.carrierShipment.findMany({
        where,
        skip,
        take: limit,
        include: {
          provider: { select: { id: true, code: true, name: true } },
          outboundOrder: {
            select: {
              id: true,
              orderNumber: true,
              companyId: true,
              currency: true,
              company: { select: { id: true, name: true } },
              // Owner 2026-12-16: the list names the OMS order (OMS-2026-…), not the outbound order.
              omsOrder: { select: { id: true, orderNumber: true, currency: true } },
            },
          },
          costChanges: {
            orderBy: { createdAt: 'desc' },
            take: 5,
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    // Carriers keep their own currency; EMDAD also states the USD value next to it (null when no rate exists).
    const fxRate = items.some((s) => (s.currency ?? 'USD') !== 'USD' || s.costChanges.some((c) => c.currency !== 'USD'))
      ? await readManagedUsdToSypRate(this.prisma)
      : null;
    const toUsd = (amount: Prisma.Decimal.Value | null | undefined, currency: string | null | undefined): string | null => {
      if (amount == null) return null;
      const conv = toAccountAmount(amount, currency, fxRate);
      return conv ? conv.amount.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2) : null;
    };

    const serialized = items.map((s) => ({
      id: s.id,
      outboundOrderId: s.outboundOrderId,
      outboundOrderNumber: s.outboundOrder?.orderNumber,
      omsOrderId: s.outboundOrder?.omsOrder?.id ?? null,
      omsOrderNumber: s.outboundOrder?.omsOrder?.orderNumber ?? null,
      /** D-182: of the order; `currency` below is what the carrier charged in. */
      orderCurrency: s.outboundOrder?.omsOrder?.currency ?? s.outboundOrder?.currency ?? null,
      clientName: s.outboundOrder?.company?.name,
      providerCode: s.providerCode,
      providerName: s.provider?.name ?? s.providerCode,
      externalAwb: s.externalAwb,
      trackingNumber: s.trackingNumber,
      status: s.status,
      shippingCost: s.shippingCost ? s.shippingCost.toString() : null,
      currency: s.currency ?? 'USD',
      shippingCostUsd: toUsd(s.shippingCost, s.currency ?? 'USD'),
      shippingCostSource: s.shippingCostSource,
      shippingCostEventAt: s.shippingCostEventAt,
      costPaidAt: s.costPaidAt,
      costPaidReference: s.costPaidReference,
      recentCostChanges: s.costChanges.map((c) => ({
        id: c.id,
        amount: c.amount.toString(),
        currency: c.currency,
        amountUsd: toUsd(c.amount, c.currency),
        source: c.source,
        skipReason: c.skipReason,
        applied: c.applied,
        eventAt: c.eventAt,
        createdAt: c.createdAt,
      })),
      createdAt: s.createdAt,
    }));

    return {
      items: serialized,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      providers,
      counts: { paid: paidCount, unpaid: unpaidCount },
    };
  }

  async markCarrierCostPaid(
    carrierShipmentId: string,
    params: { reference?: string; notes?: string },
  ) {
    const shipment = await this.prisma.carrierShipment.findUnique({
      where: { id: carrierShipmentId },
    });
    if (!shipment) throw new NotFoundException('Carrier shipment not found');

    const updated = await this.prisma.carrierShipment.update({
      where: { id: carrierShipmentId },
      data: {
        costPaidAt: new Date(),
        costPaidReference: params.reference ?? null,
      },
    });

    return updated;
  }
}
