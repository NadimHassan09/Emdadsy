import { randomUUID } from 'node:crypto';

import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InboundOrderStatus, Prisma, StockStatus, WarehouseTaskStatus } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { PrismaService } from '../../common/prisma/prisma.service';
import { withTenantRls } from '../../common/prisma/tenant-rls';
import { assertProductOrderableForOrders } from '../../common/utils/assert-product-orderable';
import { assertCalendarDateNotBeforeToday } from '../../common/utils/order-planning-date';
import { LedgerIdempotencyService } from '../inventory/ledger-idempotency.service';
import { StockHelpers } from '../inventory/stock.helpers';
import { resolveOmsActorRole } from '../oms/oms-order-transitions';
import { ORDER_CHANGED_MESSAGE, warehouseOrderEditVersion } from '../oms/order-edit-version';
import {
  assertInboundAdminPlanComplete,
  normalizeExecutionMode,
  parseInboundExecutionPlan,
} from '../orders/execution-plan.util';
import { adminInboundListItem } from '../realtime/realtime-client.payload';
import { RealtimeService } from '../realtime/realtime.service';
import { EditInboundOrderDto } from './dto/edit-inbound-order.dto';
import { planReceivedDecrease, receivedPositions, resplitPutaway } from './inbound-received-edit.plan';
import { InboundService } from './inbound.service';

type Tx = Prisma.TransactionClient;
const INCLUDE = { lines: { orderBy: { lineNumber: 'asc' as const } } } satisfies Prisma.InboundOrderInclude;
type Order = Prisma.InboundOrderGetPayload<{ include: typeof INCLUDE }>;
type Placed = { locationId: string; lotId: string | null } | null;

/** What the window shows and edits: what was received once it was, else what is expected. */
const shownQty = (l: { receivedQuantity: Prisma.Decimal; expectedQuantity: Prisma.Decimal }) =>
  l.receivedQuantity.greaterThan(0) ? l.receivedQuantity : l.expectedQuantity;

const anyReceived = (o: { lines: Array<{ receivedQuantity: Prisma.Decimal }> }) =>
  o.lines.some((l) => l.receivedQuantity.greaterThan(0));

const PLAN_STATUSES: InboundOrderStatus[] = ['draft', 'pending_approval', 'confirmed', 'in_progress'];

/** The dock, the bins and who does the work can still be chosen. */
const planEditable = (o: { status: InboundOrderStatus; lines: Array<{ receivedQuantity: Prisma.Decimal }> }) =>
  PLAN_STATUSES.includes(o.status) && !anyReceived(o);

const versionOf = (o: {
  expectedArrivalDate: Date;
  notes: string | null;
  lines: Array<{ productId: string; receivedQuantity: Prisma.Decimal; expectedQuantity: Prisma.Decimal }>;
}) =>
  warehouseOrderEditVersion({
    date: o.expectedArrivalDate,
    notes: o.notes,
    lines: o.lines.map((l) => ({ productId: l.productId, quantity: shownQty(l) })),
  });

const snapshot = (o: Order) => ({
  expectedArrivalDate: o.expectedArrivalDate.toISOString().slice(0, 10),
  notes: o.notes,
  lines: o.lines.map((l) => ({ productId: l.productId, quantity: shownQty(l).toString() })),
});

/**
 * D-151 (owner 2026-12-20): staff edit an inbound order in any status, every field except the client.
 * Before receiving, only the order and its open work change. After receiving, stock follows by the
 * difference: extra units enter the bin the product is in, removed units leave it. Units that were
 * already used cannot be taken back, so such an edit is refused and says how many remain.
 */
@Injectable()
export class InboundOrderEditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inbound: InboundService,
    private readonly stock: StockHelpers,
    private readonly ledger: LedgerIdempotencyService,
    private readonly audit: AuditLogService,
    private readonly realtime: RealtimeService,
  ) {}

  async editContext(user: AuthPrincipal, id: string) {
    this.assertStaff(user);
    const order = await this.inbound.findById(id, user);
    return {
      orderId: order.id,
      editVersion: versionOf(order),
      planEditable: planEditable(order),
      // On the dock, waiting for putaway: the bins (and only they) can still be chosen.
      putawayEditable: planEditable(order) || (await withTenantRls(this.prisma, user, (tx) => this.putawayOpen(tx, order))),
      received: anyReceived(order),
    };
  }

  async edit(user: AuthPrincipal, id: string, dto: EditInboundOrderDto) {
    this.assertStaff(user);
    await this.inbound.findById(id, user); // exists and belongs to a company of this user
    await withTenantRls(this.prisma, user, async (tx) => {
      await tx.$queryRaw`SELECT id FROM inbound_orders WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await tx.inboundOrder.findUnique({ where: { id }, include: INCLUDE });
      if (!before) throw new NotFoundException('Inbound order not found.');
      if (dto.editVersion && dto.editVersion !== versionOf(before)) {
        throw new InvalidStateException(ORDER_CHANGED_MESSAGE);
      }
      const arrival = dto.expectedArrivalDate?.slice(0, 10);
      if (arrival && arrival !== before.expectedArrivalDate.toISOString().slice(0, 10)) {
        assertCalendarDateNotBeforeToday(arrival, 'Expected arrival date');
      }

      if (dto.lines) await this.applyLines(tx, user, before, dto.lines);
      await tx.inboundOrder.update({
        where: { id },
        data: {
          ...(arrival ? { expectedArrivalDate: new Date(arrival) } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes.trim() || null } : {}),
        },
      });
      await this.applyPlan(tx, before, dto);

      const after = await tx.inboundOrder.findUniqueOrThrow({ where: { id }, include: INCLUDE });
      await this.audit.logTx(
        tx,
        this.audit.fromPrincipal(user, {
          action: 'INBOUND_ORDER_EDITED',
          resourceType: 'inbound_order',
          resourceId: id,
          companyId: before.companyId,
          previousState: snapshot(before),
          newState: { ...snapshot(after), ...(dto.editNote?.trim() ? { reason: dto.editNote.trim() } : {}) },
        }),
      );
    });
    const updated = await this.inbound.findById(id, user);
    this.realtime.emitInboundOrderUpdated(updated.companyId, {
      orderId: updated.id,
      status: updated.status,
      reason: 'order_edited',
      listItem: adminInboundListItem(updated),
    });
    return updated;
  }

  private assertStaff(user: AuthPrincipal) {
    if (resolveOmsActorRole(user.role) === 'client') {
      throw new ForbiddenException('Only warehouse staff can edit an order here.');
    }
  }

  private async applyLines(
    tx: Tx,
    user: AuthPrincipal,
    order: Order,
    lines: NonNullable<EditInboundOrderDto['lines']>,
  ): Promise<void> {
    const ids = lines.map((l) => l.productId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('Each product can only appear once on the order.');
    }
    const products = await tx.product.findMany({
      where: { id: { in: [...ids, ...order.lines.map((l) => l.productId)] }, companyId: order.companyId },
      select: { id: true, sku: true, name: true, status: true, trackingType: true, uom: true },
    });
    const product = (productId: string) => {
      const p = products.find((x) => x.id === productId);
      if (!p) throw new BadRequestException('All line products must belong to the same company as the order.');
      return p;
    };
    const received = anyReceived(order);
    const editId = randomUUID();

    let lineNumber = 0;
    for (const l of lines) {
      lineNumber += 1;
      const p = product(l.productId);
      const cur = order.lines.find((x) => x.productId === l.productId);
      const qty = new Prisma.Decimal(l.quantity);
      if (cur && qty.equals(shownQty(cur))) {
        if (cur.lineNumber !== lineNumber) {
          await tx.inboundOrderLine.update({ where: { id: cur.id }, data: { lineNumber } });
        }
        continue;
      }
      this.inbound.assertLineQuantity(p.uom, l.quantity);
      if (!cur) assertProductOrderableForOrders(p.status);
      const lotNumber =
        cur?.expectedLotNumber ??
        (p.trackingType === 'lot' ? await this.inbound.allocateInboundExpectedLotNumber(p.id) : null);
      const lineId =
        cur?.id ??
        (
          await tx.inboundOrderLine.create({
            data: {
              inboundOrderId: order.id,
              productId: p.id,
              expectedQuantity: qty,
              expectedLotNumber: lotNumber,
              lineNumber,
            },
          })
        ).id;
      // A product that has not arrived yet only changes what is expected. On an order that was already
      // received, a product added now counts as received: it enters stock.
      const inStock = cur ? cur.receivedQuantity.greaterThan(0) : received;
      const placed = inStock
        ? await this.moveStock(tx, user, order, p, qty.minus(cur?.receivedQuantity ?? 0), lotNumber, editId)
        : null;
      await tx.inboundOrderLine.update({
        where: { id: lineId },
        data: {
          lineNumber,
          expectedQuantity: qty,
          ...(inStock ? { receivedQuantity: qty, discrepancyType: 'none' as const } : {}),
        },
      });
      await this.syncTasks(tx, order.id, { id: lineId, productId: p.id }, qty, placed);
    }

    for (const gone of order.lines.filter((l) => !ids.includes(l.productId))) {
      if (gone.receivedQuantity.greaterThan(0)) {
        await this.moveStock(tx, user, order, product(gone.productId), gone.receivedQuantity.negated(), null, editId);
      }
      await this.syncTasks(tx, order.id, { id: gone.id, productId: gone.productId }, null, null);
      await tx.inboundOrderLine.delete({ where: { id: gone.id } });
    }
  }

  /** Adds (+) or takes back (-) units of one product of a received order, with its stock history row. */
  private async moveStock(
    tx: Tx,
    user: AuthPrincipal,
    order: Order,
    product: { id: string; sku: string; name: string; trackingType: string },
    diff: Prisma.Decimal,
    lotNumber: string | null,
    editId: string,
  ): Promise<Placed> {
    if (diff.isZero()) return null;
    const history = await tx.inventoryLedger.findMany({
      where: { referenceType: 'inbound_order', referenceId: order.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { productId: true, fromLocationId: true, toLocationId: true, lotId: true, quantity: true },
    });
    const own = receivedPositions(history.filter((h) => h.productId === product.id));
    const base = { companyId: order.companyId, productId: product.id };
    const log = (m: { locationId: string; lotId: string | null; quantity: Prisma.Decimal }, out: boolean) =>
      this.ledger.appendIfAbsent(
        tx,
        `inbound-edit:${editId}:${out ? 'out' : 'in'}:${product.id}:${m.locationId}:${m.lotId ?? 'null'}`,
        {
          ...base,
          lotId: m.lotId,
          ...(out ? { fromLocationId: m.locationId } : { toLocationId: m.locationId }),
          movementType: out ? 'adjustment_negative' : 'inbound_receive',
          quantity: m.quantity,
          referenceType: 'inbound_order',
          referenceId: order.id,
          operatorId: user.id,
          notes: 'Inbound order edited after receiving (D-151)',
        },
      );

    if (diff.isNegative()) {
      // Older orders that were put away into several bins have a history row for the first bin only: the
      // rest still looks like it is on the dock. Those units are looked for in the planned bins.
      const planned = parseInboundExecutionPlan(order.executionPlan)?.lines.find((l) => l.productId === product.id);
      for (const s of planned?.putaway ?? []) {
        if (!own.some((p) => p.locationId === s.locationId)) {
          own.unshift({ locationId: s.locationId, lotId: own[0]?.lotId ?? null, quantity: new Prisma.Decimal(s.qty) });
        }
      }
      const rows = await tx.currentStock.findMany({
        where: { ...base, packageId: null, locationId: { in: own.map((p) => p.locationId) } },
        select: { locationId: true, lotId: true, quantityAvailable: true },
      });
      const { moves, missing } = planReceivedDecrease(
        own,
        (p) =>
          rows
            .filter((r) => r.locationId === p.locationId && r.lotId === p.lotId)
            .reduce((t, r) => t.plus(r.quantityAvailable), new Prisma.Decimal(0)),
        diff.negated(),
      );
      if (missing.greaterThan(0)) {
        throw new InvalidStateException(
          `${product.sku} - ${product.name}: only ${diff.negated().minus(missing).toString()} of the received units can still be taken back; the others were already used, moved or reserved. Nothing was changed.`,
        );
      }
      for (const m of moves) {
        await this.stock.decrementWithMeta(tx, {
          ...base,
          locationId: m.locationId,
          lotId: m.lotId,
          quantity: m.quantity.toString(),
        });
        await log(m, true);
      }
      return null;
    }

    // The bin this product is in; a product new to the order goes where the order's other units are.
    const last = own[own.length - 1];
    const locationId = (last ?? receivedPositions(history).pop())?.locationId;
    const location = locationId
      ? await tx.location.findUnique({
          where: { id: locationId },
          select: { id: true, warehouseId: true, status: true, fullPath: true },
        })
      : null;
    if (!location) {
      throw new InvalidStateException(
        'The location of the received units was not found, so the stock cannot be corrected.',
      );
    }
    if (location.status !== 'active') {
      throw new InvalidStateException(
        `The location ${location.fullPath} is not active, so the stock cannot be corrected. Activate it, then save again.`,
      );
    }
    let lotId = last?.lotId ?? null;
    if (!lotId && product.trackingType === 'lot') {
      if (!lotNumber) throw new BadRequestException(`${product.sku}: a lot number is needed.`);
      lotId = (
        await tx.lot.upsert({
          where: { productId_lotNumber: { productId: product.id, lotNumber } },
          create: { productId: product.id, lotNumber },
          update: {},
        })
      ).id;
    }
    await this.stock.upsertPositiveWithMeta(tx, {
      ...base,
      locationId: location.id,
      lotId,
      warehouseId: location.warehouseId,
      quantity: diff.toString(),
    });
    // Still on the receiving dock: not free for orders until it is put away, like the rest of the order.
    if (!last && (await this.openTasks(tx, order.id)).some((t) => t.taskType === 'putaway')) {
      await this.stock.setStockStatus(tx, {
        ...base,
        locationId: location.id,
        lotId,
        status: StockStatus.awaiting_putaway,
      });
    }
    await log({ locationId: location.id, lotId, quantity: diff }, false);
    return { locationId: location.id, lotId };
  }

  private async putawayOpen(tx: Tx, order: { id: string; executionMode: string | null }): Promise<boolean> {
    return (
      normalizeExecutionMode(order.executionMode) === 'admin' &&
      (await this.openTasks(tx, order.id)).some((t) => t.taskType === 'putaway')
    );
  }

  private openTasks(tx: Tx, orderId: string) {
    return tx.warehouseTask.findMany({
      where: {
        taskType: { in: ['receiving', 'putaway'] },
        status: {
          notIn: [WarehouseTaskStatus.completed, WarehouseTaskStatus.cancelled, WarehouseTaskStatus.failed],
        },
        workflowInstance: { referenceType: 'inbound_order', referenceId: orderId },
      },
      select: { id: true, taskType: true, payload: true },
    });
  }

  /** An open receiving or putaway task keeps its own list: it follows the line (`qty` null removes it). */
  private async syncTasks(
    tx: Tx,
    orderId: string,
    line: { id: string; productId: string },
    qty: Prisma.Decimal | null,
    placed: Placed,
  ): Promise<void> {
    for (const t of await this.openTasks(tx, orderId)) {
      const payload = t.payload as { lines?: Array<Record<string, unknown>> };
      const all = payload.lines ?? [];
      const mine = all.find((l) => l.inbound_order_line_id === line.id);
      const receiving = t.taskType === 'receiving';
      let lines = all;
      if (!qty) {
        if (mine) lines = all.filter((l) => l !== mine);
      } else if (mine) {
        const key = receiving ? 'expected_qty' : 'quantity';
        lines = all.map((l) => (l === mine ? { ...l, [key]: qty.toString() } : l));
      } else if (receiving && all.length) {
        lines = [
          ...all,
          {
            inbound_order_line_id: line.id,
            expected_qty: qty.toString(),
            staging_location_id: all[0].staging_location_id,
          },
        ];
      } else if (!receiving && placed) {
        lines = [
          ...all,
          {
            inbound_order_line_id: line.id,
            product_id: line.productId,
            quantity: qty.toString(),
            lot_id: placed.lotId,
            source_staging_location_id: placed.locationId,
          },
        ];
      }
      if (lines === all) continue;
      await tx.warehouseTask.update({
        where: { id: t.id },
        data: { lockVersion: { increment: 1 }, payload: { ...payload, lines } as object as Prisma.InputJsonValue },
      });
    }
  }

  /** The plan comes from the window while it can still be used; later its quantities follow the lines. */
  private async applyPlan(tx: Tx, before: Order, dto: EditInboundOrderDto): Promise<void> {
    const early = planEditable(before);
    const lines = await tx.inboundOrderLine.findMany({
      where: { inboundOrderId: before.id },
      orderBy: { lineNumber: 'asc' },
    });
    const mode = normalizeExecutionMode((early ? dto.executionMode : undefined) ?? before.executionMode);
    const sent = dto.executionPlan !== undefined && (early || (await this.putawayOpen(tx, before)));
    const saved = parseInboundExecutionPlan(before.executionPlan);
    const plan = sent ? parseInboundExecutionPlan(dto.executionPlan) : saved;
    if (sent && !plan) throw new BadRequestException('Invalid executionPlan.');
    if (plan) {
      if (!early && saved) {
        plan.warehouseId = saved.warehouseId;
        plan.receivingDockId = saved.receivingDockId;
      }
      const oldLines = plan.lines;
      const fallback = oldLines.flatMap((l) => l.putaway ?? [])[0]?.locationId;
      plan.lines = lines.map((l) => {
        const old =
          oldLines.find((x) => x.orderLineId === l.id) ?? oldLines.find((x) => x.productId === l.productId);
        const total = l.expectedQuantity.toNumber();
        const putaway = old?.putaway?.length
          ? old.putaway
          : fallback
            ? [{ locationId: fallback, qty: total }]
            : [];
        return {
          productId: l.productId,
          orderLineId: l.id,
          expectedQty: total,
          putaway: sent ? putaway : resplitPutaway(putaway, total),
        };
      });
      plan.planUpdatedAt = new Date().toISOString();
      if (sent && mode === 'admin') {
        assertInboundAdminPlanComplete(plan);
        await this.inbound.assertPutawayDestinationsUsable(plan);
      }
    }
    await tx.inboundOrder.update({
      where: { id: before.id },
      data: {
        executionMode: mode,
        ...(plan ? { executionPlan: plan as unknown as Prisma.InputJsonValue } : {}),
      },
    });
  }
}
