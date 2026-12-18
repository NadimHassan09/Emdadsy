import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  LedgerRefType,
  MovementType,
  OmsOrderStatus,
  OmsReturnStatus,
  OutboundOrderStatus,
  Prisma,
  ProductTrackingType,
} from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { PrismaService } from '../../common/prisma/prisma.service';
import { withTenantRls } from '../../common/prisma/tenant-rls';
import {
  applyReturnAdjustmentInTx,
  markCodReturnedInTx,
  returnCoversWholeOrder,
  returnLinesValue,
} from '../cod/cod-lifecycle';
import { LedgerIdempotencyService } from '../inventory/ledger-idempotency.service';
import { StockHelpers } from '../inventory/stock.helpers';
import { NotificationsService } from '../notifications/notifications.service';
import { isOmsReturnEligibleStatus, omsStatusBeforeReturn } from '../oms/oms-return-eligibility';
import { RealtimeService } from '../realtime/realtime.service';
import {
  OPENS_RETURN_PENDING,
  orderCodeWhere,
  pickByCandidate,
  planQuickReturnLines,
  quickReturnLedgerKey,
  returnCodeWhere,
  samePlan,
  scanCodeCandidates,
} from './quick-return';
import { returnScanRejectMessageAr } from './return-scan-reject-ar';

export type ScanReturnResult = {
  ok: boolean;
  action: 'confirmed' | 'already_completed' | 'created_and_confirmed';
  returnId?: string;
  returnNumber?: string;
  orderNumber?: string;
  clientName?: string;
  message: string;
};

const ORDER_SELECT = {
  id: true,
  companyId: true,
  orderNumber: true,
  trackingNumber: true,
  clientReference: true,
  status: true,
  outboundOrderId: true,
  company: { select: { name: true } },
  lines: { select: { productId: true, requestedQuantity: true, unitPrice: true }, orderBy: { lineNumber: 'asc' as const } },
  omsReturns: {
    orderBy: { createdAt: 'desc' as const },
    select: {
      id: true,
      returnNumber: true,
      status: true,
      lines: { select: { productId: true, quantity: true } },
    },
  },
} satisfies Prisma.OmsOrderSelect;

const RETURN_SELECT = {
  id: true,
  companyId: true,
  omsOrderId: true,
  returnNumber: true,
  status: true,
  reason: true,
  notes: true,
  warehouseReturnId: true,
  lines: {
    orderBy: { lineNumber: 'asc' as const },
    select: {
      id: true,
      productId: true,
      quantity: true,
      unitPrice: true,
      lineTotal: true,
      lotId: true,
      damagedQuantity: true,
      damagedDisposition: true,
    },
  },
  omsOrder: { select: ORDER_SELECT },
} satisfies Prisma.OmsReturnSelect;

type ScanOrder = Prisma.OmsOrderGetPayload<{ select: typeof ORDER_SELECT }>;
type ScanReturn = Prisma.OmsReturnGetPayload<{ select: typeof RETURN_SELECT }>;

type ReturnLineIn = {
  productId: string;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal | null;
  lineTotal: Prisma.Decimal | null;
  lotId: string | null;
};

/** Thrown inside the transaction when a concurrent scan already received the whole order. */
class AlreadyReceived extends Error {}

const MSG = {
  emptyCode: 'الرجاء إدخال أو مسح رمز صالح.',
  notFound: (code: string) =>
    `لم يتم العثور على طلب أو مرتجع مطابق للرمز (${code}). تأكد من مسح QR بوليصة الشحن الصحيحة.`,
  alreadyReturn: 'المرتجع مكتمل ومستلم مسبقاً في المستودع.',
  alreadyOrder: 'تم استلام هذا الطلب وإرجاعه للمستودع مسبقاً.',
  allLinesBack: 'كامل بنود وكميات هذا الطلب تم إرجاعها مسبقاً.',
  closedReturn: (status: string) => `لا يمكن استلام هذا المرتجع لأنه ملغي أو مرفوض (الحالة: ${status}).`,
  confirmed: 'تم استلام وتأكيد المرتجع وإعادة البضاعة للمستودع بنجاح.',
  created: 'تم إنشاء المرتجع وتأكيد استلامه في المستودع بنجاح.',
  changed: 'تغيّر هذا الطلب أثناء المسح. امسح الرمز مرة أخرى.',
  warehouseUnfinished:
    'بدأ هذا المرتجع من شاشة مرتجعات المستودع ولم يكتمل. أكمله من صفحة المرتجع.',
  noWarehouse: 'لا يوجد مستودع نشط لاستلام المرتجع.',
};

/**
 * D-144: the quick (whole-order) return of the QR scan as ONE operation.
 *
 * It replaces the scan's old chain of screen actions (create → plan → approve → warehouse return
 * create/confirm/start receiving → receive each line → put away each line → complete), which made
 * 560-660 queries in 25-28 separate saves and could stop half-way. Here: a few reads to find the
 * order, then one transaction that creates (or takes) the return, puts every unit into the
 * warehouse's "Returns" location (the order page's "Confirm return receipt" rule), completes the
 * return and updates the order and its COD — all or nothing.
 */
@Injectable()
export class QuickReturnService {
  private readonly logger = new Logger(QuickReturnService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly companyAccess: CompanyAccessService,
    private readonly realtime: RealtimeService,
    private readonly stockHelpers: StockHelpers,
    private readonly ledger: LedgerIdempotencyService,
    @Optional()
    private readonly notifications?: NotificationsService,
  ) {}

  /**
   * @param finishWarehouseReturn completes a return that was started on the warehouse returns screen
   *   (it already has a warehouse return document); the old staged path stays the owner of those.
   */
  async receiveByScan(
    user: AuthPrincipal,
    rawCode: string,
    finishWarehouseReturn: (omsReturnId: string) => Promise<void>,
  ): Promise<ScanReturnResult> {
    if (user.role === 'client_admin' || user.role === 'client_staff') {
      throw new ForbiddenException('Warehouse return receipt can only be confirmed by warehouse staff.');
    }
    const candidates = scanCodeCandidates(rawCode);
    if (candidates.length === 0) throw new BadRequestException(MSG.emptyCode);

    // 1. A return number (or id).
    const returns = await this.prisma.omsReturn.findMany({
      where: returnCodeWhere(candidates),
      select: RETURN_SELECT,
      take: 5,
    });
    const ret = pickByCandidate(returns, candidates, (r) => [r.returnNumber, r.id]);
    if (ret) return this.receiveExisting(user, ret, finishWarehouseReturn);

    // 2. An order (number, id, client reference, tracking number), then outbound / carrier AWB.
    const order = await this.findOrder(candidates);
    if (!order) throw new NotFoundException(MSG.notFound(candidates[0]));
    this.companyAccess.validateResourceOwnership(user, order);

    const active = order.omsReturns.find(
      (r) => r.status === OmsReturnStatus.requested || r.status === OmsReturnStatus.approved,
    );
    if (active) {
      const full = await this.prisma.omsReturn.findUniqueOrThrow({ where: { id: active.id }, select: RETURN_SELECT });
      return this.receiveExisting(user, full, finishWarehouseReturn);
    }

    // What is still out: every ordered unit not on an open or completed return. A partial return
    // earlier leaves the rest to receive (the old scan wrongly called such an order "already returned").
    const plan = planQuickReturnLines(order.lines, this.existingLines(order));
    if (plan.length === 0) {
      await this.markReturnedIfNot(order);
      return order.omsReturns.length > 0
        ? this.result('already_completed', order, order.omsReturns[0], MSG.alreadyOrder)
        : this.result('already_completed', order, null, MSG.allLinesBack);
    }

    if (!isOmsReturnEligibleStatus(order.status)) {
      throw new BadRequestException(returnScanRejectMessageAr(order.status));
    }

    const lines = await this.withLots(order, plan);
    try {
      const created = await this.receive(user, order, { create: lines, reason: null });
      return this.result('created_and_confirmed', order, created, MSG.created);
    } catch (err) {
      if (!(err instanceof AlreadyReceived)) throw err;
      return this.result('already_completed', order, null, MSG.alreadyOrder);
    }
  }

  // ---------------------------------------------------------------------------------------------

  private async receiveExisting(
    user: AuthPrincipal,
    ret: ScanReturn,
    finishWarehouseReturn: (omsReturnId: string) => Promise<void>,
  ): Promise<ScanReturnResult> {
    this.companyAccess.validateResourceOwnership(user, ret);
    const order = ret.omsOrder;
    if (ret.status === OmsReturnStatus.completed) {
      return this.result('already_completed', order, ret, MSG.alreadyReturn);
    }
    if (ret.status === OmsReturnStatus.cancelled || ret.status === OmsReturnStatus.rejected) {
      throw new BadRequestException(MSG.closedReturn(ret.status));
    }

    // D-146: broken units typed when the return was created must stay out of stock; the receipt that
    // knows them (good units only, no bin and no ledger row for the broken ones) does this return.
    const hasBroken = ret.lines.some(
      (l) => l.damagedDisposition === 'broken' && l.damagedQuantity != null && l.damagedQuantity.gt(0),
    );
    if (ret.warehouseReturnId || hasBroken) {
      // Started on the warehouse returns screen: its stock moves through that document.
      await finishWarehouseReturn(ret.id);
      const after = await this.prisma.omsReturn.findUnique({ where: { id: ret.id }, select: { status: true } });
      if (after?.status !== OmsReturnStatus.completed) throw new InvalidStateException(MSG.warehouseUnfinished);
      return this.result('confirmed', order, ret, MSG.confirmed);
    }

    await this.receive(user, order, {
      existing: ret,
      lines: ret.lines.map((l) => ({
        productId: l.productId,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        lineTotal: l.lineTotal,
        lotId: l.lotId,
      })),
    });
    return this.result('confirmed', order, ret, MSG.confirmed);
  }

  /**
   * The one transaction. `create`: a new return with these lines. `existing`: an open return,
   * received with its own lines. Stock goes to the warehouse's "Returns" location.
   */
  private async receive(
    user: AuthPrincipal,
    order: ScanOrder,
    what:
      | { create: ReturnLineIn[]; reason: string | null }
      | { existing: ScanReturn; lines: ReturnLineIn[] },
  ): Promise<{ id: string; returnNumber: string }> {
    const target = await this.resolveTarget(order);
    const now = new Date();
    const creating = 'create' in what;
    const lines = creating ? what.create : what.lines;
    const otherReturnsCoverOrder =
      !creating &&
      returnCoversWholeOrder(
        order.lines,
        order.omsReturns
          .filter((r) => r.id !== what.existing.id && r.status === OmsReturnStatus.completed)
          .flatMap((r) => r.lines),
      );

    let partial = false;
    let orderStatusAfter: OmsOrderStatus = OmsOrderStatus.returned;

    const done = await withTenantRls(this.prisma, user, async (tx) => {
      // Serialise scans of the same parcel: the second one waits, then sees the first one's return.
      const locked = await tx.$queryRaw<Array<{ status: string }>>`
        SELECT status::text AS status FROM oms_orders WHERE id = ${order.id}::uuid FOR UPDATE`;
      const statusNow = (locked[0]?.status ?? order.status) as OmsOrderStatus;

      let row: { id: string; returnNumber: string };
      if (creating) {
        const current = await tx.omsReturnLine.findMany({
          where: { omsReturn: { omsOrderId: order.id } },
          select: { productId: true, quantity: true, omsReturn: { select: { status: true } } },
        });
        const replan = planQuickReturnLines(
          order.lines,
          current.map((l) => ({ productId: l.productId, quantity: l.quantity, status: l.omsReturn.status })),
        );
        const opened = current.some(
          (l) => l.omsReturn.status === OmsReturnStatus.requested || l.omsReturn.status === OmsReturnStatus.approved,
        );
        // A scan of the same parcel finished while this one waited: nothing is left to receive.
        if (!opened && replan.length === 0) throw new AlreadyReceived();
        if (opened || !samePlan(replan, lines)) throw new InvalidStateException(MSG.changed);

        row = await tx.omsReturn.create({
          data: {
            companyId: order.companyId,
            omsOrderId: order.id,
            status: OmsReturnStatus.completed,
            executionMode: 'admin',
            reason: what.reason,
            createdBy: user.id,
            approvedBy: user.id,
            approvedAt: now,
            completedAt: now,
            carrierReturnStage: 'warehouse_confirmed',
            warehouseConfirmedAt: now,
            warehouseConfirmedBy: user.id,
            lines: {
              create: lines.map((l, idx) => ({
                productId: l.productId,
                quantity: l.quantity,
                unitPrice: l.unitPrice ?? undefined,
                lineTotal: l.lineTotal ?? undefined,
                lotId: l.lotId,
                lineNumber: idx + 1,
                goodQuantity: l.quantity,
                damagedQuantity: new Prisma.Decimal(0),
              })),
            },
          },
          select: { id: true, returnNumber: true },
        });
      } else {
        const existing = what.existing;
        const claimed = await tx.omsReturn.updateMany({
          where: { id: existing.id, status: { in: [OmsReturnStatus.requested, OmsReturnStatus.approved] } },
          data: {
            status: OmsReturnStatus.completed,
            approvedBy: user.id,
            approvedAt: now,
            completedAt: now,
            carrierReturnStage: 'warehouse_confirmed',
            warehouseConfirmedAt: now,
            warehouseConfirmedBy: user.id,
            ...(otherReturnsCoverOrder
              ? {
                  notes:
                    (existing.notes ? existing.notes + '\n' : '') +
                    'Automatically resolved: Order was already fully received and restocked by prior completed return(s).',
                }
              : {}),
          },
        });
        if (claimed.count !== 1) throw new InvalidStateException(MSG.changed);
        if (!otherReturnsCoverOrder) {
          await tx.$executeRaw`
            UPDATE oms_return_lines SET good_quantity = quantity, damaged_quantity = 0, updated_at = now()
            WHERE oms_return_id = ${existing.id}::uuid`;
        }
        row = { id: existing.id, returnNumber: existing.returnNumber };
      }

      // Nothing to restock when earlier returns already brought the whole order back.
      if (otherReturnsCoverOrder) return row;

      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        await this.stockHelpers.upsertPositiveWithMeta(tx, {
          companyId: order.companyId,
          productId: l.productId,
          locationId: target.locationId,
          warehouseId: target.warehouseId,
          lotId: l.lotId,
          quantity: l.quantity.toString(),
        });
        await this.ledger.appendIfAbsent(tx, quickReturnLedgerKey(row.id, l.productId, i), {
          companyId: order.companyId,
          productId: l.productId,
          lotId: l.lotId,
          toLocationId: target.locationId,
          movementType: MovementType.return_receive,
          quantity: l.quantity,
          referenceType: LedgerRefType.return_order,
          referenceId: row.id,
          operatorId: user.id,
        });
      }

      const events: Prisma.OmsOrderEventCreateManyInput[] = [];
      if (creating) {
        events.push({
          omsOrderId: order.id,
          companyId: order.companyId,
          eventType: 'oms_return.created',
          createdBy: user.id,
          payload: { omsReturnId: row.id, returnNumber: row.returnNumber, source: 'scan' },
        });
      }
      if (OPENS_RETURN_PENDING.has(statusNow)) {
        // The step create() records, so a partial return can find the status to go back to.
        events.push({
          omsOrderId: order.id,
          companyId: order.companyId,
          eventType: 'oms.return_pending_receipt',
          createdBy: user.id,
          payload: { omsReturnId: row.id, previousStatus: statusNow },
        });
      }
      events.push({
        omsOrderId: order.id,
        companyId: order.companyId,
        eventType: 'return.warehouse_confirmed',
        createdBy: user.id,
        payload: {
          omsReturnId: row.id,
          returnNumber: row.returnNumber,
          restockedLocationId: target.locationId,
          linesCount: lines.length,
          source: 'scan',
          goodQuantity: lines.reduce((t, l) => t.add(l.quantity), new Prisma.Decimal(0)).toString(),
          damagedQuantity: '0',
        },
      });
      await tx.omsOrderEvent.createMany({ data: events });

      // FIN-0050 (same rule as the order page): only a return that brings back every ordered unit
      // marks the order and its COD returned; a partial one lowers the COD and restores the status.
      const completedLines = await tx.omsReturnLine.findMany({
        where: { omsReturn: { omsOrderId: order.id, status: OmsReturnStatus.completed } },
        select: { productId: true, quantity: true },
      });
      partial = !returnCoversWholeOrder(order.lines, completedLines);
      if (partial) {
        orderStatusAfter = await omsStatusBeforeReturn(tx, order.id);
        await tx.omsOrder.update({ where: { id: order.id }, data: { status: orderStatusAfter } });
        await applyReturnAdjustmentInTx(tx, {
          omsReturnId: row.id,
          omsOrderId: order.id,
          amount: returnLinesValue(lines),
          reason: (creating ? what.reason : what.existing.reason) || `Partial return ${row.returnNumber}`,
          actor: user,
        });
      } else {
        await tx.omsOrder.update({
          where: { id: order.id },
          data: { status: OmsOrderStatus.returned, returnedAt: now },
        });
        await markCodReturnedInTx(tx, { omsOrderId: order.id, actor: user, reason: 'warehouse_return_confirmed' });
        if (order.outboundOrderId) {
          await tx.outboundOrder.update({
            where: { id: order.outboundOrderId },
            data: { status: OutboundOrderStatus.returned, returnedAt: now },
          });
        }
      }
      return row;
    });

    // After the commit: one live update per record, one admin notification for a full return.
    this.realtime.emitOmsReturnEvent(order.companyId, {
      returnId: done.id,
      status: OmsReturnStatus.completed,
      event: 'return.warehouse_confirmed',
      omsOrderId: order.id,
    });
    if (!otherReturnsCoverOrder) {
      this.realtime.emitOmsOrderEvent(order.companyId, {
        orderId: order.id,
        status: orderStatusAfter,
        event: 'return.warehouse_confirmed',
      });
      if (!partial) {
        await this.notifications
          ?.notifyAdminsOmsReturned({
            companyName: order.company?.name,
            orderId: order.id,
            orderNumber: order.orderNumber,
          })
          .catch(() => undefined);
      }
    }
    this.logger.log(`Quick return ${done.returnNumber} received for order ${order.orderNumber} by user=${user.id}`);
    return done;
  }

  /** Order by code; then outbound order (tracking / number) and carrier AWB, like before. */
  private async findOrder(candidates: string[]): Promise<ScanOrder | null> {
    const orders = await this.prisma.omsOrder.findMany({ where: orderCodeWhere(candidates), select: ORDER_SELECT, take: 5 });
    const hit = pickByCandidate(orders, candidates, (o) => [o.id, o.orderNumber, o.trackingNumber, o.clientReference]);
    if (hit) return hit;

    const ci = (c: string) => ({ equals: c, mode: 'insensitive' as const });
    const outbound = await this.prisma.outboundOrder.findFirst({
      where: { omsOrder: { isNot: null }, OR: candidates.flatMap((c) => [{ trackingNumber: ci(c) }, { orderNumber: ci(c) }]) },
      select: { omsOrder: { select: ORDER_SELECT } },
    });
    if (outbound?.omsOrder) return outbound.omsOrder;

    const shipment = await this.prisma.carrierShipment.findFirst({
      where: { OR: candidates.flatMap((c) => [{ trackingNumber: ci(c) }, { externalAwb: ci(c) }]) },
      select: { outboundOrder: { select: { omsOrder: { select: ORDER_SELECT } } } },
    });
    return shipment?.outboundOrder?.omsOrder ?? null;
  }

  /** Lot of each lot-tracked product, from the outbound that shipped it (as create() does). */
  private async withLots(
    order: ScanOrder,
    plan: ReturnType<typeof planQuickReturnLines>,
  ): Promise<ReturnLineIn[]> {
    const products = await this.prisma.product.findMany({
      where: { id: { in: plan.map((p) => p.productId) } },
      select: { id: true, sku: true, trackingType: true },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    const out: ReturnLineIn[] = [];
    for (const p of plan) {
      const product = byId.get(p.productId);
      let lotId: string | null = null;
      if (product?.trackingType === ProductTrackingType.lot) {
        lotId = await this.lotFromOutbound(p.productId, order.outboundOrderId);
        if (!lotId) throw new BadRequestException(`Product ${product.sku} requires a lotId on the return line.`);
      }
      out.push({ ...p, lotId });
    }
    return out;
  }

  private async lotFromOutbound(productId: string, outboundOrderId: string | null): Promise<string | null> {
    if (!outboundOrderId) return null;
    const byLine = await this.prisma.outboundOrderLine.findFirst({
      where: { outboundOrderId, productId, specificLotId: { not: null } },
      select: { specificLotId: true },
    });
    if (byLine?.specificLotId) return byLine.specificLotId;
    const reservation = await this.prisma.stockReservation.findFirst({
      where: { outboundOrderId, productId, lotId: { not: null } },
      orderBy: { createdAt: 'desc' },
      select: { lotId: true },
    });
    if (reservation?.lotId) return reservation.lotId;
    const picked = await this.prisma.inventoryLedger.findFirst({
      where: {
        referenceType: LedgerRefType.outbound_order,
        referenceId: outboundOrderId,
        movementType: MovementType.outbound_pick,
        productId,
        lotId: { not: null },
      },
      orderBy: { createdAt: 'desc' },
      select: { lotId: true },
    });
    return picked?.lotId ?? null;
  }

  /**
   * Warehouse: the one the order was picked from (reservation, then the outbound plan), else the
   * first active warehouse. Location: its "Returns" location (created if missing, as the order
   * page does).
   */
  private async resolveTarget(order: ScanOrder): Promise<{ warehouseId: string; locationId: string }> {
    let warehouseId: string | null = null;
    if (order.outboundOrderId) {
      const [reservation, outbound] = await Promise.all([
        this.prisma.stockReservation.findFirst({
          where: { outboundOrderId: order.outboundOrderId },
          orderBy: { createdAt: 'desc' },
          select: { location: { select: { warehouseId: true } } },
        }),
        this.prisma.outboundOrder.findUnique({
          where: { id: order.outboundOrderId },
          select: { executionPlan: true },
        }),
      ]);
      const planWh = (outbound?.executionPlan as { warehouseId?: unknown } | null)?.warehouseId;
      warehouseId = reservation?.location.warehouseId ?? (typeof planWh === 'string' ? planWh : null);
    }
    if (!warehouseId) {
      const first = await this.prisma.warehouse.findFirst({ where: { status: 'active' }, select: { id: true } });
      warehouseId = first?.id ?? null;
    }
    if (!warehouseId) throw new BadRequestException(MSG.noWarehouse);

    const named = await this.prisma.location.findMany({
      where: { warehouseId, status: 'active', name: { contains: 'return', mode: 'insensitive' } },
      select: { id: true, name: true },
      take: 20,
    });
    // Good units never go to the damaged bin (M1-05 "Damaged returns"), even when no "Returns" exists.
    const exact =
      named.find((l) => l.name.trim().toLowerCase() === 'returns') ??
      named.find((l) => !/damag|scrap/i.test(l.name));
    if (exact) return { warehouseId, locationId: exact.id };

    const created = await this.prisma.location.create({
      data: {
        warehouseId,
        name: 'Returns',
        fullPath: 'Returns',
        barcode: `RET-${Date.now().toString().slice(-6)}`,
        type: 'quarantine',
        status: 'active',
      },
      select: { id: true },
    });
    return { warehouseId, locationId: created.id };
  }

  private existingLines(order: ScanOrder) {
    return order.omsReturns.flatMap((r) =>
      r.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, status: r.status })),
    );
  }

  /** Kept from the old scan: an order whose returns are all completed is shown as returned. */
  private async markReturnedIfNot(order: ScanOrder): Promise<void> {
    if (order.status === OmsOrderStatus.returned) return;
    await this.prisma.omsOrder.update({ where: { id: order.id }, data: { status: OmsOrderStatus.returned } });
    await this.notifications
      ?.notifyAdminsOmsReturned({ companyName: order.company?.name, orderId: order.id, orderNumber: order.orderNumber })
      .catch(() => undefined);
  }

  private result(
    action: ScanReturnResult['action'],
    order: ScanOrder,
    ret: { id: string; returnNumber: string } | null,
    message: string,
  ): ScanReturnResult {
    return {
      ok: true,
      action,
      returnId: ret?.id,
      returnNumber: ret?.returnNumber,
      orderNumber: order.orderNumber ?? '—',
      clientName: order.company?.name ?? '—',
      message,
    };
  }
}
