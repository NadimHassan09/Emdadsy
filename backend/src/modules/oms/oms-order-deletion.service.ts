import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { PrismaService } from '../../common/prisma/prisma.service';
import { withTenantRls } from '../../common/prisma/tenant-rls';
import { RealtimeService } from '../realtime/realtime.service';
import {
  OMS_ORDER_DELETE_REASON_MAX,
  OMS_ORDER_DELETE_REASON_MIN,
  OmsOrderDeleteBlocker,
  OmsOrderDeleteFacts,
  canRoleDeleteOmsOrder,
  omsOrderDeleteBlockers,
} from './oms-order-delete.policy';

export type OmsOrderDeleteCheck = {
  orderId: string;
  orderNumber: string;
  status: string;
  /** The caller's role may delete (super_admin, wh_manager). */
  allowedRole: boolean;
  deletable: boolean;
  blockers: OmsOrderDeleteBlocker[];
};

type Tx = Prisma.TransactionClient;

/**
 * Milestone 14 (FIN-0189, FIN-0190, FIN-0191; D-014, D-040): permanent deletion of a cancelled OMS
 * order. The only delete path for OMS orders: the admin order page and list call
 * `DELETE /oms/orders/:id` (with a reason) and `GET /oms/orders/:id/delete-check`; the client portal
 * has no delete (clients cancel).
 */
@Injectable()
export class OmsOrderDeletionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyAccess: CompanyAccessService,
    private readonly audit: AuditLogService,
    private readonly realtime: RealtimeService,
  ) {}

  /** What would block a deletion right now (shown in the confirmation dialog). */
  async check(id: string, user: AuthPrincipal): Promise<OmsOrderDeleteCheck> {
    return withTenantRls(this.prisma, user, async (tx) => {
      const order = await this.findOrder(tx, id, user);
      const blockers = omsOrderDeleteBlockers(await this.readFacts(tx, order));
      const allowedRole = canRoleDeleteOmsOrder(user.role);
      return {
        orderId: order.id,
        orderNumber: order.orderNumber,
        status: String(order.status),
        allowedRole,
        deletable: allowedRole && blockers.length === 0,
        blockers,
      };
    });
  }

  /**
   * In one transaction: lock the order, re-check every condition, write the archive row and the
   * audit entry, then delete the order with its dependants (lines, events, COD and adjustments,
   * batch memberships, source allocations) and its outbound when nothing else refers to it.
   */
  async deletePermanently(id: string, user: AuthPrincipal, reasonInput: unknown) {
    if (!canRoleDeleteOmsOrder(user.role)) {
      throw new ForbiddenException('Only a super admin or a warehouse manager can permanently delete an order.');
    }
    const reason = typeof reasonInput === 'string' ? reasonInput.trim() : '';
    if (reason.length < OMS_ORDER_DELETE_REASON_MIN) {
      throw new BadRequestException(
        `Give a reason for the deletion (at least ${OMS_ORDER_DELETE_REASON_MIN} characters).`,
      );
    }
    if (reason.length > OMS_ORDER_DELETE_REASON_MAX) {
      throw new BadRequestException(`The reason is too long (at most ${OMS_ORDER_DELETE_REASON_MAX} characters).`);
    }

    const result = await withTenantRls(this.prisma, user, async (tx) => {
      const found = await this.findOrder(tx, id, user);
      // Lock the row so a concurrent revert, return or shipment cannot slip in between check and delete.
      await tx.$queryRaw`SELECT id FROM oms_orders WHERE id = ${found.id}::uuid FOR UPDATE`;
      const order = await tx.omsOrder.findUniqueOrThrow({
        where: { id: found.id },
        include: {
          lines: true,
          omsEvents: { orderBy: { createdAt: 'asc' } },
          codRecord: { include: { adjustments: true } },
          batchMemberships: true,
          sourceAllocations: true,
        },
      });

      const blockers = omsOrderDeleteBlockers(await this.readFacts(tx, order));
      if (blockers.length > 0) {
        throw new InvalidStateException(
          `This order cannot be deleted permanently. ${blockers.map((b) => b.message).join(' ')}`,
        );
      }

      const outbound = order.outboundOrderId
        ? await tx.outboundOrder.findUnique({ where: { id: order.outboundOrderId }, include: { lines: true } })
        : null;
      const outboundRemovable = outbound ? await this.outboundRemovable(tx, outbound.id) : false;

      const cancelEvent = [...order.omsEvents].reverse().find((e) => e.eventType === 'oms.cancelled');
      const cancelPayload = (cancelEvent?.payload ?? {}) as Record<string, unknown>;
      const cancellationReason = typeof cancelPayload.reason === 'string' ? cancelPayload.reason : null;

      const snapshot = toJson({
        order: { ...order, lines: undefined, omsEvents: undefined, codRecord: undefined, batchMemberships: undefined, sourceAllocations: undefined },
        lines: order.lines,
        cod: order.codRecord,
        events: order.omsEvents,
        batchMemberships: order.batchMemberships,
        sourceAllocations: order.sourceAllocations,
        cancellation: {
          cancelledAt: order.cancelledAt,
          cancelledBy: order.cancelledBy,
          cancelledFromStatus: order.cancelledFromStatus,
          cancelledFromOutboundStatus: order.cancelledFromOutboundStatus,
          reason: cancellationReason,
          event: cancelEvent ?? null,
        },
        outbound: outbound ? { ...outbound, deleted: outboundRemovable } : null,
      });

      const archive = await tx.omsDeletedOrderArchive.create({
        data: {
          omsOrderId: order.id,
          orderNumber: order.orderNumber,
          companyId: order.companyId,
          status: String(order.status),
          cancelledFromStatus: order.cancelledFromStatus ? String(order.cancelledFromStatus) : null,
          cancelledAt: order.cancelledAt,
          cancelledBy: order.cancelledBy,
          cancellationReason,
          deletionReason: reason,
          deletedBy: user.id,
          deletedByRole: String(user.role),
          outboundOrderId: order.outboundOrderId,
          outboundDeleted: outboundRemovable,
          snapshot,
        },
        select: { id: true },
      });

      await this.audit.logTx(
        tx,
        this.audit.fromPrincipal(user, {
          action: 'OMS_ORDER_DELETED_PERMANENTLY',
          resourceType: 'oms_order',
          resourceId: order.id,
          companyId: order.companyId,
          previousState: {
            orderNumber: order.orderNumber,
            status: order.status,
            cancelledFromStatus: order.cancelledFromStatus,
            cancelledBy: order.cancelledBy,
            cancellationReason,
            codRecordId: order.codRecord?.id ?? null,
            outboundOrderId: order.outboundOrderId,
          },
          newState: {
            deleted: true,
            reason,
            archiveId: archive.id,
            outboundDeleted: outboundRemovable,
          },
        }),
      );

      // Cascades: lines, events, COD record and adjustments, batch memberships, source allocations.
      await tx.omsOrder.delete({ where: { id: order.id } });
      if (outbound && outboundRemovable) {
        await tx.workflowInstance.deleteMany({
          where: { referenceType: 'outbound_order', referenceId: outbound.id },
        });
        await tx.outboundOrder.delete({ where: { id: outbound.id } });
      }
      return {
        id: order.id,
        companyId: order.companyId,
        status: String(order.status),
        orderNumber: order.orderNumber,
        archiveId: archive.id,
        outboundDeleted: outboundRemovable,
      };
    });

    this.realtime.emitOmsOrderEvent(result.companyId, {
      orderId: result.id,
      status: result.status,
      event: 'order.deleted',
    });
    return {
      ok: true,
      orderNumber: result.orderNumber,
      archiveId: result.archiveId,
      outboundDeleted: result.outboundDeleted,
    };
  }

  private async findOrder(tx: Tx, id: string, user: AuthPrincipal) {
    const order = await tx.omsOrder.findUnique({ where: { id } });
    if (!order) throw new NotFoundException('OMS order not found.');
    this.companyAccess.validateResourceOwnership(user, order);
    return order;
  }

  /** Reads every fact the D-014 conditions need, inside the given transaction. */
  private async readFacts(
    tx: Tx,
    order: { id: string; status: unknown; outboundOrderId: string | null },
  ): Promise<OmsOrderDeleteFacts> {
    const outboundId = order.outboundOrderId;
    const [invoiceLineCount, settlementLineCount, cod, omsReturns, wmsReturns, shipments, stockMovements] = await Promise.all([
      // Legacy invoice lines: any invoice order item, active or removed, charged or not (D-041).
      tx.invoiceOrderItem.count({
        where: {
          OR: [
            { orderKind: 'oms', orderId: order.id },
            ...(outboundId ? [{ orderKind: 'outbound', orderId: outboundId }] : []),
          ],
        },
      }),
      // Milestone 10 (D-041 item 1): any settlement line of the order, its outbound or its COD,
      // active or removed, in any settlement status.
      tx.settlementLine.count({
        where: {
          OR: [
            { sourceType: 'oms_order', sourceId: order.id },
            ...(outboundId ? [{ sourceType: 'outbound_order', sourceId: outboundId }] : []),
            { codRecord: { omsOrderId: order.id } },
          ],
        },
      }),
      tx.codRecord.findUnique({
        where: { omsOrderId: order.id },
        select: { status: true, financialTransactionId: true, creditedToAccountAt: true },
      }),
      tx.omsReturn.count({ where: { omsOrderId: order.id } }),
      outboundId ? tx.returnOrder.count({ where: { originalOutboundOrderId: outboundId } }) : Promise.resolve(0),
      outboundId
        ? tx.carrierShipment.findMany({
            // Same "live" rule as billing: not superseded and created or being created.
            where: { outboundOrderId: outboundId, supersededAt: null, status: { in: ['created', 'pending'] } },
            select: { externalAwb: true, trackingNumber: true },
          })
        : Promise.resolve([] as Array<{ externalAwb: string | null; trackingNumber: string | null }>),
      outboundId
        ? tx.inventoryLedger.findMany({
            where: { referenceType: 'outbound_order', referenceId: outboundId },
            select: { productId: true, lotId: true, fromLocationId: true, toLocationId: true, quantity: true },
          })
        : Promise.resolve(
            [] as Array<{
              productId: string;
              lotId: string | null;
              fromLocationId: string | null;
              toLocationId: string | null;
              quantity: Prisma.Decimal;
            }>,
          ),
    ]);
    return {
      status: String(order.status),
      billingLineCount: invoiceLineCount + settlementLineCount,
      codStatus: cod ? String(cod.status) : null,
      codCredited: !!cod && (!!cod.financialTransactionId || !!cod.creditedToAccountAt),
      returnCount: omsReturns + wmsReturns,
      liveShipmentAwbs: shipments.map((s) => s.externalAwb ?? s.trackingNumber ?? ''),
      stockMovements: stockMovements.map((m) => ({ ...m, quantity: m.quantity.toString() })),
    };
  }

  /**
   * D-014: the outbound is deleted with the order only when nothing else refers to it: no stock
   * movement (even a restored one, Q-31), no carrier shipment at all, no return and no document.
   */
  private async outboundRemovable(tx: Tx, outboundId: string): Promise<boolean> {
    const [ledger, shipments, returns, documents] = await Promise.all([
      tx.inventoryLedger.count({ where: { referenceType: 'outbound_order', referenceId: outboundId } }),
      tx.carrierShipment.count({ where: { outboundOrderId: outboundId } }),
      tx.returnOrder.count({ where: { originalOutboundOrderId: outboundId } }),
      tx.document.count({ where: { referenceType: 'outbound_order', referenceId: outboundId } }),
    ]);
    return ledger + shipments + returns + documents === 0;
  }
}

/** Decimal, Date and bigint values as plain JSON. */
function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(
    JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)),
  ) as Prisma.InputJsonValue;
}
