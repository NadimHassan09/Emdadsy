/**
 * Milestone 7: one place that cancels an OMS order and one that reverts it (D-012, D-013, D-090..D-096).
 * Every cancel path (staff single and bulk, reject, client, outbound cancel) calls `cancelInTx` inside
 * its own transaction, after it has claimed the order row.
 */
import { legacyLedgerLive } from '../../common/finance/go-live-switch';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { OmsOrderStatus, OutboundOrderStatus, Prisma } from '@prisma/client';

import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { CodActor, CodLockedError, invalidateCodInTx, legacyOrderCodStatus } from '../cod/cod-lifecycle';
import { isSyrianPound } from '../../common/money/currency';
import { recordFinanceAudit, FINANCE_AUDIT_ACTIONS } from '../../common/finance/finance-audit';
import { LedgerIdempotencyService } from '../inventory/ledger-idempotency.service';
import { StockHelpers } from '../inventory/stock.helpers';
import { ACTIVE_CARRIER_SHIPMENT_WHERE, isActiveCarrierShipment } from '../shipping/shipping-lifecycle.util';
import { assertOrderMayBeCancelledForSettlement } from './oms-cancellation.settlement';
import {
  COD_CANCEL_REASON,
  CancelActorKind,
  CancelSource,
  PickRow,
  RevertBlocker,
  StockState,
  netTakenRows,
  revertBlockers,
  stockStateOnCancel,
} from './oms-cancellation.rules';
import { snapshotOnEnteringCancelled } from './oms-cancel-revert';
import { OmsOrderEventsService } from './oms-order-events.service';
import { OrderAllocationService } from './order-allocation.service';

type Tx = Prisma.TransactionClient;

export type CancelActor = { kind: CancelActorKind; principal: CodActor };

export type ShipmentSnapshot = { id: string; providerCode: string; status: string; awb: string | null };

export type StockMovement = PickRow & { ledgerId?: string; restoredTo?: string };

export type CancelResult = {
  cancellationId: string;
  stockState: StockState;
  shipment: ShipmentSnapshot | null;
  codInvalidated: boolean;
};

const PICK_SELECT = {
  movementType: true,
  productId: true,
  lotId: true,
  fromLocationId: true,
  toLocationId: true,
  quantity: true,
} as const;

/** Statuses from which an order may be cancelled by staff although its outbound already left. */
const LEFT_WAREHOUSE_OMS: OmsOrderStatus[] = [OmsOrderStatus.shipped, OmsOrderStatus.out_for_delivery, OmsOrderStatus.delivered];

@Injectable()
export class OmsCancellationService {
  constructor(
    private readonly stock: StockHelpers,
    private readonly ledger: LedgerIdempotencyService,
    private readonly events: OmsOrderEventsService,
    private readonly allocation: OrderAllocationService,
  ) {}

  /** The open (not reverted) cancellation record of an order, if any. */
  openRecord(tx: Tx, omsOrderId: string) {
    return tx.omsOrderCancellation.findFirst({
      where: { omsOrderId, revertedAt: null },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async liveShipment(tx: Tx, outboundOrderId: string | null): Promise<ShipmentSnapshot | null> {
    if (!outboundOrderId) return null;
    const cs = await tx.carrierShipment.findFirst({
      where: { outboundOrderId, ...ACTIVE_CARRIER_SHIPMENT_WHERE },
      orderBy: { createdAt: 'desc' },
      select: { id: true, providerCode: true, status: true, externalAwb: true, trackingNumber: true, supersededAt: true },
    });
    if (!cs || !isActiveCarrierShipment(cs)) return null;
    return { id: cs.id, providerCode: cs.providerCode, status: cs.status, awb: cs.externalAwb ?? cs.trackingNumber ?? null };
  }

  private async takenRows(tx: Tx, outboundOrderId: string | null): Promise<PickRow[]> {
    if (!outboundOrderId) return [];
    const rows = await tx.inventoryLedger.findMany({
      where: {
        referenceType: 'outbound_order',
        referenceId: outboundOrderId,
        movementType: { in: ['outbound_pick', 'return_receive'] },
      },
      select: PICK_SELECT,
    });
    return netTakenRows(rows);
  }

  /**
   * FIN-0193 (D-091): writes one `return_receive` movement per row back to `locationId` (or the
   * chosen location), keyed to the cancellation so a row is never restored twice.
   */
  private async restoreRows(
    tx: Tx,
    p: { cancellationId: string; companyId: string; outboundOrderId: string; operatorId: string; rows: StockMovement[] },
  ): Promise<StockMovement[]> {
    const out: StockMovement[] = [];
    for (const r of p.rows) {
      const target = r.restoredTo ?? r.locationId;
      const loc = await tx.location.findUnique({ where: { id: target }, select: { warehouseId: true, status: true } });
      if (!loc) throw new BadRequestException('A location to put the stock back no longer exists. Choose another one.');
      if (loc.status === 'blocked' || loc.status === 'archived') {
        throw new BadRequestException('The chosen location cannot hold stock (suspended or archived). Choose another one.');
      }
      const key = `m7:cancel-restore:${p.cancellationId}:${r.productId}:from:${r.locationId}:lot:${r.lotId ?? 'null'}`;
      const existing = await tx.ledgerIdempotency.findUnique({ where: { idempotencyKey: key } });
      if (existing) {
        out.push({ ...r, ledgerId: existing.ledgerId, restoredTo: target });
        continue;
      }
      await this.stock.upsertPositiveWithMeta(tx, {
        companyId: p.companyId,
        productId: r.productId,
        locationId: target,
        warehouseId: loc.warehouseId,
        lotId: r.lotId,
        quantity: r.quantity,
      });
      const { ledgerId } = await this.ledger.appendIfAbsent(tx, key, {
        companyId: p.companyId,
        productId: r.productId,
        lotId: r.lotId,
        toLocationId: target,
        movementType: 'return_receive',
        quantity: new Prisma.Decimal(r.quantity),
        referenceType: 'outbound_order',
        referenceId: p.outboundOrderId,
        operatorId: p.operatorId,
        notes: 'Order cancelled: stock restored (Milestone 7)',
      });
      out.push({ ...r, ledgerId, restoredTo: target });
    }
    return out;
  }

  /**
   * Cancels the order in the caller's transaction (the caller claimed the row and checked the
   * transition). Writes the cancellation record (FIN-0196).
   */
  async cancelInTx(
    tx: Tx,
    p: {
      order: {
        id: string;
        companyId: string;
        status: OmsOrderStatus;
        outboundOrderId: string | null;
      };
      actor: CancelActor;
      source: CancelSource;
      reason: string | null;
      /** Outbound cancel path: the outbound is already cancelled and its reservations released. */
      outboundStatusBefore?: OutboundOrderStatus | null;
      extraOrderData?: Prisma.OmsOrderUncheckedUpdateInput;
    },
  ): Promise<CancelResult> {
    const { order, actor } = p;
    await assertOrderMayBeCancelledForSettlement(tx, order.id);

    const outbound = order.outboundOrderId
      ? await tx.outboundOrder.findUnique({
          where: { id: order.outboundOrderId },
          select: { id: true, status: true, companyId: true },
        })
      : null;
    const outboundBefore = p.outboundStatusBefore !== undefined ? p.outboundStatusBefore : (outbound?.status ?? null);
    const leftWarehouse = LEFT_WAREHOUSE_OMS.includes(order.status);
    if (outbound && !leftWarehouse) {
      if (outbound.status === OutboundOrderStatus.delivered) {
        throw new InvalidStateException('Cannot cancel OMS while outbound has already been delivered.');
      }
      if (outbound.status === OutboundOrderStatus.shipped || outbound.status === OutboundOrderStatus.out_for_delivery) {
        throw new InvalidStateException('Cannot cancel OMS while outbound has already left the warehouse.');
      }
    }

    // Reservations: released (count kept for the record).
    let reservationsReleased = 0;
    if (outbound && outbound.status !== OutboundOrderStatus.cancelled) {
      reservationsReleased = await tx.stockReservation.count({ where: { outboundOrderId: outbound.id, status: 'active' } });
      if (this.allocation.isEnabled()) {
        await this.allocation.releaseAllocation(tx, {
          outboundOrderId: outbound.id,
          companyId: outbound.companyId,
          actorUserId: actor.principal.id,
        });
      }
      await tx.outboundOrder.update({
        where: { id: outbound.id },
        data: { status: OutboundOrderStatus.cancelled, cancelledAt: new Date(), cancelledBy: actor.principal.id },
      });
    }

    // COD (FIN-0204 / D-094): invalidated by this cancel; locked COD refuses the cancel.
    const cod = await tx.codRecord.findUnique({ where: { omsOrderId: order.id }, select: { id: true, status: true } });
    let codInvalidated = false;
    if (cod && cod.status !== 'invalidated' && cod.status !== 'returned') {
      try {
        const res = await invalidateCodInTx(tx, { omsOrderId: order.id, actor: actor.principal, reason: COD_CANCEL_REASON });
        codInvalidated = !!res;
      } catch (e) {
        if (e instanceof CodLockedError) {
          throw new InvalidStateException(`${e.message} The order cannot be cancelled. / التحصيل مقفل؛ لا يمكن إلغاء الطلب.`);
        }
        throw e;
      }
    }

    const shipment = await this.liveShipment(tx, order.outboundOrderId);
    const taken = await this.takenRows(tx, order.outboundOrderId);
    let unusable = 0;
    if (taken.length) {
      const locs = await tx.location.findMany({
        where: { id: { in: [...new Set(taken.map((t) => t.locationId))] } },
        select: { id: true, status: true },
      });
      const usable = new Set(locs.filter((l) => l.status !== 'blocked' && l.status !== 'archived').map((l) => l.id));
      unusable = taken.filter((t) => !usable.has(t.locationId)).length;
    }
    const stockState = stockStateOnCancel({
      taken: taken.length,
      delivered: order.status === OmsOrderStatus.delivered,
      liveShipment: !!shipment,
      unusableLocations: unusable,
    });

    const snap = snapshotOnEnteringCancelled(order.status, outboundBefore);
    const record = await tx.omsOrderCancellation.create({
      data: {
        omsOrderId: order.id,
        companyId: order.companyId,
        outboundOrderId: order.outboundOrderId,
        actorKind: actor.kind,
        actorId: actor.principal.id,
        source: p.source,
        reason: p.reason,
        omsStatusBefore: snap.cancelledFromStatus ?? order.status,
        outboundStatusBefore: outboundBefore,
        deliveredBefore: order.status === OmsOrderStatus.delivered,
        reservationsReleased,
        stockState,
        stockMovements: taken as unknown as Prisma.InputJsonValue,
        codRecordId: cod?.id ?? null,
        codStatusBefore: cod?.status ?? null,
        codInvalidated,
        shipment: shipment ? (shipment as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        liveShipment: !!shipment,
      },
    });

    if (stockState === 'restored' && order.outboundOrderId) {
      const done = await this.restoreRows(tx, {
        cancellationId: record.id,
        companyId: order.companyId,
        outboundOrderId: order.outboundOrderId,
        operatorId: actor.principal.id,
        rows: taken,
      });
      await tx.omsOrderCancellation.update({
        where: { id: record.id },
        data: {
          stockMovements: done as unknown as Prisma.InputJsonValue,
          stockRestoredAt: new Date(),
          stockRestoredBy: actor.principal.id,
        },
      });
    }

    await tx.omsOrder.update({
      where: { id: order.id },
      data: {
        status: OmsOrderStatus.cancelled,
        cancelledAt: new Date(),
        cancelledBy: actor.principal.id,
        cancelledFromStatus: snap.cancelledFromStatus,
        cancelledFromOutboundStatus: snap.cancelledFromOutboundStatus,
        cancellationReason: p.reason,
        ...(outbound && outbound.status !== OutboundOrderStatus.cancelled ? { allocationStatus: 'released' as const } : {}),
        ...(p.extraOrderData ?? {}),
      },
    });
    await this.events.record(tx, {
      omsOrderId: order.id,
      outboundOrderId: order.outboundOrderId ?? undefined,
      companyId: order.companyId,
      eventType: 'oms.cancelled',
      createdBy: actor.principal.id,
      payload: {
        reason: p.reason,
        via: p.source,
        actorKind: actor.kind,
        cancellationId: record.id,
        previousStatus: snap.cancelledFromStatus,
        previousOutboundStatus: snap.cancelledFromOutboundStatus,
        stockState,
        liveShipment: !!shipment,
        codInvalidated,
      },
    });
    return { cancellationId: record.id, stockState, shipment, codInvalidated };
  }

  /**
   * FIN-0193 / D-091 "Goods are back": restores the waiting stock of the open cancellation.
   * `locations` maps an original location id to the location chosen by staff (Q-32).
   */
  async restoreStockInTx(tx: Tx, p: { omsOrderId: string; actor: CodActor; locations?: Record<string, string> }) {
    const record = await this.openRecord(tx, p.omsOrderId);
    if (!record) throw new NotFoundException('This order has no open cancellation.');
    if (record.stockState !== 'awaiting_return' || !record.outboundOrderId) {
      throw new InvalidStateException('No stock is waiting to come back for this cancellation.');
    }
    const rows = (record.stockMovements as unknown as StockMovement[]).map((r) => ({
      ...r,
      restoredTo: p.locations?.[r.locationId] ?? undefined,
    }));
    const locs = await tx.location.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.restoredTo ?? r.locationId))] } },
      select: { id: true, status: true },
    });
    const bad = rows.filter((r) => {
      const l = locs.find((x) => x.id === (r.restoredTo ?? r.locationId));
      return !l || l.status === 'blocked' || l.status === 'archived';
    });
    if (bad.length) {
      throw new InvalidStateException(
        `The original location of ${bad.length} row(s) cannot hold stock any more. Choose another location for them.`,
      );
    }
    const done = await this.restoreRows(tx, {
      cancellationId: record.id,
      companyId: record.companyId,
      outboundOrderId: record.outboundOrderId,
      operatorId: p.actor.id,
      rows,
    });
    await tx.omsOrderCancellation.update({
      where: { id: record.id },
      data: {
        stockState: 'restored',
        stockMovements: done as unknown as Prisma.InputJsonValue,
        stockRestoredAt: new Date(),
        stockRestoredBy: p.actor.id,
      },
    });
    const chosen = done.filter((d) => d.restoredTo && d.restoredTo !== d.locationId);
    await this.events.record(tx, {
      omsOrderId: record.omsOrderId,
      outboundOrderId: record.outboundOrderId,
      companyId: record.companyId,
      eventType: 'oms.cancel_stock_restored',
      createdBy: p.actor.id,
      payload: { cancellationId: record.id, rows: done.length, otherLocations: chosen.length },
    });
    await recordFinanceAudit(tx, p.actor, {
      action: FINANCE_AUDIT_ACTIONS.OMS_CANCEL_STOCK_RESTORED,
      resourceType: 'oms_order',
      resourceId: record.omsOrderId,
      companyId: record.companyId,
      reason: chosen.length ? 'Goods are back; another location chosen for some rows' : 'Goods are back',
      before: { stockState: 'awaiting_return' },
      after: { stockState: 'restored', rows: done.length, otherLocations: chosen.length },
    });
    return { restored: done.length };
  }

  /**
   * D-095: what a revert of the open cancellation would restore, or why it cannot. Read only.
   */
  async revertPlan(tx: Tx, omsOrderId: string) {
    const record = await this.openRecord(tx, omsOrderId);
    if (!record) return { record: null, blockers: [] as RevertBlocker[], retake: [] as StockMovement[] };

    const outbound = record.outboundOrderId
      ? await tx.outboundOrder.findUnique({ where: { id: record.outboundOrderId }, select: { status: true } })
      : null;
    const cod = record.codRecordId
      ? await tx.codRecord.findUnique({ where: { id: record.codRecordId }, select: { status: true, invalidationReason: true } })
      : null;

    // Stock the cancel restored must be taken again from where it was put.
    const retake = record.stockState === 'restored' ? (record.stockMovements as unknown as StockMovement[]) : [];
    const short: Array<{ productId: string; locationId: string; needed: string; available: string }> = [];
    for (const r of retake) {
      const loc = r.restoredTo ?? r.locationId;
      const agg = await tx.currentStock.aggregate({
        where: { companyId: record.companyId, productId: r.productId, locationId: loc, lotId: r.lotId, status: 'available' },
        _sum: { quantityAvailable: true },
      });
      const available = Number(agg._sum.quantityAvailable?.toString() ?? '0');
      if (available + 1e-9 < Number(r.quantity)) {
        short.push({ productId: r.productId, locationId: loc, needed: r.quantity, available: String(available) });
      }
    }

    // A live shipment seen at cancel that the carrier cancelled or failed meanwhile is not revived.
    let shipmentLost = false;
    const seen = record.shipment as unknown as ShipmentSnapshot | null;
    if (seen?.id) {
      const now = await tx.carrierShipment.findUnique({
        where: { id: seen.id },
        select: { status: true, supersededAt: true, trackingNumber: true, externalAwb: true },
      });
      shipmentLost = !now || !isActiveCarrierShipment(now);
    }

    const blockers = revertBlockers({
      outboundStatusNow: outbound?.status ?? null,
      outboundExpectedCancelled: !!record.outboundOrderId && !!record.outboundStatusBefore && record.outboundStatusBefore !== 'cancelled',
      codStatusNow: cod?.status ?? null,
      codInvalidatedByCancel: record.codInvalidated,
      codInvalidationReasonNow: cod?.invalidationReason ?? null,
      stockShortRows: short,
      shipmentLostMeanwhile: shipmentLost,
    });
    return { record, blockers, retake };
  }

  /**
   * D-095: restores stock and COD of the open cancellation and closes it, in the caller's
   * transaction (the caller restores OMS / outbound status and reservations, as before).
   */
  async revertInTx(tx: Tx, p: { omsOrderId: string; actor: CodActor; reason: string | null }) {
    const plan = await this.revertPlan(tx, p.omsOrderId);
    if (!plan.record) return { record: null };
    if (plan.blockers.length) {
      throw new InvalidStateException(
        `The cancellation cannot be reverted: ${plan.blockers.map((b) => b.message).join(' ')}`,
      );
    }
    const record = plan.record;
    const retaken: StockMovement[] = [];
    for (const r of plan.retake) {
      const loc = r.restoredTo ?? r.locationId;
      const key = `m7:cancel-revert:${record.id}:${r.productId}:loc:${loc}:lot:${r.lotId ?? 'null'}`;
      const existing = await tx.ledgerIdempotency.findUnique({ where: { idempotencyKey: key } });
      if (existing) {
        retaken.push({ ...r, ledgerId: existing.ledgerId });
        continue;
      }
      await this.stock.decrementWithMeta(tx, {
        companyId: record.companyId,
        productId: r.productId,
        locationId: loc,
        lotId: r.lotId,
        quantity: r.quantity,
      });
      const { ledgerId } = await this.ledger.appendIfAbsent(tx, key, {
        companyId: record.companyId,
        productId: r.productId,
        lotId: r.lotId,
        fromLocationId: loc,
        movementType: 'outbound_pick',
        quantity: new Prisma.Decimal(r.quantity),
        referenceType: 'outbound_order',
        referenceId: record.outboundOrderId!,
        operatorId: p.actor.id,
        notes: 'Cancellation reverted: stock taken again (Milestone 7)',
      });
      retaken.push({ ...r, ledgerId });
    }

    // COD back to the status it had (D-094), only when this cancel invalidated it.
    let revertCodStatus: string | null = null;
    if (record.codInvalidated && record.codRecordId && record.codStatusBefore) {
      const rec = await tx.codRecord.findUnique({ where: { id: record.codRecordId } });
      if (rec && rec.status === 'invalidated') {
        const to = record.codStatusBefore as 'pending' | 'available';
        await tx.codRecord.update({
          where: { id: rec.id },
          data: {
            status: to,
            invalidatedAt: null,
            invalidatedBy: null,
            invalidationReason: null,
            availableAt: to === 'available' ? new Date() : null,
          },
        });
        if (to === 'pending' && legacyLedgerLive()) {
          const amount = rec.accountAmount ?? (isSyrianPound(rec.currency) ? new Prisma.Decimal(0) : rec.originalAmount);
          await tx.clientFinancialAccount.updateMany({
            where: { companyId: rec.companyId },
            data: { pendingBalance: { increment: amount } },
          });
        }
        await tx.omsOrder.update({
          where: { id: rec.omsOrderId },
          data: { codStatus: legacyOrderCodStatus(to) },
        });
        await tx.omsOrderEvent.create({
          data: {
            omsOrderId: rec.omsOrderId,
            companyId: rec.companyId,
            eventType: 'cod.status_changed',
            createdBy: p.actor.id,
            payload: { from: 'invalidated', to, codRecordId: rec.id, reason: 'Cancellation reverted' },
          },
        });
        await recordFinanceAudit(tx, p.actor, {
          action: FINANCE_AUDIT_ACTIONS.COD_STATUS_CHANGED,
          resourceType: 'cod_record',
          resourceId: rec.id,
          companyId: rec.companyId,
          reason: 'Cancellation reverted',
          before: { status: 'invalidated' },
          after: { status: to },
        });
        revertCodStatus = to;
      }
    }

    await tx.omsOrderCancellation.update({
      where: { id: record.id },
      data: {
        revertedAt: new Date(),
        revertedBy: p.actor.id,
        revertReason: p.reason,
        revertStockMovements: retaken as unknown as Prisma.InputJsonValue,
        revertCodStatus,
      },
    });
    return { record, retaken: retaken.length, revertCodStatus };
  }

  /** FIN-0188: cancelled orders with a live carrier shipment that staff have not handled yet. */
  listLiveShipments(tx: Tx) {
    return tx.omsOrderCancellation.findMany({
      where: { liveShipment: true, shipmentReviewedAt: null, revertedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 500,
      include: {
        omsOrder: { select: { id: true, orderNumber: true, companyId: true, cancellationReason: true, cancelledAt: true } },
      },
    });
  }

  async markShipmentHandledInTx(tx: Tx, p: { omsOrderId: string; actor: CodActor; note: string }) {
    const record = await this.openRecord(tx, p.omsOrderId);
    if (!record || !record.liveShipment) throw new NotFoundException('This order has no live carrier shipment to follow up.');
    if (record.shipmentReviewedAt) return record;
    const row = await tx.omsOrderCancellation.update({
      where: { id: record.id },
      data: { shipmentReviewedAt: new Date(), shipmentReviewedBy: p.actor.id, shipmentReviewNote: p.note },
    });
    await this.events.record(tx, {
      omsOrderId: record.omsOrderId,
      outboundOrderId: record.outboundOrderId ?? undefined,
      companyId: record.companyId,
      eventType: 'oms.cancel_shipment_handled',
      createdBy: p.actor.id,
      payload: { cancellationId: record.id, note: p.note },
    });
    return row;
  }
}
