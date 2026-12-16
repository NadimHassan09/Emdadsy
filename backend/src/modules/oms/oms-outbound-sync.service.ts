import { NotificationsService } from '../notifications/notifications.service';
import { recordAutoLeftWarehouseInTx } from '../shipping/auto-left-warehouse';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { OmsAllocationStatus, OmsOrderStatus, OutboundOrderStatus, Prisma } from '@prisma/client';

import { PrismaService } from '../../common/prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  composeDestinationAddress,
  mapOutboundStatusToOms,
  omsEventTypeForStatus,
} from './oms-order.mapper';
import { OmsOrderEventsService } from './oms-order-events.service';
import { assertOrderMeasuredForApproval } from '../../common/finance/product-measurements';
import { OMS_PRE_FULFILLMENT, OMS_TERMINAL_STATUSES } from './oms-order-transitions';
import { OrderAllocationService } from './order-allocation.service';
import { copyShippingFieldsFromOms } from '../shipping/shipping-config.util';
import { fixFeeWhenOutboundLeft } from '../billing/plan/plan-store';
import { flagMissingCarrierCost } from '../shipping/carrier-cost.store';
import { ShippingFeeService } from '../shipping/shipping-fee.service';
import { OmsCancellationService } from './oms-cancellation.service';
import { outboundCancelReason } from './oms-cancellation.rules';

type Tx = Prisma.TransactionClient;

@Injectable()
export class OmsOutboundSyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: OmsOrderEventsService,
    private readonly allocation: OrderAllocationService,
    @Optional() private readonly realtime?: RealtimeService,
    @Optional() private readonly shippingFees?: ShippingFeeService,
    @Optional() private readonly cancellation?: OmsCancellationService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  /**
   * Sync OMS commercial status from linked outbound + packing-optional prep state.
   * Never auto-sets OMS delivered from outbound delivered.
   */
  async syncFromOutbound(
    tx: Tx,
    outboundOrderId: string,
    actorUserId?: string,
    opts?: { outboundStatusBefore?: OutboundOrderStatus | null },
  ): Promise<void> {
    // FIN-0064 (D-004): the fulfillment fee is fixed once, when the order leaves the warehouse
    // (outbound shipped); an outbound made from an OMS order is charged as OMS only (Q-21).
    await fixFeeWhenOutboundLeft(tx, outboundOrderId);

    const oms = await tx.omsOrder.findFirst({
      where: { outboundOrderId },
      select: {
        id: true,
        companyId: true,
        status: true,
        outboundOrderId: true,
      },
    });
    if (!oms) return;
    if (OMS_TERMINAL_STATUSES.has(oms.status)) return;
    if (OMS_PRE_FULFILLMENT.has(oms.status)) return;

    const outbound = await tx.outboundOrder.findUnique({
      where: { id: outboundOrderId },
      select: { id: true, status: true, requiresPacking: true },
    });
    if (!outbound) return;

    // FIN-0182 (D-090): cancelling the outbound cancels its OMS order with a system reason that
    // names the outbound order and who cancelled it.
    if (outbound.status === OutboundOrderStatus.cancelled) {
      if (!this.cancellation || !actorUserId) return;
      await this.cancelFromOutbound(tx, { omsId: oms.id, outboundOrderId, actorUserId, outboundStatusBefore: opts?.outboundStatusBefore ?? null });
      return;
    }

    const next = mapOutboundStatusToOms(outbound.status);
    if (next == null || next === oms.status) return;

    // Do not regress commercial lifecycle (e.g. shipped → processing).
    const rank: Partial<Record<OmsOrderStatus, number>> = {
      [OmsOrderStatus.processing]: 1,
      [OmsOrderStatus.pending]: 1,
      [OmsOrderStatus.allocated]: 1,
      [OmsOrderStatus.picking]: 1,
      [OmsOrderStatus.packing]: 1,
      [OmsOrderStatus.ready_to_ship]: 2,
      [OmsOrderStatus.shipped]: 3,
      [OmsOrderStatus.out_for_delivery]: 3,
    };
    const fromRank = rank[oms.status] ?? 0;
    const toRank = rank[next] ?? 0;
    if (toRank < fromRank) return;

    // M1-01 (D-127): the warehouse hand-over puts the order straight on Out for delivery. These side
    // effects run once, when the order first leaves the warehouse (a legacy 'shipped' row already did).
    const leavesWarehouse = next === OmsOrderStatus.out_for_delivery && fromRank < 3;

    const extra: Prisma.OmsOrderUpdateInput = {};
    if (leavesWarehouse) {
      extra.outForDeliveryAt = new Date();
    }

    await tx.omsOrder.update({
      where: { id: oms.id },
      data: { status: next, ...extra },
    });

    if (leavesWarehouse) {
      await tx.inboundSourceAllocation.updateMany({
        where: {
          OR: [{ omsOrderId: oms.id }, { outboundOrderId }],
          status: 'allocated',
        },
        data: { status: 'fulfilled' },
      });
      // D-004 (FIN-0032): the shipping fee is fixed when the order leaves the warehouse;
      // FIN-0037: an order leaving without a known carrier cost is listed for entry.
      await this.shippingFees?.syncClientRate(tx, oms.id, { lock: true });
      await flagMissingCarrierCost(tx, oms.id);
    }

    const eventType =
      next === OmsOrderStatus.out_for_delivery
        ? 'oms.shipped'
        : next === OmsOrderStatus.ready_to_ship
          ? 'oms.ready_to_ship'
          : next === OmsOrderStatus.processing
            ? 'oms.processing'
            : omsEventTypeForStatus(next);

    await this.events.record(tx, {
      omsOrderId: oms.id,
      outboundOrderId,
      companyId: oms.companyId,
      eventType,
      createdBy: actorUserId,
      payload: {
        source: 'wms_sync',
        outboundStatus: outbound.status,
        omsStatus: next,
        requiresPacking: outbound.requiresPacking,
      },
    });

    if (leavesWarehouse) {
      // Owner 2026-12-12: the first movement step is added for staff (they may delete it).
      await recordAutoLeftWarehouseInTx(tx, {
        omsOrderId: oms.id,
        companyId: oms.companyId,
        outboundOrderId,
        actorId: actorUserId ?? null,
      });
    }

    this.realtime?.emitOmsOrderEvent(oms.companyId, {
      orderId: oms.id,
      status: next,
      event: eventType,
    });
    if (leavesWarehouse) {
      // Owner 2026-12-16: the client is told the order is out for delivery (once). Not awaited: a
      // notification never fails or slows the warehouse step.
      void this.notifications?.notifyClientOmsStatus(oms.id, 'out_for_delivery').catch(() => undefined);
    }
  }

  private async cancelFromOutbound(
    tx: Tx,
    p: { omsId: string; outboundOrderId: string; actorUserId: string; outboundStatusBefore: OutboundOrderStatus | null },
  ): Promise<void> {
    const [order, ob, user] = await Promise.all([
      tx.omsOrder.findUnique({
        where: { id: p.omsId },
        select: { id: true, companyId: true, status: true, outboundOrderId: true },
      }),
      tx.outboundOrder.findUnique({ where: { id: p.outboundOrderId }, select: { orderNumber: true } }),
      tx.user.findUnique({ where: { id: p.actorUserId }, select: { id: true, email: true, role: true, fullName: true } }),
    ]);
    if (!order || !ob || !user || order.status === OmsOrderStatus.cancelled) return;
    const claimed = await tx.omsOrder.updateMany({
      where: { id: order.id, status: order.status },
      data: { updatedAt: new Date() },
    });
    if (claimed.count !== 1) return;
    await this.cancellation!.cancelInTx(tx, {
      order,
      actor: { kind: 'system', principal: { id: user.id, email: user.email, role: user.role } },
      source: 'outbound_cancel',
      reason: outboundCancelReason(ob.orderNumber, user.fullName),
      outboundStatusBefore: p.outboundStatusBefore,
    });
    this.realtime?.emitOmsOrderEvent(order.companyId, {
      orderId: order.id,
      status: OmsOrderStatus.cancelled,
      event: 'oms.cancelled',
    });
  }

  async syncFromOutboundStandalone(
    outboundOrderId: string,
    actorUserId?: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.syncFromOutbound(tx, outboundOrderId, actorUserId);
    });
  }

  /**
   * Create draft outbound from OMS and set commercial status to processing.
   * Idempotent when outbound already linked.
   */
  async createOutboundFromOms(
    tx: Tx,
    params: {
      omsOrderId: string;
      actorUserId: string;
    },
  ): Promise<{ outboundOrderId: string; orderNumber: string }> {
    const oms = await tx.omsOrder.findUnique({
      where: { id: params.omsOrderId },
      include: {
        lines: {
          orderBy: { lineNumber: 'asc' },
          include: { product: { select: { sku: true, weightKg: true, lengthCm: true, widthCm: true, heightCm: true } } },
        },
      },
    });
    if (!oms) throw new NotFoundException('OMS order not found.');
    // Owner 2026-12-13: the one gate into the warehouse. Accepted orders with unmeasured products never
    // get past it, whatever path calls it (single, bulk or QR approval, or any future one).
    assertOrderMeasuredForApproval(oms.lines.map((l) => l.product));
    if (oms.outboundOrderId) {
      const existing = await tx.outboundOrder.findUnique({
        where: { id: oms.outboundOrderId },
        select: { id: true, orderNumber: true },
      });
      if (existing) {
        if (OMS_PRE_FULFILLMENT.has(oms.status)) {
          await tx.omsOrder.update({
            where: { id: oms.id },
            data: {
              status: OmsOrderStatus.processing,
              approvedAt: oms.approvedAt ?? new Date(),
              approvedBy: oms.approvedBy ?? params.actorUserId,
              confirmedAt: oms.confirmedAt ?? new Date(),
            },
          });
        }
        return { outboundOrderId: existing.id, orderNumber: existing.orderNumber };
      }
    }
    if (oms.lines.length === 0) {
      throw new BadRequestException('OMS order has no lines.');
    }

    const destination =
      composeDestinationAddress({
        destinationAddress: oms.destinationAddress,
        addressLine1: oms.addressLine1 ?? undefined,
        addressLine2: oms.addressLine2 ?? undefined,
        district: oms.district ?? undefined,
        city: oms.city ?? undefined,
      }) ||
      oms.destinationAddress ||
      'OMS order';

    const created = await tx.outboundOrder.create({
      data: {
        companyId: oms.companyId,
        status: OutboundOrderStatus.draft,
        destinationAddress: destination,
        requiredShipDate: oms.requiredShipDate,
        carrier: oms.carrier,
        clientReference: oms.clientReference,
        notes: oms.notes,
        requiresPacking: oms.requiresPacking,
        createdBy: params.actorUserId,
        recipientName: oms.recipientName,
        recipientPhone: oms.recipientPhone,
        city: oms.city,
        district: oms.district,
        addressLine1: oms.addressLine1,
        addressLine2: oms.addressLine2,
        deliveryInstructions: oms.deliveryInstructions,
        paymentMethod: oms.paymentMethod,
        subtotal: oms.subtotal ?? undefined,
        shippingFee: oms.shippingFee ?? undefined,
        codAmount: oms.codAmount ?? undefined,
        currency: oms.currency ?? 'USD',
        codStatus: oms.codStatus ?? undefined,
        storeChannel: oms.storeChannel,
        externalReference: oms.externalReference,
        ...copyShippingFieldsFromOms(oms),
        lines: {
          create: oms.lines.map((l) => ({
            productId: l.productId,
            requestedQuantity: l.requestedQuantity,
            specificLotId: l.specificLotId,
            lineNumber: l.lineNumber,
            unitPrice: l.unitPrice ?? undefined,
            lineTotal: l.lineTotal ?? undefined,
            discountAmount: l.discountAmount ?? undefined,
          })),
        },
      },
      include: { lines: true },
    });

    if (this.allocation.isEnabled()) {
      await this.allocation.allocateOrder(tx, {
        outboundOrderId: created.id,
        companyId: oms.companyId,
        actorUserId: params.actorUserId,
        previousStatus: created.status,
        lines: created.lines.map((line) => ({
          outboundOrderLineId: line.id,
          productId: line.productId,
          requestedQty: line.requestedQuantity,
          specificLotId: line.specificLotId,
        })),
      });
    }

    await tx.omsOrder.update({
      where: { id: oms.id },
      data: {
        outboundOrderId: created.id,
        status: OmsOrderStatus.processing,
        approvedAt: new Date(),
        approvedBy: params.actorUserId,
        confirmedAt: new Date(),
        ...(this.allocation.isEnabled()
          ? {
              allocationStatus: OmsAllocationStatus.allocated,
              allocatedAt: new Date(),
            }
          : {}),
      },
    });

    await this.events.record(tx, {
      omsOrderId: oms.id,
      outboundOrderId: created.id,
      companyId: oms.companyId,
      eventType: 'oms.approved',
      createdBy: params.actorUserId,
      payload: {
        outboundOrderId: created.id,
        outboundOrderNumber: created.orderNumber,
        omsStatus: OmsOrderStatus.processing,
      },
    });

    await this.events.record(tx, {
      omsOrderId: oms.id,
      outboundOrderId: created.id,
      companyId: oms.companyId,
      eventType: 'outbound.created',
      createdBy: params.actorUserId,
      payload: { outboundOrderId: created.id, outboundOrderNumber: created.orderNumber },
    });

    this.realtime?.emitOmsOrderEvent(oms.companyId, {
      orderId: oms.id,
      status: OmsOrderStatus.processing,
      event: 'oms.approved',
    });

    return { outboundOrderId: created.id, orderNumber: created.orderNumber };
  }
}
