import { BadRequestException, HttpStatus, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { DomainException, InvalidStateException } from '../../common/errors/domain-exceptions';
import { LedgerIdempotencyService } from '../inventory/ledger-idempotency.service';
import { StockHelpers } from '../inventory/stock.helpers';
import { findCompanyStockFefo, findWarehouseStockFefo } from '../warehouse-workflow/task-allocation.helper';
import { netTakenRows } from './oms-cancellation.rules';
import { ActiveReservation, PickedEditPlan, StockCandidate, planPickedEdit, planSentEdit } from './picked-line-edit.plan';

type Tx = Prisma.TransactionClient;

/** One slice of a completed pick task's reservation snapshot (warehouse-workflow ReservationSnapshot). */
type SnapshotEntry = {
  outboundOrderLineId: string;
  companyId: string;
  productId: string;
  locationId: string;
  warehouseId: string;
  lotId: string | null;
  quantity: string;
};

/** One instruction for the warehouse staff after a product change on a picked order. */
export interface PickedStockInstruction {
  action: 'take' | 'put_back';
  productId: string;
  sku: string;
  productName: string;
  quantity: string;
  location: string;
  lot: string | null;
  expiry: string | null;
}

export interface PickedEditLineInput {
  productId: string;
  qty: Prisma.Decimal;
  unitPrice: Prisma.Decimal | null;
  lineTotal: Prisma.Decimal | null;
  discount: Prisma.Decimal | null;
  specificLotId: string | null;
}

/**
 * Owner 2026-12-11, option A: products and quantities of an order that was already picked change by
 * moving its stock RESERVATION (picked stock leaves stock only at dispatch). The reservation lives in
 * the completed pick task's snapshot (what dispatch ships) and, when allocation on order create is on,
 * also in reservation rows; both are kept in step. Extra units are reserved
 * (the bin already used first, then oldest expiry); fewer units release reservations. The outbound
 * lines record the new picked quantity, so dispatch deducts exactly what is in the parcel. The staff
 * get "take from" / "put back to" instructions with location and lot.
 *
 * D-151 (owner 2026-12-20): staff edit products in any status, so two more moments are covered:
 *   - a pick is running: the same reservation move, on the open pick task (its lines and slices follow);
 *   - the order left the warehouse: only the difference moves real stock (`applySentInTx`).
 */
@Injectable()
export class OmsPickedLineEditService {
  constructor(
    private readonly stock: StockHelpers,
    @Optional() private readonly ledger?: LedgerIdempotencyService,
  ) {}

  /** Read-only: what would change and what the staff must do. Throws nothing for shortages. */
  async preview(tx: Tx, outboundOrderId: string, planned: PickedEditLineInput[], sent = false) {
    const { plan } = sent
      ? await this.buildSentPlan(tx, outboundOrderId, planned)
      : await this.buildPlan(tx, outboundOrderId, planned);
    return {
      instructions: await this.instructions(tx, plan),
      shortages: await this.shortageRows(tx, plan),
    };
  }

  /**
   * Applies the change inside the caller's transaction. A shortage throws 409 (product names) before
   * anything is written, so the caller's transaction rolls back cleanly.
   */
  async applyInTx(
    tx: Tx,
    outboundOrderId: string,
    planned: PickedEditLineInput[],
  ): Promise<{ instructions: PickedStockInstruction[]; changed: boolean }> {
    // Lock the outbound order row so a dispatch cannot run between the plan and the writes.
    await tx.$queryRaw`SELECT id FROM outbound_orders WHERE id = ${outboundOrderId}::uuid FOR UPDATE`;
    const { plan, order, snapshot, rows } = await this.buildPlan(tx, outboundOrderId, planned);
    await this.refuseShortage(tx, plan);
    const instructions = await this.instructions(tx, plan);

    // 1. Stock: release first, then reserve (fails cleanly if another order took the stock meanwhile).
    for (const r of plan.releases) {
      await this.stock.releaseReservedWithMeta(tx, {
        companyId: order.companyId,
        productId: r.productId,
        locationId: r.locationId,
        lotId: r.lotId,
        quantity: r.quantity.toString(),
      });
    }
    const takes = [...plan.takes].sort((a, b) =>
      `${a.productId}:${a.locationId}:${a.lotId ?? ''}`.localeCompare(`${b.productId}:${b.locationId}:${b.lotId ?? ''}`),
    );
    for (const t of takes) {
      await this.stock.incrementReservedWithMeta(tx, {
        companyId: order.companyId,
        productId: t.productId,
        locationId: t.locationId,
        lotId: t.lotId,
        quantity: t.quantity.toString(),
      });
    }

    // 2. Outbound lines: the requested and picked quantity become the new quantity.
    const keep = new Map(planned.map((p) => [p.productId, p]));
    const removed = order.lines.filter((l) => !keep.has(l.productId));
    if (removed.length) {
      await tx.outboundOrderLine.deleteMany({ where: { id: { in: removed.map((l) => l.id) } } });
    }
    const lineIdByProduct = new Map<string, string>();
    let lineNumber = 0;
    for (const p of planned) {
      lineNumber += 1;
      const data = {
        requestedQuantity: p.qty,
        // While the pick is running nothing is picked yet: completing the pick writes the quantity.
        ...(snapshot?.open ? {} : { pickedQuantity: p.qty }),
        unitPrice: p.unitPrice,
        lineTotal: p.lineTotal,
        discountAmount: p.discount,
        specificLotId: p.specificLotId,
        lineNumber,
      };
      const cur = order.lines.find((l) => l.productId === p.productId);
      if (cur) {
        await tx.outboundOrderLine.update({ where: { id: cur.id }, data });
        lineIdByProduct.set(p.productId, cur.id);
      } else {
        const created = await tx.outboundOrderLine.create({
          data: { outboundOrderId, productId: p.productId, status: snapshot?.open ? 'pending' : 'done', ...data },
          select: { id: true },
        });
        lineIdByProduct.set(p.productId, created.id);
      }
    }

    // 3. The completed pick task's snapshot is what dispatch ships: it must match the new lines.
    if (snapshot) {
      const entries = snapshot.entries.map((e) => ({ ...e }));
      for (const r of plan.releases) {
        const idx = Number(r.reservationId.slice('snap:'.length));
        entries[idx] = { ...entries[idx], quantity: r.remaining.toString() };
      }
      const whByLocation = await this.warehouseOfLocations(tx, takes.map((t) => t.locationId));
      for (const t of takes) {
        entries.push({
          outboundOrderLineId: lineIdByProduct.get(t.productId) ?? '',
          companyId: order.companyId,
          productId: t.productId,
          locationId: t.locationId,
          warehouseId: whByLocation.get(t.locationId) ?? snapshot.entries[0]?.warehouseId ?? '',
          lotId: t.lotId,
          quantity: t.quantity.toString(),
        });
      }
      await tx.warehouseTask.update({
        where: { id: snapshot.taskId },
        data: {
          executionState: {
            ...snapshot.state,
            reservations: entries.filter((e) => new Prisma.Decimal(e.quantity).greaterThan(0)),
          } as object as Prisma.InputJsonValue,
          // A running pick reads its lines from the task; the new version makes an open screen reload.
          ...(snapshot.open
            ? {
                lockVersion: { increment: 1 },
                payload: {
                  ...snapshot.payload,
                  lines: planned.map((p) => ({
                    outbound_order_line_id: lineIdByProduct.get(p.productId) ?? '',
                    requested_qty: p.qty.toString(),
                  })),
                } as object as Prisma.InputJsonValue,
              }
            : {}),
        },
      });
    }

    // 4. Reservation rows (allocation on order create): kept in step with the stock.
    const rowById = new Map(rows.map((r) => [r.id, r]));
    const rowLeft = new Map(rows.map((r) => [r.id, r.quantity]));
    for (const r of plan.releases) {
      // Snapshot mode: the matching row (same product, bin, lot); rows mode: the row itself.
      let rowId: string | undefined = rowById.has(r.reservationId) ? r.reservationId : undefined;
      if (!rowId) {
        rowId = rows.find(
          (x) =>
            x.productId === r.productId &&
            x.locationId === r.locationId &&
            (x.lotId ?? null) === (r.lotId ?? null) &&
            (rowLeft.get(x.id) ?? new Prisma.Decimal(0)).greaterThan(0),
        )?.id;
      }
      if (!rowId) continue;
      const left = Prisma.Decimal.max((rowLeft.get(rowId) ?? new Prisma.Decimal(0)).minus(r.quantity), 0);
      rowLeft.set(rowId, left);
      await tx.stockReservation.update({
        where: { id: rowId },
        data: left.lessThanOrEqualTo(0) ? { status: 'released' } : { quantity: left },
      });
    }
    if (rows.length || !snapshot) {
      for (const t of takes) {
        await tx.stockReservation.create({
          data: {
            companyId: order.companyId,
            productId: t.productId,
            locationId: t.locationId,
            lotId: t.lotId,
            outboundOrderId,
            outboundOrderLineId: lineIdByProduct.get(t.productId) ?? null,
            quantity: t.quantity,
            status: 'active',
          },
        });
      }
    }
    return { instructions, changed: plan.changes.length > 0 };
  }

  private async refuseShortage(tx: Tx, plan: PickedEditPlan): Promise<void> {
    if (!plan.shortages.length) return;
    const rows = await this.shortageRows(tx, plan);
    throw new DomainException(
      'INSUFFICIENT_STOCK',
      `Not enough stock to change the products: ${rows
        .map((r) => `${r.sku} - ${r.name} (needs ${r.missing} more, free ${r.available})`)
        .join('; ')}. Nothing was changed.`,
      HttpStatus.CONFLICT,
      rows,
    );
  }

  /** Units of this order that are out of stock now (dispatched, not put back), per bin and lot. */
  private async takenRows(tx: Tx, outboundOrderId: string) {
    const rows = await tx.inventoryLedger.findMany({
      where: {
        referenceType: 'outbound_order',
        referenceId: outboundOrderId,
        movementType: { in: ['outbound_pick', 'return_receive'] },
      },
      select: { movementType: true, productId: true, lotId: true, fromLocationId: true, toLocationId: true, quantity: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return netTakenRows(rows);
  }

  /** True when the order's units really are out of stock (a dispatch that was not undone). */
  async hasTakenStock(tx: Tx, outboundOrderId: string): Promise<boolean> {
    return (await this.takenRows(tx, outboundOrderId)).length > 0;
  }

  private async buildSentPlan(tx: Tx, outboundOrderId: string, planned: PickedEditLineInput[]) {
    const order = await tx.outboundOrder.findUniqueOrThrow({
      where: { id: outboundOrderId },
      select: { id: true, companyId: true, lines: { select: { id: true, productId: true, requestedQuantity: true } } },
    });
    const taken = await this.takenRows(tx, outboundOrderId);
    const before = new Map<string, Prisma.Decimal>();
    for (const l of order.lines) before.set(l.productId, (before.get(l.productId) ?? new Prisma.Decimal(0)).plus(l.requestedQuantity));
    const candidates = new Map<string, StockCandidate[]>();
    // An order whose dispatch never moved stock (no stock history) keeps moving none.
    if (taken.length) {
      const whs = await this.warehouseOfLocations(tx, taken.map((t) => t.locationId));
      const warehouseId = whs.get(taken[0].locationId) ?? null;
      for (const p of planned) {
        if (!p.qty.greaterThan(before.get(p.productId) ?? 0)) continue;
        const found = warehouseId
          ? await findWarehouseStockFefo(tx, order.companyId, warehouseId, p.productId, p.specificLotId)
          : await findCompanyStockFefo(tx, order.companyId, p.productId, p.specificLotId);
        candidates.set(
          p.productId,
          found.map((r) => ({ locationId: r.locationId, lotId: r.lotId, available: new Prisma.Decimal(r.quantityAvailable) })),
        );
      }
    }
    const plan = planSentEdit(
      order.lines.map((l) => ({ productId: l.productId, qty: l.requestedQuantity })),
      planned.map((p) => ({ productId: p.productId, qty: p.qty })),
      taken.map((t) => ({ productId: t.productId, locationId: t.locationId, lotId: t.lotId, quantity: new Prisma.Decimal(t.quantity) })),
      candidates,
    );
    return { plan, order };
  }

  /**
   * D-151: products of an order that already left the warehouse. Extra units leave stock (the bin used
   * before first, then oldest expiry), removed units go back to the bin and lot they came from, each with
   * a stock history row on this order. Only the difference moves. A shortage refuses the whole edit.
   */
  async applySentInTx(
    tx: Tx,
    outboundOrderId: string,
    planned: PickedEditLineInput[],
    p: { operatorId: string; editId: string },
  ): Promise<{ instructions: PickedStockInstruction[]; changed: boolean }> {
    if (!this.ledger) throw new InvalidStateException('Stock history is not available, so the products cannot be changed.');
    await tx.$queryRaw`SELECT id FROM outbound_orders WHERE id = ${outboundOrderId}::uuid FOR UPDATE`;
    const { plan, order } = await this.buildSentPlan(tx, outboundOrderId, planned);
    await this.refuseShortage(tx, plan);
    const instructions = await this.instructions(tx, plan);
    const moves = [
      ...plan.takes.map((t) => ({ ...t, out: true })),
      ...plan.releases.map((r) => ({ productId: r.productId, locationId: r.locationId, lotId: r.lotId, quantity: r.quantity, out: false })),
    ].sort((a, b) =>
      `${a.productId}:${a.locationId}:${a.lotId ?? ''}`.localeCompare(`${b.productId}:${b.locationId}:${b.lotId ?? ''}`),
    );
    const locations = new Map(
      (
        await tx.location.findMany({
          where: { id: { in: [...new Set(moves.map((m) => m.locationId))] } },
          select: { id: true, warehouseId: true, status: true, fullPath: true, name: true },
        })
      ).map((l) => [l.id, l]),
    );
    for (const m of moves) {
      const loc = locations.get(m.locationId);
      if (!loc || loc.status === 'blocked' || loc.status === 'archived') {
        throw new BadRequestException(
          `The location ${loc?.fullPath || loc?.name || ''} is suspended or archived, so its stock cannot be corrected. Activate it, then save again.`,
        );
      }
      const base = { companyId: order.companyId, productId: m.productId, locationId: m.locationId, lotId: m.lotId, quantity: m.quantity.toString() };
      if (m.out) await this.stock.decrementWithMeta(tx, base);
      else await this.stock.upsertPositiveWithMeta(tx, { ...base, warehouseId: loc.warehouseId });
      await this.ledger.appendIfAbsent(
        tx,
        `order-edit:${p.editId}:${m.out ? 'out' : 'back'}:${m.productId}:loc:${m.locationId}:lot:${m.lotId ?? 'null'}`,
        {
          companyId: order.companyId,
          productId: m.productId,
          lotId: m.lotId,
          ...(m.out ? { fromLocationId: m.locationId } : { toLocationId: m.locationId }),
          movementType: m.out ? 'outbound_pick' : 'return_receive',
          quantity: m.quantity,
          referenceType: 'outbound_order',
          referenceId: outboundOrderId,
          operatorId: p.operatorId,
          notes: 'Order edited after it left the warehouse (D-151)',
        },
      );
    }
    await this.writeOutboundLines(tx, outboundOrderId, planned, true);
    return { instructions, changed: moves.length > 0 };
  }

  /** A pick task that nobody started yet keeps its own copy of the lines: it follows the order. */
  async syncWaitingPickTasks(tx: Tx, outboundOrderId: string): Promise<void> {
    const tasks = await tx.warehouseTask.findMany({
      where: {
        taskType: 'pick',
        status: { in: ['pending', 'assigned'] },
        payload: { path: ['outbound_order_id'], equals: outboundOrderId },
      },
      select: { id: true, payload: true },
    });
    if (!tasks.length) return;
    const lines = await tx.outboundOrderLine.findMany({
      where: { outboundOrderId },
      orderBy: { lineNumber: 'asc' },
      select: { id: true, requestedQuantity: true },
    });
    for (const t of tasks) {
      await tx.warehouseTask.update({
        where: { id: t.id },
        data: {
          lockVersion: { increment: 1 },
          payload: {
            ...(t.payload as Record<string, unknown>),
            lines: lines.map((l) => ({ outbound_order_line_id: l.id, requested_qty: l.requestedQuantity.toString() })),
          } as object as Prisma.InputJsonValue,
        },
      });
    }
  }

  /** The warehouse copy of the order's lines, without touching stock or reservations. */
  async writeOutboundLines(tx: Tx, outboundOrderId: string, planned: PickedEditLineInput[], shipped: boolean): Promise<void> {
    const current = await tx.outboundOrderLine.findMany({ where: { outboundOrderId }, select: { id: true, productId: true } });
    const keep = new Set(planned.map((p) => p.productId));
    const removed = current.filter((l) => !keep.has(l.productId)).map((l) => l.id);
    if (removed.length) await tx.outboundOrderLine.deleteMany({ where: { id: { in: removed } } });
    let lineNumber = 0;
    for (const p of planned) {
      lineNumber += 1;
      const data = {
        requestedQuantity: p.qty,
        ...(shipped ? { pickedQuantity: p.qty } : {}),
        unitPrice: p.unitPrice,
        lineTotal: p.lineTotal,
        discountAmount: p.discount,
        specificLotId: p.specificLotId,
        lineNumber,
      };
      const cur = current.find((l) => l.productId === p.productId);
      if (cur) await tx.outboundOrderLine.update({ where: { id: cur.id }, data });
      else {
        await tx.outboundOrderLine.create({
          data: { outboundOrderId, productId: p.productId, ...(shipped ? { status: 'done' as const } : {}), ...data },
        });
      }
    }
  }

  private async warehouseOfLocations(tx: Tx, ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const locs = await tx.location.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, warehouseId: true },
    });
    return new Map(locs.map((l) => [l.id, l.warehouseId]));
  }

  /**
   * The completed pick task's reservation snapshot (what dispatch ships), or the one of the pick that is
   * running now (`open`). Null when the order has none (then the reservation rows are used).
   */
  private async loadPickSnapshot(tx: Tx, outboundOrderId: string) {
    const tasks = await tx.warehouseTask.findMany({
      where: {
        taskType: 'pick',
        status: { in: ['completed', 'in_progress', 'blocked', 'retry_pending'] },
        payload: { path: ['outbound_order_id'], equals: outboundOrderId },
      },
      select: { id: true, status: true, payload: true, executionState: true },
    });
    const live = tasks.filter((t) => {
      const e = t.executionState as { reservations?: unknown; consumed?: boolean; shipped?: boolean } | null;
      return !!e && Array.isArray(e.reservations) && e.reservations.length > 0 && !e.consumed && !e.shipped;
    });
    if (live.length > 1) {
      throw new InvalidStateException(
        'This order has more than one completed pick, so its products cannot be changed here. Ask a warehouse manager.',
      );
    }
    if (!live[0]) return null;
    const state = live[0].executionState as Record<string, unknown>;
    return {
      taskId: live[0].id,
      state,
      entries: state.reservations as SnapshotEntry[],
      open: !!live[0].status && live[0].status !== 'completed',
      payload: (live[0].payload ?? {}) as Record<string, unknown>,
    };
  }

  private async buildPlan(tx: Tx, outboundOrderId: string, planned: PickedEditLineInput[]) {
    const order = await tx.outboundOrder.findUniqueOrThrow({
      where: { id: outboundOrderId },
      select: {
        id: true,
        companyId: true,
        lines: { select: { id: true, productId: true, requestedQuantity: true, pickedQuantity: true } },
      },
    });
    const snapshot = await this.loadPickSnapshot(tx, outboundOrderId);
    const rows = await tx.stockReservation.findMany({
      where: { outboundOrderId, status: 'active' },
      select: {
        id: true,
        outboundOrderLineId: true,
        productId: true,
        locationId: true,
        lotId: true,
        quantity: true,
        createdAt: true,
        location: { select: { warehouseId: true } },
      },
    });
    // Extra units come from the warehouse the order was picked in (company-wide if unknown).
    const warehouseId = snapshot?.entries[0]?.warehouseId || rows[0]?.location.warehouseId || null;
    const current = order.lines.map((l) => ({
      lineId: l.id,
      productId: l.productId,
      // A picked line holds its picked quantity; fall back to the requested one.
      qty: l.pickedQuantity.greaterThan(0) ? l.pickedQuantity : l.requestedQuantity,
    }));
    const active: ActiveReservation[] = snapshot
      ? snapshot.entries.map((e, i) => ({
          id: `snap:${i}`,
          lineId: e.outboundOrderLineId || null,
          productId: e.productId,
          locationId: e.locationId,
          lotId: e.lotId ?? null,
          quantity: new Prisma.Decimal(e.quantity),
          // Later slices count as newer: they go back first.
          createdAt: new Date(i),
        }))
      : rows.map((r) => ({
          id: r.id,
          lineId: r.outboundOrderLineId,
          productId: r.productId,
          locationId: r.locationId,
          lotId: r.lotId,
          quantity: r.quantity,
          createdAt: r.createdAt,
        }));
    const before = new Map<string, Prisma.Decimal>();
    for (const c of current) before.set(c.productId, (before.get(c.productId) ?? new Prisma.Decimal(0)).plus(c.qty));
    const candidates = new Map<string, StockCandidate[]>();
    for (const p of planned) {
      if (!p.qty.greaterThan(before.get(p.productId) ?? 0)) continue;
      const found = warehouseId
        ? await findWarehouseStockFefo(tx, order.companyId, warehouseId, p.productId, p.specificLotId)
        : await findCompanyStockFefo(tx, order.companyId, p.productId, p.specificLotId);
      candidates.set(
        p.productId,
        found.map((r) => ({ locationId: r.locationId, lotId: r.lotId, available: new Prisma.Decimal(r.quantityAvailable) })),
      );
    }
    const plan = planPickedEdit(
      current,
      active,
      planned.map((p) => ({ productId: p.productId, qty: p.qty })),
      candidates,
    );
    return { plan, order, snapshot, rows };
  }

  private async labels(tx: Tx, plan: PickedEditPlan) {
    const productIds = [...new Set([...plan.takes, ...plan.releases, ...plan.shortages].map((x) => x.productId))];
    const locationIds = [...new Set([...plan.takes, ...plan.releases].map((x) => x.locationId))];
    const lotIds = [...new Set([...plan.takes, ...plan.releases].map((x) => x.lotId).filter((x): x is string => !!x))];
    const [products, locations, lots] = await Promise.all([
      productIds.length ? tx.product.findMany({ where: { id: { in: productIds } }, select: { id: true, sku: true, name: true } }) : [],
      locationIds.length ? tx.location.findMany({ where: { id: { in: locationIds } }, select: { id: true, fullPath: true, name: true } }) : [],
      lotIds.length ? tx.lot.findMany({ where: { id: { in: lotIds } }, select: { id: true, lotNumber: true, expiryDate: true } }) : [],
    ]);
    return {
      product: new Map(products.map((p) => [p.id, p])),
      location: new Map(locations.map((l) => [l.id, l.fullPath || l.name])),
      lot: new Map(lots.map((l) => [l.id, l])),
    };
  }

  private async instructions(tx: Tx, plan: PickedEditPlan): Promise<PickedStockInstruction[]> {
    if (!plan.takes.length && !plan.releases.length) return [];
    const L = await this.labels(tx, plan);
    const row = (action: 'take' | 'put_back', x: { productId: string; locationId: string; lotId: string | null; quantity: Prisma.Decimal }) => {
      const lot = x.lotId ? L.lot.get(x.lotId) : undefined;
      return {
        action,
        productId: x.productId,
        sku: L.product.get(x.productId)?.sku ?? '',
        productName: L.product.get(x.productId)?.name ?? '',
        quantity: x.quantity.toString(),
        location: L.location.get(x.locationId) ?? '',
        lot: lot?.lotNumber ?? null,
        expiry: lot?.expiryDate ? lot.expiryDate.toISOString().slice(0, 10) : null,
      };
    };
    return [...plan.takes.map((t) => row('take', t)), ...plan.releases.map((r) => row('put_back', r))];
  }

  private async shortageRows(tx: Tx, plan: PickedEditPlan) {
    if (!plan.shortages.length) return [];
    const L = await this.labels(tx, plan);
    return plan.shortages.map((s) => ({
      productId: s.productId,
      sku: L.product.get(s.productId)?.sku ?? s.productId,
      name: L.product.get(s.productId)?.name ?? '',
      missing: s.missing.toString(),
      available: s.available.toString(),
    }));
  }
}
