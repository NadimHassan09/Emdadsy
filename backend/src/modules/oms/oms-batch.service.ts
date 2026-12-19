import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { withTenantRls } from '../../common/prisma/tenant-rls';
import { ShippingTrackingService } from '../shipping/shipping-tracking.service';
import { ACTIVE_CARRIER_SHIPMENT_WHERE } from '../shipping/shipping-lifecycle.util';
import { summarizeBatchMembers, type BatchMemberSnapshot } from './oms-batch-summary';
import { serializeOmsOrderListItem, type OmsOrderWithRelations } from './oms-order.mapper';

const ACTIVE = { removedAt: null } as const;

@Injectable()
export class OmsBatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly shippingTracking: ShippingTrackingService,
  ) {}

  /** Owner 2026-12-19: an order can be in several batches; a new batch never takes it out of another one. */
  async create(user: AuthPrincipal, ids: string[], name?: string) {
    const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
    return withTenantRls(this.prisma, user, async (tx) => {
      await this.assertOrders(tx, user, unique);
      const seq = await tx.$queryRaw<Array<{ n: bigint }>>(
        Prisma.sql`SELECT nextval('oms_batch_number_seq') AS n`,
      );
      const batchNumber = `BATCH-${seq[0]?.n?.toString() ?? ''}`;
      const batch = await tx.omsBatch.create({
        data: { batchNumber, name: name?.trim() || null, createdBy: user.id },
        select: { id: true, batchNumber: true, name: true },
      });
      await tx.omsBatchOrder.createMany({
        data: unique.map((omsOrderId) => ({ batchId: batch.id, omsOrderId })),
      });
      return batch;
    });
  }

  private async assertOrders(tx: Prisma.TransactionClient, user: AuthPrincipal, ids: string[]) {
    const found = await tx.omsOrder.count({
      where: { id: { in: ids }, ...(user.companyId ? { companyId: user.companyId } : {}) },
    });
    if (found !== ids.length) throw new BadRequestException('Some selected orders were not found.');
  }

  async list(user: AuthPrincipal, search?: string) {
    const q = search?.trim();
    return withTenantRls(this.prisma, user, async (tx) => {
      const batches = await tx.omsBatch.findMany({
        where: {
          ...(q
            ? {
                OR: [
                  { batchNumber: { contains: q, mode: 'insensitive' } },
                  { name: { contains: q, mode: 'insensitive' } },
                ],
              }
            : {}),
          orders: {
            some: {
              ...ACTIVE,
              order: user.companyId ? { companyId: user.companyId } : {},
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: {
          creator: { select: { fullName: true } },
          orders: {
            where: ACTIVE,
            select: {
              issueNote: true,
              order: {
                select: {
                  status: true,
                  outboundOrder: { select: { status: true } },
                },
              },
            },
          },
        },
      });
      return batches.map((batch) => {
        const members: BatchMemberSnapshot[] = batch.orders.map((row) => ({
          status: row.order.status,
          outboundStatus: row.order.outboundOrder?.status ?? null,
          issueNote: row.issueNote,
        }));
        return {
          id: batch.id,
          batchNumber: batch.batchNumber,
          name: batch.name,
          createdAt: batch.createdAt,
          createdByName: batch.creator.fullName,
          ...summarizeBatchMembers(members),
        };
      });
    });
  }

  async get(user: AuthPrincipal, id: string) {
    return withTenantRls(this.prisma, user, async (tx) => {
      const batch = await tx.omsBatch.findFirst({
        where: {
          id,
          orders: {
            some: {
              order: user.companyId ? { companyId: user.companyId } : {},
            },
          },
        },
        include: {
          creator: { select: { fullName: true } },
          orders: {
            where: {
              ...ACTIVE,
              order: user.companyId ? { companyId: user.companyId } : {},
            },
            orderBy: { order: { orderNumber: 'asc' } },
            include: {
              order: {
                include: {
                  company: { select: { id: true, name: true } },
                  outboundOrder: {
                    select: {
                      id: true,
                      orderNumber: true,
                      status: true,
                      trackingNumber: true,
                      carrier: true,
                      shippingMethod: true,
                      shippingProviderCode: true,
                      shippingServiceId: true,
                      shippingQuotedPrice: true,
                      shippingQuotedCurrency: true,
                      carrierShipments: {
                        where: ACTIVE_CARRIER_SHIPMENT_WHERE,
                        select: {
                          status: true,
                          trackingNumber: true,
                          externalAwb: true,
                          providerCode: true,
                          rawResultMeta: true,
                          supersededAt: true,
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });
      if (!batch) throw new NotFoundException('Batch not found.');
      const rows = batch.orders.map((membership) => ({
        membershipId: membership.id,
        issueNote: membership.issueNote,
        order: serializeOmsOrderListItem({
          ...membership.order,
          lines: [],
        } as OmsOrderWithRelations),
      }));
      const summary = summarizeBatchMembers(
        rows.map((row) => ({
          status: row.order.status,
          outboundStatus: row.order.linkedOutboundOrder?.status ?? null,
          issueNote: row.issueNote,
        })),
      );
      return {
        id: batch.id,
        batchNumber: batch.batchNumber,
        name: batch.name,
        createdAt: batch.createdAt,
        createdByName: batch.creator.fullName,
        ...summary,
        orders: rows,
      };
    });
  }

  /**
   * Add orders to an existing batch.
   * Cap is per request (max 1000 ids) — not a total batch membership ceiling.
   * Soft-removed members for the same order are re-activated.
   */
  async addOrders(user: AuthPrincipal, batchId: string, ids: string[]) {
    const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
    if (unique.length === 0) {
      throw new BadRequestException('Select at least one order to add.');
    }
    if (unique.length > 1000) {
      throw new BadRequestException('You can add at most 1000 orders in one request.');
    }
    return withTenantRls(this.prisma, user, async (tx) => {
      const batch = await tx.omsBatch.findFirst({ where: { id: batchId }, select: { id: true } });
      if (!batch) throw new NotFoundException('Batch not found.');
      await this.assertOrders(tx, user, unique);

      const existing = await tx.omsBatchOrder.findMany({
        where: { batchId, omsOrderId: { in: unique } },
        select: { id: true, omsOrderId: true, removedAt: true },
      });
      const known = new Set(existing.map((row) => row.omsOrderId));
      const fresh = unique.filter((id) => !known.has(id));
      const closed = existing.filter((row) => row.removedAt).map((row) => row.id);
      if (fresh.length + closed.length === 0) {
        throw new BadRequestException('All selected orders are already in this batch.');
      }
      if (closed.length) {
        await tx.omsBatchOrder.updateMany({
          where: { id: { in: closed } },
          data: { removedAt: null, issueNote: null },
        });
      }
      if (fresh.length) {
        // skipDuplicates: someone else may add the same order to this batch at the same moment.
        await tx.omsBatchOrder.createMany({
          data: fresh.map((omsOrderId) => ({ batchId, omsOrderId })),
          skipDuplicates: true,
        });
      }
      return {
        added: fresh.length,
        reactivated: closed.length,
        alreadyActive: existing.length - closed.length,
        total: fresh.length + closed.length,
      };
    });
  }

  /** Takes the orders out of this batch only; they stay in their other batches. */
  async removeOrders(user: AuthPrincipal, batchId: string, ids: string[]) {
    return this.touchMemberships(user, batchId, ids, { removedAt: new Date(), issueNote: null });
  }

  async flagOrders(user: AuthPrincipal, batchId: string, ids: string[], note: string) {
    const trimmed = note.trim();
    if (!trimmed) throw new BadRequestException('Issue note is required.');
    return this.touchMemberships(user, batchId, ids, { issueNote: trimmed });
  }

  async clearFlags(user: AuthPrincipal, batchId: string, ids: string[]) {
    return this.touchMemberships(user, batchId, ids, { issueNote: null });
  }

  private async touchMemberships(
    user: AuthPrincipal,
    batchId: string,
    ids: string[],
    data: Prisma.OmsBatchOrderUpdateManyMutationInput,
  ) {
    const unique = [...new Set(ids)];
    return withTenantRls(this.prisma, user, async (tx) => {
      const batch = await tx.omsBatch.findFirst({
        where: { id: batchId },
        select: { id: true },
      });
      if (!batch) throw new NotFoundException('Batch not found.');
      const result = await tx.omsBatchOrder.updateMany({
        where: {
          batchId,
          removedAt: null,
          omsOrderId: { in: unique },
          order: user.companyId ? { companyId: user.companyId } : {},
        },
        data,
      });
      if (result.count === 0) {
        throw new BadRequestException('No active batch orders matched that request.');
      }
      return { updated: result.count };
    });
  }

  async cancelShipments(user: AuthPrincipal, batchId: string, orderIds?: string[]) {
    const batch = await this.get(user, batchId);
    const validMemberIds = new Set(batch.orders.map((row) => row.order.id));
    const targetIds =
      orderIds && orderIds.length > 0
        ? orderIds.filter((id) => validMemberIds.has(id))
        : [...validMemberIds];

    const results = [];
    for (const orderId of targetIds) {
      try {
        const res = await this.shippingTracking.cancelCarrierShipmentForOrder({
          omsOrderId: orderId,
          user,
          reason: `Batch cancellation from batch ${batch.batchNumber}`,
        });
        results.push(res);
      } catch (err: any) {
        results.push({
          success: false,
          status: 'error',
          message: err?.message || 'Error cancelling shipment',
          orderId,
          orderNumber: orderId,
          errorCode: 'exception',
        });
      }
    }
    return results;
  }
}
