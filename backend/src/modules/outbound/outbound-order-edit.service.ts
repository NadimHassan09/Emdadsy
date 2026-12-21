import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { PrismaService } from '../../common/prisma/prisma.service';
import { withTenantRls } from '../../common/prisma/tenant-rls';
import { assertProductOrderableForOrders } from '../../common/utils/assert-product-orderable';
import { assertCalendarDateNotBeforeToday } from '../../common/utils/order-planning-date';
import { staffLineStage } from '../oms/oms-order-edit-rules';
import { resolveOmsActorRole } from '../oms/oms-order-transitions';
import {
  OmsPickedLineEditService,
  PickedEditLineInput,
  PickedStockInstruction,
} from '../oms/oms-picked-line-edit.service';
import { OrderAllocationService } from '../oms/order-allocation.service';
import { ORDER_CHANGED_MESSAGE, warehouseOrderEditVersion } from '../oms/order-edit-version';
import {
  assertOutboundAdminPlanComplete,
  normalizeExecutionMode,
  parseOutboundExecutionPlan,
} from '../orders/execution-plan.util';
import { adminOutboundListItem } from '../realtime/realtime-client.payload';
import { RealtimeService } from '../realtime/realtime.service';
import { pickActiveCarrierShipment } from '../shipping/shipping-lifecycle.util';
import { EditOutboundOrderDto } from './dto/edit-outbound-order.dto';
import { isOutboundConfirmable } from './outbound-confirm-lock.util';
import { OutboundService } from './outbound.service';

type Tx = Prisma.TransactionClient;
const INCLUDE = {
  lines: { orderBy: { lineNumber: 'asc' as const } },
  omsOrder: { select: { id: true } },
} satisfies Prisma.OutboundOrderInclude;
type Order = Prisma.OutboundOrderGetPayload<{ include: typeof INCLUDE }>;

const versionOf = (o: {
  requiredShipDate: Date;
  notes: string | null;
  destinationAddress: string;
  lines: Array<{ productId: string; requestedQuantity: Prisma.Decimal }>;
}) =>
  warehouseOrderEditVersion({
    date: o.requiredShipDate,
    notes: o.notes,
    destinationAddress: o.destinationAddress,
    lines: o.lines.map((l) => ({ productId: l.productId, quantity: l.requestedQuantity })),
  });

const linesKey = (rows: Array<{ productId: string; qty: Prisma.Decimal }>) =>
  rows
    .map((r) => `${r.productId}:${r.qty.toString()}`)
    .sort()
    .join('|');

const snapshot = (o: Order) => ({
  requiredShipDate: o.requiredShipDate.toISOString().slice(0, 10),
  destinationAddress: o.destinationAddress,
  notes: o.notes,
  requiresPacking: o.requiresPacking,
  lines: o.lines.map((l) => ({ productId: l.productId, quantity: l.requestedQuantity.toString() })),
});

/**
 * D-151 (owner 2026-12-20): staff edit an outbound order in any status, every field except the client.
 * The stock follows a product change by the difference, with the same rules as an OMS order
 * (`staffLineStage`). An outbound made from an OMS order is edited on that OMS order, so the two can
 * never disagree.
 */
@Injectable()
export class OutboundOrderEditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbound: OutboundService,
    private readonly audit: AuditLogService,
    private readonly realtime: RealtimeService,
    @Optional()
    @Inject(forwardRef(() => OmsPickedLineEditService))
    private readonly stockEdit?: OmsPickedLineEditService,
    @Optional()
    @Inject(forwardRef(() => OrderAllocationService))
    private readonly allocation?: OrderAllocationService,
  ) {}

  async editContext(user: AuthPrincipal, id: string) {
    this.assertStaff(user);
    const order = await this.outbound.findById(id, user);
    const shipment = pickActiveCarrierShipment(order.carrierShipments ?? []);
    return {
      orderId: order.id,
      omsOrderId: order.omsOrder?.id ?? null,
      editVersion: versionOf(order),
      planEditable: isOutboundConfirmable(order.status),
      carrier: shipment ? { name: shipment.providerCode ?? order.carrier ?? null } : null,
    };
  }

  async edit(user: AuthPrincipal, id: string, dto: EditOutboundOrderDto) {
    this.assertStaff(user);
    await this.outbound.findById(id, user); // exists and belongs to a company of this user
    let instructions: PickedStockInstruction[] = [];
    await withTenantRls(this.prisma, user, async (tx) => {
      await tx.$queryRaw`SELECT id FROM outbound_orders WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await tx.outboundOrder.findUnique({ where: { id }, include: INCLUDE });
      if (!before) throw new NotFoundException('Outbound order not found.');
      if (before.omsOrder) {
        throw new BadRequestException(
          'This outbound order belongs to an OMS order. Edit the OMS order; the outbound follows it.',
        );
      }
      if (dto.editVersion && dto.editVersion !== versionOf(before)) {
        throw new InvalidStateException(ORDER_CHANGED_MESSAGE);
      }
      const shipDate = dto.requiredShipDate?.slice(0, 10);
      if (shipDate && shipDate !== before.requiredShipDate.toISOString().slice(0, 10)) {
        assertCalendarDateNotBeforeToday(shipDate, 'Required ship date');
      }
      const early = isOutboundConfirmable(before.status);
      await tx.outboundOrder.update({
        where: { id },
        data: {
          ...(shipDate ? { requiredShipDate: new Date(shipDate) } : {}),
          ...(dto.destinationAddress !== undefined ? { destinationAddress: dto.destinationAddress.trim() } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes.trim() || null } : {}),
          ...(early && dto.requiresPacking !== undefined ? { requiresPacking: dto.requiresPacking } : {}),
        },
      });

      const planned = dto.lines ? await this.plannedLines(tx, before, dto.lines) : null;
      const linesChanged =
        !!planned &&
        linesKey(planned) !==
          linesKey(before.lines.map((l) => ({ productId: l.productId, qty: l.requestedQuantity })));
      if (linesChanged) {
        if (early) await this.editor().writeOutboundLines(tx, id, planned!, false);
        else instructions = await this.applyLines(tx, user, before, planned!);
      }
      const oldWarehouse = parseOutboundExecutionPlan(before.executionPlan)?.warehouseId;
      const warehouseId = await this.applyPlan(tx, before, dto, early);
      if (early && (linesChanged || warehouseId !== oldWarehouse)) {
        await this.reserveAgain(tx, user, before, warehouseId);
      }

      const after = await tx.outboundOrder.findUniqueOrThrow({ where: { id }, include: INCLUDE });
      await this.audit.logTx(
        tx,
        this.audit.fromPrincipal(user, {
          action: 'OUTBOUND_ORDER_EDITED',
          resourceType: 'outbound_order',
          resourceId: id,
          companyId: before.companyId,
          previousState: snapshot(before),
          newState: { ...snapshot(after), ...(dto.editNote?.trim() ? { reason: dto.editNote.trim() } : {}) },
        }),
      );
    });
    const updated = await this.outbound.findById(id, user);
    this.realtime.emitOutboundOrderUpdated(updated.companyId, {
      orderId: updated.id,
      status: updated.status,
      reason: 'order_edited',
      listItem: adminOutboundListItem(updated),
    });
    return { ...updated, ...(instructions.length ? { stockInstructions: instructions } : {}) };
  }

  private assertStaff(user: AuthPrincipal) {
    if (resolveOmsActorRole(user.role) === 'client') {
      throw new ForbiddenException('Only warehouse staff can edit an order here.');
    }
  }

  private editor(): OmsPickedLineEditService {
    if (!this.stockEdit) throw new InvalidStateException('The stock of this order cannot be corrected right now.');
    return this.stockEdit;
  }

  private async plannedLines(
    tx: Tx,
    order: Order,
    lines: NonNullable<EditOutboundOrderDto['lines']>,
  ): Promise<PickedEditLineInput[]> {
    const ids = lines.map((l) => l.productId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('Each product can only appear once on the order.');
    }
    const products = await tx.product.findMany({
      where: { id: { in: ids }, companyId: order.companyId },
      select: { id: true, sku: true, name: true, status: true, uom: true },
    });
    const returned = await tx.returnOrderLine.findMany({
      where: { returnOrder: { originalOutboundOrderId: order.id, status: { not: 'cancelled' } } },
      select: { productId: true, receivedQuantity: true },
    });
    for (const productId of new Set(returned.map((r) => r.productId))) {
      const back = returned
        .filter((r) => r.productId === productId)
        .reduce((t, r) => t.plus(r.receivedQuantity), new Prisma.Decimal(0));
      if (back.greaterThan(lines.find((l) => l.productId === productId)?.quantity ?? 0)) {
        throw new InvalidStateException(
          `The quantity cannot be lower than what was already returned (${back.toString()}).`,
        );
      }
    }
    return lines.map((l) => {
      const p = products.find((x) => x.id === l.productId);
      if (!p) throw new BadRequestException('All line products must belong to the same company as the order.');
      const cur = order.lines.find((x) => x.productId === l.productId);
      if (!cur) assertProductOrderableForOrders(p.status);
      this.outbound.assertLineQuantity(p.uom, l.quantity);
      const qty = new Prisma.Decimal(l.quantity);
      return {
        productId: l.productId,
        qty,
        unitPrice: cur?.unitPrice ?? null,
        lineTotal: cur?.unitPrice ? cur.unitPrice.mul(qty).minus(cur.discountAmount ?? 0) : null,
        discount: cur?.discountAmount ?? null,
        specificLotId: cur?.specificLotId ?? null,
      };
    });
  }

  private async applyLines(
    tx: Tx,
    user: AuthPrincipal,
    order: Order,
    planned: PickedEditLineInput[],
  ): Promise<PickedStockInstruction[]> {
    const editor = this.editor();
    const stage = staffLineStage({
      omsStatus: '', // no OMS order: the warehouse status alone decides
      outboundStatus: order.status,
      pickingStartedAt: order.pickingStartedAt,
      shippedAt: order.shippedAt,
      hasOutbound: true,
      hasTakenStock: order.shippedAt ? await editor.hasTakenStock(tx, order.id) : false,
    });
    if (stage === 'sent') {
      const res = await editor.applySentInTx(tx, order.id, planned, { operatorId: user.id, editId: randomUUID() });
      return res.instructions;
    }
    if (stage === 'reserved') {
      const res = await editor.applyInTx(tx, order.id, planned);
      await editor.syncWaitingPickTasks(tx, order.id);
      return res.instructions;
    }
    await editor.writeOutboundLines(tx, order.id, planned, false);
    if (stage === 'before_picking') {
      await this.reserveAgain(tx, user, order, parseOutboundExecutionPlan(order.executionPlan)?.warehouseId);
      await editor.syncWaitingPickTasks(tx, order.id);
    }
    return [];
  }

  /** Releases the order's reservation and makes it again for its lines as they are now. */
  private async reserveAgain(
    tx: Tx,
    user: AuthPrincipal,
    order: Order,
    warehouseId: string | null | undefined,
  ): Promise<void> {
    const reserves = !!this.allocation?.isEnabled();
    const base = { outboundOrderId: order.id, companyId: order.companyId, actorUserId: user.id };
    if (reserves) await this.allocation!.releaseAllocation(tx, base);
    const lines = await tx.outboundOrderLine.findMany({
      where: { outboundOrderId: order.id },
      include: { product: { select: { sku: true, name: true } } },
    });
    const free = await tx.currentStock.groupBy({
      by: ['productId'],
      where: { companyId: order.companyId, productId: { in: lines.map((l) => l.productId) }, status: 'available' },
      _sum: { quantityAvailable: true },
    });
    const short = lines.filter((l) =>
      l.requestedQuantity.greaterThan(free.find((f) => f.productId === l.productId)?._sum.quantityAvailable ?? 0),
    );
    if (short.length) {
      throw new InvalidStateException(
        `Not enough stock to change the products: ${short.map((l) => `${l.product.sku} - ${l.product.name}`).join('; ')}. Nothing was changed.`,
      );
    }
    if (!reserves) return;
    await this.allocation!.allocateOrder(tx, {
      ...base,
      warehouseId: warehouseId ?? undefined,
      previousStatus: order.status,
      lines: lines.map((l) => ({
        outboundOrderLineId: l.id,
        productId: l.productId,
        requestedQty: l.requestedQuantity,
        specificLotId: l.specificLotId,
      })),
    });
  }

  /** Before approval the plan comes from the window; later its quantities follow the lines. */
  private async applyPlan(
    tx: Tx,
    before: Order,
    dto: EditOutboundOrderDto,
    early: boolean,
  ): Promise<string | undefined> {
    const lines = await tx.outboundOrderLine.findMany({
      where: { outboundOrderId: before.id },
      orderBy: { lineNumber: 'asc' },
    });
    const mode = normalizeExecutionMode((early ? dto.executionMode : undefined) ?? before.executionMode);
    const sent = early && dto.executionPlan !== undefined;
    const plan = parseOutboundExecutionPlan(sent ? dto.executionPlan : before.executionPlan);
    if (sent && !plan) throw new BadRequestException('Invalid executionPlan.');
    if (plan) {
      if (early && dto.requiresPacking !== undefined) plan.requiresPacking = dto.requiresPacking;
      plan.lines = lines.map((l) => ({
        productId: l.productId,
        orderLineId: l.id,
        expectedQty: l.requestedQuantity.toNumber(),
      }));
      plan.planUpdatedAt = new Date().toISOString();
      if (sent && mode === 'admin') assertOutboundAdminPlanComplete(plan);
    }
    await tx.outboundOrder.update({
      where: { id: before.id },
      data: {
        executionMode: mode,
        ...(plan ? { executionPlan: plan as unknown as Prisma.InputJsonValue } : {}),
      },
    });
    return plan?.warehouseId;
  }
}
