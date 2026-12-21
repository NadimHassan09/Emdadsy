import { isPutawayDestinationType } from '../orders/execution-plan.util';
import { dispatchKeyForAttempt } from '../oms/oms-cancellation.rules';
import { BadRequestException, Inject, Injectable, Optional, forwardRef } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  InboundQcStatus,
  MovementType,
  Prisma,
  ProductTrackingType,
  ProductUom,
  StockStatus,
} from '@prisma/client';

import { isQuarantineStorageLocationType } from '../../common/constants/storage-location-types';
import {
  InvalidLocationTypeException,
  LotRequiredException,
} from '../../common/errors/domain-exceptions';
import { assertLocationUsableForInventoryMove } from '../../common/utils/location-operational';
import {
  assertDiscreteUomNonNegativeIntegerDecimal,
  assertDiscreteUomPositiveIntegerDecimal,
} from '../../common/utils/discrete-uom-quantity';
import { LedgerIdempotencyService } from '../inventory/ledger-idempotency.service';
import { StockHelpers } from '../inventory/stock.helpers';
import { OmsOutboundSyncService } from '../oms/oms-outbound-sync.service';
import { ShippingHandoffHookService } from '../outbound/shipping-handoff-hook.service';
import { OrderNotificationTarget } from '../notifications/notifications.service';
import { TaskCompleteBody } from './task-payload.schema';
import { findWarehouseStockFefo } from './task-allocation.helper';
import { sortPickLinesForLocking, sortReservationSnapshotsForLocking } from './pick-concurrency.util';

function parseExpiryFromDiscrepancyNotes(notes?: string | null): Date | null {
  if (!notes) return null;
  const m = /expiry:(\d{4}-\d{2}-\d{2})/i.exec(notes);
  if (!m) return null;
  const d = new Date(`${m[1]}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function resolveReceivingLotExpiry(
  product: { expiryTracking: boolean; trackingType: ProductTrackingType },
  line: { expectedExpiryDate: Date | null },
  taskLine: { discrepancy_notes?: string },
): Date | null {
  if (product.trackingType !== ProductTrackingType.lot || !product.expiryTracking) {
    return null;
  }
  return (
    parseExpiryFromDiscrepancyNotes(taskLine.discrepancy_notes) ??
    (line.expectedExpiryDate ? new Date(line.expectedExpiryDate) : null)
  );
}

export interface ReservationSnapshot {
  outboundOrderLineId: string;
  companyId: string;
  productId: string;
  locationId: string;
  warehouseId: string;
  lotId: string | null;
  quantity: string;
}

@Injectable()
export class TaskInventoryEffectsService {
  constructor(
    private readonly stock: StockHelpers,
    private readonly ledgerDedup: LedgerIdempotencyService,
    private readonly shippingHandoff: ShippingHandoffHookService,
    @Optional()
    @Inject(forwardRef(() => OmsOutboundSyncService))
    private readonly omsSync?: OmsOutboundSyncService,
    @Optional()
    private readonly moduleRef?: ModuleRef,
  ) {}

  private async safeSyncOmsFromOutbound(
    tx: Prisma.TransactionClient,
    outboundOrderId: string,
    actorUserId?: string,
  ): Promise<void> {
    let sync = this.omsSync;
    if (!sync && this.moduleRef) {
      try {
        sync = this.moduleRef.get(OmsOutboundSyncService, { strict: false });
      } catch {
        // ignore
      }
    }
    if (sync) {
      await sync.syncFromOutbound(tx, outboundOrderId, actorUserId);
    }
  }

  /** @deprecated Auto carrier send removed — Send Shipment is explicit in shipping-details stage. */
  private scheduleReadyForShippingHook(_orderId: string): void {
    // no-op: carrier API is only called via POST .../shipping-details/send
  }

  /** Soft-hold rows already allocated to an outbound order (ALLOCATE_ON_ORDER_CREATE). */
  async loadActivePickReservations(
    tx: Prisma.TransactionClient,
    outboundOrderId: string,
  ): Promise<ReservationSnapshot[]> {
    const existing = await tx.stockReservation.findMany({
      where: { outboundOrderId, status: 'active' },
      include: { location: { select: { warehouseId: true } } },
    });
    if (existing.length === 0) return [];
    return existing.map((r) => ({
      outboundOrderLineId: r.outboundOrderLineId ?? '',
      companyId: r.companyId,
      productId: r.productId,
      locationId: r.locationId,
      warehouseId: r.location.warehouseId,
      lotId: r.lotId,
      quantity: r.quantity.toString(),
    }));
  }

  async buildPickReservations(
    tx: Prisma.TransactionClient,
    companyId: string,
    warehouseId: string,
    lines: Array<{
      outboundOrderLineId: string;
      productId: string;
      requestedQty: Prisma.Decimal;
      specificLotId: string | null;
    }>,
    outboundOrderId?: string,
  ): Promise<ReservationSnapshot[]> {
    if (outboundOrderId) {
      const existing = await this.loadActivePickReservations(tx, outboundOrderId);
      if (existing.length > 0) {
        return existing;
      }
    }

    const planned: ReservationSnapshot[] = [];

    for (const line of sortPickLinesForLocking(lines)) {
      let remaining = new Prisma.Decimal(line.requestedQty.toString());
      const candidates = await findWarehouseStockFefo(
        tx,
        companyId,
        warehouseId,
        line.productId,
        line.specificLotId,
      );
      for (const row of candidates) {
        if (remaining.lessThanOrEqualTo(0)) break;
        const take = Prisma.Decimal.min(remaining, row.quantityAvailable);
        if (take.lessThanOrEqualTo(0)) continue;
        planned.push({
          outboundOrderLineId: line.outboundOrderLineId,
          companyId,
          productId: line.productId,
          locationId: row.locationId,
          warehouseId: row.warehouseId,
          lotId: row.lotId,
          quantity: take.toString(),
        });
        remaining = remaining.minus(take);
      }
      if (remaining.greaterThan(0)) {
        throw new BadRequestException(
          `Insufficient stock to reserve pick for line ${line.outboundOrderLineId}.`,
        );
      }
    }

    const merged = this.mergeReservationSnapshots(planned);
    const lockOrder = sortReservationSnapshotsForLocking(merged);

    for (const slice of lockOrder) {
      await this.stock.incrementReservedWithMeta(tx, {
        companyId: slice.companyId,
        productId: slice.productId,
        locationId: slice.locationId,
        lotId: slice.lotId,
        quantity: slice.quantity,
      });
    }

    return lockOrder;
  }

  async releaseReservations(tx: Prisma.TransactionClient, rows: ReservationSnapshot[]): Promise<void> {
    const merged = sortReservationSnapshotsForLocking(this.mergeReservationSnapshots(rows));
    for (const r of merged) {
      await this.stock.releaseReservedWithMeta(tx, {
        companyId: r.companyId,
        productId: r.productId,
        locationId: r.locationId,
        lotId: r.lotId,
        quantity: r.quantity,
      });
    }
  }

  /** Canonicalize reservation slices so release/allocation never double-counts the same stock tuple. */
  mergeReservationSnapshots(rows: ReservationSnapshot[]): ReservationSnapshot[] {
    const merged = new Map<string, ReservationSnapshot>();
    for (const r of rows) {
      const k = `${r.outboundOrderLineId}:${r.companyId}:${r.productId}:${r.locationId}:${r.lotId ?? 'null'}`;
      const cur = merged.get(k);
      if (!cur) {
        merged.set(k, { ...r, quantity: r.quantity });
        continue;
      }
      merged.set(k, {
        ...cur,
        quantity: new Prisma.Decimal(cur.quantity).plus(new Prisma.Decimal(r.quantity)).toString(),
      });
    }
    return [...merged.values()];
  }

  async applyReceivingStaging(
    tx: Prisma.TransactionClient,
    operatorId: string,
    taskId: string,
    inboundOrderId: string,
    companyId: string,
    body: Extract<TaskCompleteBody, { task_type: 'receiving' }>,
    stagingByLineId: Map<string, string>,
  ): Promise<void> {
    const order = await tx.inboundOrder.findUnique({
      where: { id: inboundOrderId },
      include: { lines: { include: { product: true } } },
    });
    if (!order) throw new BadRequestException('Inbound order not found.');
    if (order.companyId !== companyId) {
      throw new BadRequestException('Order company mismatch.');
    }
    // An empty completion would close the task (and the order) with nothing received and no stock/ledger movement.
    if (!Array.isArray(body.lines) || body.lines.length === 0) {
      throw new BadRequestException('Receiving completion requires at least one received line.');
    }

    for (const l of body.lines) {
      const line = order.lines.find((x) => x.id === l.inbound_order_line_id);
      if (!line) throw new BadRequestException(`Unknown inbound line ${l.inbound_order_line_id}`);

      const stagingLocationId = stagingByLineId.get(l.inbound_order_line_id);
      if (!stagingLocationId) {
        throw new BadRequestException(
          `Missing staging location for line ${l.inbound_order_line_id} in task payload.`,
        );
      }

      const location = await tx.location.findUnique({
        where: { id: stagingLocationId },
        select: { id: true, warehouseId: true, status: true },
      });
      if (!location) throw new BadRequestException('Staging location not found.');
      assertLocationUsableForInventoryMove(location.status);

      const qty = new Prisma.Decimal(l.received_qty);
      assertDiscreteUomPositiveIntegerDecimal(line.product.uom, qty, 'Received quantity');
      const expected = line.expectedQuantity;
      if (qty.greaterThan(expected) && !body.allow_short_close) {
        throw new BadRequestException(
          `Received qty exceeds expected for line ${line.id} (${qty.toString()} > ${expected.toString()}).`,
        );
      }

      let lotId: string | null = l.lot_id ?? null;
      if (line.product.trackingType === 'lot') {
        let ln = (l.capture_lot_number ?? '').trim();
        if (!lotId && !ln && line.expectedLotNumber?.trim()) {
          ln = line.expectedLotNumber.trim();
        }
        if (!lotId && !ln) throw new LotRequiredException();
        if (!lotId && ln) {
          const expiryDate = resolveReceivingLotExpiry(line.product, line, l);
          const found = await tx.lot.findUnique({
            where: { productId_lotNumber: { productId: line.productId, lotNumber: ln } },
          });
          if (found) {
            lotId = found.id;
            if (expiryDate && !found.expiryDate) {
              await tx.lot.update({
                where: { id: found.id },
                data: { expiryDate },
              });
            }
          } else {
            lotId = (
              await tx.lot.create({
                data: {
                  productId: line.productId,
                  lotNumber: ln,
                  expiryDate,
                },
              })
            ).id;
          }
        }
      }

      await this.stock.upsertPositive(tx, {
        companyId,
        productId: line.productId,
        locationId: stagingLocationId,
        warehouseId: location.warehouseId,
        lotId,
        quantity: qty.toString(),
      });

      // Two-phase inbound: received goods raise on-hand at the staging bin but
      // stay NOT available for picking/allocation until putaway confirms the
      // final bin. FEFO + availability reads only consider `available` rows.
      await this.stock.setStockStatus(tx, {
        companyId,
        productId: line.productId,
        locationId: stagingLocationId,
        lotId,
        status: StockStatus.awaiting_putaway,
      });

      const idemKey = `bm:inbound:${inboundOrderId}:${line.productId}:task:${taskId}:line:${line.id}`;
      await this.ledgerDedup.appendIfAbsent(tx, idemKey, {
        companyId,
        productId: line.productId,
        lotId,
        fromLocationId: null,
        toLocationId: stagingLocationId,
        movementType: MovementType.inbound_receive,
        quantity: qty,
        referenceType: 'inbound_order',
        referenceId: inboundOrderId,
        operatorId,
      });

      const discrepancyNotes = l.discrepancy_notes?.trim() || undefined;
      await tx.inboundOrderLine.update({
        where: { id: line.id },
        data: {
          receivedQuantity: { increment: qty },
          ...(qty.lessThan(expected) ? { discrepancyType: 'short' as const } : {}),
          ...(discrepancyNotes ? { discrepancyNotes } : {}),
        },
      });
    }

    await this.refreshInboundOrderStatus(tx, inboundOrderId);
  }

  async applyPutaway(
    tx: Prisma.TransactionClient,
    operatorId: string,
    taskId: string,
    inboundOrderId: string,
    companyId: string,
    body:
      | Extract<TaskCompleteBody, { task_type: 'putaway' }>
      | Extract<TaskCompleteBody, { task_type: 'putaway_quarantine' }>,
    sourceByLineId: Map<string, { locationId: string; productId: string; lotId: string | null }>,
    opts?: {
      quarantineBinsOnly?: boolean;
    },
  ): Promise<void> {
    const quarantineBinsOnly = opts?.quarantineBinsOnly ?? false;
    const order = await tx.inboundOrder.findUnique({
      where: { id: inboundOrderId },
      include: { lines: { include: { product: true } } },
    });
    if (!order || order.companyId !== companyId) {
      throw new BadRequestException('Inbound order invalid for putaway.');
    }

    for (const l of body.lines) {
      const src = sourceByLineId.get(l.inbound_order_line_id);
      if (!src) {
        throw new BadRequestException(`Missing putaway source for line ${l.inbound_order_line_id}.`);
      }
      const inboundLine = order.lines.find((row) => row.id === l.inbound_order_line_id);
      if (!inboundLine) {
        throw new BadRequestException(`Unknown inbound line ${l.inbound_order_line_id} for putaway.`);
      }
      const qty = new Prisma.Decimal(l.putaway_quantity);
      assertDiscreteUomPositiveIntegerDecimal(inboundLine.product.uom, qty, 'Putaway quantity');
      const dest = await tx.location.findUnique({
        where: { id: l.destination_location_id },
        select: { warehouseId: true, type: true, status: true },
      });
      if (!dest) throw new BadRequestException('Destination location not found.');
      assertLocationUsableForInventoryMove(dest.status);

      const srcLoc = await tx.location.findUnique({
        where: { id: src.locationId },
        select: { status: true },
      });
      if (!srcLoc) throw new BadRequestException('Putaway source location not found.');
      assertLocationUsableForInventoryMove(srcLoc.status);

      if (quarantineBinsOnly) {
        if (!isQuarantineStorageLocationType(dest.type)) {
          throw new InvalidLocationTypeException('Quarantine putaway requires a quarantine or scrap bin.');
        }
      } else {
        if (!isPutawayDestinationType(String(dest.type))) {
          throw new InvalidLocationTypeException(
            'Putaway destination must be storage (internal), fridge, quarantine, or scrap.',
          );
        }
      }

      let lotId: string | null = l.lot_id ?? src.lotId ?? null;
      if (inboundLine.product.trackingType === ProductTrackingType.lot && !lotId) {
        const resolved = await this.resolvePutawayLotFromStaging(
          tx,
          companyId,
          src.productId,
          src.locationId,
          qty,
        );
        if (!resolved) {
          throw new BadRequestException(
            'Putaway could not resolve a staged lot for this line (legacy tasks omitted lot_id). Ensure inventory exists at the staging bin for this product/lot or recreate the putaway task.',
          );
        }
        lotId = resolved;
      }

      await this.stock.decrementWithMeta(tx, {
        companyId,
        productId: src.productId,
        locationId: src.locationId,
        lotId,
        quantity: qty.toString(),
      });

      await this.stock.upsertPositiveWithMeta(tx, {
        companyId,
        productId: src.productId,
        locationId: l.destination_location_id,
        warehouseId: dest.warehouseId,
        lotId,
        quantity: qty.toString(),
      });

      // Two-phase inbound: confirming the final bin makes the stock available.
      // QC-hold putaway lands in a quarantine/scrap bin and stays quarantined
      // (not pickable); normal putaway becomes available for outbound allocation.
      await this.stock.setStockStatus(tx, {
        companyId,
        productId: src.productId,
        locationId: l.destination_location_id,
        lotId,
        status: quarantineBinsOnly ? StockStatus.quarantined : StockStatus.available,
      });

      // Record the dock→bin movement in the inventory ledger so location-level
      // history can be fully reconstructed (product totals already reconcile via
      // inbound_receive; this leg fills the missing putaway hop).
      // The bin is part of the key: a line split over two bins writes one row per bin.
      const idemKey = `bm:putaway:${inboundOrderId}:${src.productId}:line:${l.inbound_order_line_id}:task:${taskId}:to:${l.destination_location_id}:lot:${lotId ?? 'null'}`;
      await this.ledgerDedup.appendIfAbsent(tx, idemKey, {
        companyId,
        productId: src.productId,
        lotId,
        fromLocationId: src.locationId,
        toLocationId: l.destination_location_id,
        movementType: MovementType.putaway,
        quantity: qty,
        referenceType: 'inbound_order',
        referenceId: inboundOrderId,
        operatorId,
      });
    }
  }

  async applyPickRecord(
    tx: Prisma.TransactionClient,
    orderId: string,
    reservations: ReservationSnapshot[],
    body: Extract<TaskCompleteBody, { task_type: 'pick' }>,
  ): Promise<void> {
    await this.lockOutboundOrderRow(tx, orderId);
    await this.applyPickRecordCore(tx, orderId, reservations, body, { validateUom: true });
  }

  /**
   * Bulk quiet pick: caller already holds the outbound order row lock and built
   * `body` from reservation snapshots (allocation / FEFO) — skip re-lock + UOM join.
   */
  async applyPickRecordQuiet(
    tx: Prisma.TransactionClient,
    orderId: string,
    reservations: ReservationSnapshot[],
    body: Extract<TaskCompleteBody, { task_type: 'pick' }>,
  ): Promise<void> {
    await this.applyPickRecordCore(tx, orderId, reservations, body, { validateUom: false });
  }

  private async applyPickRecordCore(
    tx: Prisma.TransactionClient,
    orderId: string,
    reservations: ReservationSnapshot[],
    body: Extract<TaskCompleteBody, { task_type: 'pick' }>,
    opts: { validateUom: boolean },
  ): Promise<void> {
    this.assertPickCompletionMatchesReservations(reservations, body);

    let uomByLineId: Map<string, ProductUom> | null = null;
    if (opts.validateUom) {
      const lineUoms = await tx.outboundOrderLine.findMany({
        where: { outboundOrderId: orderId },
        select: { id: true, product: { select: { uom: true } } },
      });
      uomByLineId = new Map(lineUoms.map((row) => [row.id, row.product.uom]));
    }

    for (const grp of body.picks) {
      if (uomByLineId) {
        const uom = uomByLineId.get(grp.outbound_order_line_id);
        if (!uom) {
          throw new BadRequestException(`Unknown outbound line ${grp.outbound_order_line_id}.`);
        }
        for (const pl of grp.lines) {
          assertDiscreteUomPositiveIntegerDecimal(
            uom,
            new Prisma.Decimal(String(pl.quantity)),
            'Pick quantity',
          );
        }
      }
      const pickedTotal = grp.lines.reduce(
        (acc, p) => acc.plus(new Prisma.Decimal(String(p.quantity))),
        new Prisma.Decimal(0),
      );
      await tx.outboundOrderLine.update({
        where: { id: grp.outbound_order_line_id },
        data: {
          pickedQuantity: pickedTotal,
          status: 'done',
        },
      });
    }

    const order = await tx.outboundOrder.findUnique({
      where: { id: orderId },
      select: { requiresPacking: true },
    });

    const nextStatus =
      order?.requiresPacking === false ? 'waiting_for_shipping_method' : 'packing';
    await tx.outboundOrder.update({
      where: { id: orderId },
      data: { status: nextStatus },
    });
    await this.safeSyncOmsFromOutbound(tx, orderId);
  }

  async applyDispatchShip(
    tx: Prisma.TransactionClient,
    operatorId: string,
    taskId: string,
    outboundOrderId: string,
    companyId: string,
    reservations: ReservationSnapshot[],
    body: Extract<TaskCompleteBody, { task_type: 'dispatch' }>,
    opts?: { reship?: boolean },
  ): Promise<OrderNotificationTarget> {
    await this.lockOutboundOrderRow(tx, outboundOrderId);
    const order = await tx.outboundOrder.findUnique({
      where: { id: outboundOrderId },
      include: {
        lines: {
          include: {
            product: { select: { uom: true } },
          },
        },
      },
    });
    if (!order || order.companyId !== companyId) throw new BadRequestException('Outbound order invalid.');

    const reship = opts?.reship === true;
    const uniqueLocIds = [...new Set(reservations.map((r) => r.locationId))];
    const locRows = await tx.location.findMany({
      where: { id: { in: uniqueLocIds } },
      select: { id: true, status: true },
    });
    for (const lr of locRows) {
      assertLocationUsableForInventoryMove(lr.status);
    }

    for (const l of body.lines) {
      const line = order.lines.find((x) => x.id === l.outbound_order_line_id);
      if (!line) throw new BadRequestException(`Unknown outbound line ${l.outbound_order_line_id}`);
      const ship = new Prisma.Decimal(l.ship_qty);
      assertDiscreteUomPositiveIntegerDecimal(line.product.uom, ship, 'Ship quantity');
      if (!ship.equals(line.pickedQuantity)) {
        throw new BadRequestException(`Ship qty must match picked qty for line ${line.id}.`);
      }
    }

    const dispatchAttempt = await this.ledgerDedup.dispatchAttempt(tx, outboundOrderId);
    // D-138 (A2.3): a re-ship dispatch moves no stock (dispatch 1 already did; the return receipt and
    // its rollback cancelled each other out), so the loop sees no reservations.
    for (const r of reship ? [] : sortReservationSnapshotsForLocking(reservations)) {
      // FIN-0194 (D-096): key per dispatch attempt, checked before stock changes.
      const idemKey = dispatchKeyForAttempt(
        `bm:outbound:${outboundOrderId}:${r.productId}:task:${taskId}:line:${r.outboundOrderLineId}:loc:${r.locationId}:lot:${r.lotId ?? 'null'}:${r.quantity}`,
        dispatchAttempt,
      );
      if (await this.ledgerDedup.has(tx, idemKey)) continue;
      const meta = await this.stock.decrementShippedWithMeta(tx, {
        companyId: r.companyId,
        productId: r.productId,
        locationId: r.locationId,
        lotId: r.lotId,
        quantity: r.quantity,
      });
      await this.ledgerDedup.appendIfAbsent(tx, idemKey, {
        companyId: r.companyId,
        productId: r.productId,
        lotId: r.lotId,
        fromLocationId: r.locationId,
        toLocationId: null,
        movementType: MovementType.outbound_pick,
        quantity: new Prisma.Decimal(r.quantity),
        referenceType: 'outbound_order',
        referenceId: outboundOrderId,
        operatorId,
      });
    }

    if (!reship) {
      await tx.stockReservation.updateMany({
        where: { outboundOrderId, status: 'active' },
        data: { status: 'fulfilled' },
      });

      await tx.inboundSourceAllocation.updateMany({
        where: { outboundOrderId, status: 'allocated' },
        data: { status: 'fulfilled' },
      });
    }

    await tx.outboundOrder.update({
      where: { id: outboundOrderId },
      data: {
        allocationStatus: 'fulfilled',
        status: 'shipped',
        shippedAt: new Date(),
        carrier: body.carrier ?? order.carrier,
        trackingNumber: body.tracking ?? order.trackingNumber,
      },
    });
    await this.safeSyncOmsFromOutbound(tx, outboundOrderId, operatorId);

    return {
      companyId: order.companyId,
      orderId: outboundOrderId,
      orderNumber: order.orderNumber,
    };
  }

  async applyQcLines(
    tx: Prisma.TransactionClient,
    inboundOrderId: string,
    body: Extract<TaskCompleteBody, { task_type: 'qc' }>,
  ): Promise<void> {
    for (const row of body.lines) {
      const line = await tx.inboundOrderLine.findFirst({
        where: { id: row.inbound_order_line_id, inboundOrderId },
        include: { product: { select: { uom: true } } },
      });
      if (!line) throw new BadRequestException(`QC line not found: ${row.inbound_order_line_id}.`);
      const failed = new Prisma.Decimal(String(row.failed_qty));
      assertDiscreteUomNonNegativeIntegerDecimal(line.product.uom, failed, 'QC failed quantity');
      const status: InboundQcStatus =
        failed.greaterThan(0) ? InboundQcStatus.failed : InboundQcStatus.passed;
      await tx.inboundOrderLine.update({
        where: { id: line.id },
        data: { qcStatus: status },
      });
    }
  }

  async applyPackRecord(
    tx: Prisma.TransactionClient,
    outboundOrderId: string,
    body: Extract<TaskCompleteBody, { task_type: 'pack' }>,
  ): Promise<void> {
    for (const l of body.lines) {
      const line = await tx.outboundOrderLine.findFirst({
        where: { id: l.outbound_order_line_id, outboundOrderId },
        include: { product: { select: { uom: true } } },
      });
      if (!line) throw new BadRequestException(`Unknown line ${l.outbound_order_line_id}`);
      const packed = new Prisma.Decimal(l.packed_qty);
      assertDiscreteUomPositiveIntegerDecimal(line.product.uom, packed, 'Packed quantity');
      if (packed.greaterThan(line.pickedQuantity)) {
        throw new BadRequestException('Packed qty cannot exceed picked qty.');
      }
    }
    await tx.outboundOrder.update({
      where: { id: outboundOrderId },
      data: { status: 'waiting_for_shipping_method' },
    });
    await this.safeSyncOmsFromOutbound(tx, outboundOrderId);
  }

  /**
   * Worker/admin completion of shipping_details task.
   * Manual: may transition to ready_to_ship.
   * Carrier: only if a created carrier shipment already exists (Admin Send first).
   */
  async applyShippingDetailsTaskComplete(
    tx: Prisma.TransactionClient,
    outboundOrderId: string,
    body: Extract<TaskCompleteBody, { task_type: 'shipping_details' }>,
    actorUserId: string,
  ): Promise<void> {
    const order = await tx.outboundOrder.findUnique({
      where: { id: outboundOrderId },
      include: {
        carrierShipments: {
          where: { status: 'created' },
          take: 1,
        },
      },
    });
    if (!order) throw new BadRequestException('Outbound order not found.');
    if (order.status !== 'waiting_for_shipping_details') {
      throw new BadRequestException(
        `shipping_details complete requires waiting_for_shipping_details (current: ${order.status}).`,
      );
    }

    const data: Prisma.OutboundOrderUpdateInput = {};
    if (body.shippingReceiverLat !== undefined) {
      data.shippingReceiverLat =
        body.shippingReceiverLat == null ? null : body.shippingReceiverLat;
    }
    if (body.shippingReceiverLng !== undefined) {
      data.shippingReceiverLng =
        body.shippingReceiverLng == null ? null : body.shippingReceiverLng;
    }
    if (body.shippingPackageType !== undefined) {
      data.shippingPackageType = body.shippingPackageType;
    }
    if (body.shippingContents !== undefined) data.shippingContents = body.shippingContents;
    if (body.shippingDeliveryType !== undefined) {
      data.shippingDeliveryType = body.shippingDeliveryType;
    }
    if (body.shippingPickupType !== undefined) {
      data.shippingPickupType = body.shippingPickupType;
    }
    if (body.shippingPayer !== undefined) data.shippingPayer = body.shippingPayer;
    if (body.shippingWeightKg !== undefined) {
      data.shippingWeightKg =
        body.shippingWeightKg == null ? null : body.shippingWeightKg;
    }
    if (body.shippingPhoneCountry !== undefined) {
      data.shippingPhoneCountry = body.shippingPhoneCountry;
    }

    const isCarrier = order.shippingMethod === 'carrier';
    if (isCarrier && order.carrierShipments.length === 0) {
      throw new BadRequestException(
        'Carrier shipment must be sent by Admin before completing Shipping Details.',
      );
    }

    await tx.outboundOrder.update({
      where: { id: outboundOrderId },
      data: {
        ...data,
        status: 'ready_to_ship',
      },
    });
    await this.safeSyncOmsFromOutbound(tx, outboundOrderId, actorUserId);
  }

  /** Row lock on the outbound order for pick complete / dispatch ship (prevents concurrent order-line races). */
  private async lockOutboundOrderRow(tx: Prisma.TransactionClient, outboundOrderId: string): Promise<void> {
    await tx.$executeRaw(
      Prisma.sql`SELECT id FROM outbound_orders WHERE id = ${outboundOrderId}::uuid FOR UPDATE`,
    );
  }

  /**
   * Reservations are allocated FEFO/FIFO when pick starts. Completion must echo those slices exactly
   * so workers cannot pick arbitrary bins/lots ahead of system allocation order.
   */
  private assertPickCompletionMatchesReservations(
    reservations: ReservationSnapshot[],
    body: Extract<TaskCompleteBody, { task_type: 'pick' }>,
  ): void {
    const normLot = (v: string | null | undefined) =>
      v === undefined || v === null || v === '' ? null : v;

    const qtyEq = (a: string, b: string) => new Prisma.Decimal(a).equals(new Prisma.Decimal(b));

    const byLineId = new Map<string, ReservationSnapshot[]>();
    for (const r of reservations) {
      const cur = byLineId.get(r.outboundOrderLineId) ?? [];
      cur.push(r);
      byLineId.set(r.outboundOrderLineId, cur);
    }

    const expectedLineIds = new Set(byLineId.keys());
    const seenLineIds = new Set<string>();

    for (const grp of body.picks) {
      seenLineIds.add(grp.outbound_order_line_id);
      const reserved = byLineId.get(grp.outbound_order_line_id);
      if (!reserved?.length) {
        throw new BadRequestException(
          `Pick completion references unknown outbound line ${grp.outbound_order_line_id}.`,
        );
      }
      const remaining = [...reserved];
      for (const pl of grp.lines) {
        const idx = remaining.findIndex(
          (r) =>
            r.locationId === pl.location_id &&
            normLot(r.lotId) === normLot(pl.lot_id) &&
            qtyEq(r.quantity, String(pl.quantity)),
        );
        if (idx < 0) {
          throw new BadRequestException(
            `Pick completion must match reserved allocations (FEFO/FIFO). Offending outbound line ${grp.outbound_order_line_id}: each slice must match reservation location, lot, and quantity.`,
          );
        }
        remaining.splice(idx, 1);
      }
      if (remaining.length > 0) {
        throw new BadRequestException(
          `Incomplete pick for outbound line ${grp.outbound_order_line_id}: submit every reserved slice.`,
        );
      }
    }

    for (const lid of expectedLineIds) {
      if (!seenLineIds.has(lid)) {
        throw new BadRequestException(`Missing pick group for outbound line ${lid}.`);
      }
    }
  }

  /**
   * Older putaway tasks stored lot_id=null while receiving wrote stock under a concrete lot row.
   * Resolve the staged bucket by scanning current_stock so complete() matches receiving.
   */
  private async resolvePutawayLotFromStaging(
    tx: Prisma.TransactionClient,
    companyId: string,
    productId: string,
    stagingLocationId: string,
    qty: Prisma.Decimal,
  ): Promise<string | null> {
    const rows = await tx.currentStock.findMany({
      where: {
        companyId,
        productId,
        locationId: stagingLocationId,
        packageId: null,
        lotId: { not: null },
        quantityAvailable: { gt: 0 },
      },
      select: { lotId: true, quantityAvailable: true },
      orderBy: { quantityAvailable: 'desc' },
    });

    const covering = rows.find((r) =>
      new Prisma.Decimal(r.quantityAvailable.toString()).greaterThanOrEqualTo(qty),
    );
    return covering?.lotId ?? null;
  }

  private async refreshInboundOrderStatus(tx: Prisma.TransactionClient, orderId: string) {
    const order = await tx.inboundOrder.findUnique({
      where: { id: orderId },
      include: { lines: true },
    });
    if (!order) return;
    const anyReceived = order.lines.some((l) => l.receivedQuantity.greaterThan(0));
    if (!anyReceived) return;

    const allFullyReceived = order.lines.every((l) =>
      l.receivedQuantity.greaterThanOrEqualTo(l.expectedQuantity),
    );

    if (!['confirmed', 'in_progress', 'partially_received'].includes(order.status)) {
      return;
    }

    const next = allFullyReceived ? 'in_progress' : 'partially_received';

    if (next !== order.status) {
      await tx.inboundOrder.update({ where: { id: orderId }, data: { status: next } });
    }
  }
}
