import { recordAutoDeliveredInTx } from './auto-delivered';
import {
  CodLockedError,
  applyReturnAdjustmentInTx,
  invalidateCodInTx,
  markCodReturnedInTx,
  reactivateCodInTx,
  rollBackReturnCodInTx,
  returnCoversWholeOrder,
  returnLinesValue,
} from '../cod/cod-lifecycle';
import { omsStatusBeforeReturn } from '../oms/oms-return-eligibility';
import { normalizeLegacyPostDispatchStatus } from '../oms/oms-order-transitions';
import { syncOutboundOnOmsTerminal } from '../oms/oms-outbound-terminal-sync';
import { randomUUID } from 'node:crypto';

import { BadRequestException, ForbiddenException, Injectable, Logger, Optional } from '@nestjs/common';
import {
  LedgerRefType,
  MovementType,
  OmsOrderStatus,
  OmsReturnStatus,
  OutboundOrderStatus,
  Prisma,
} from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { StockHelpers } from '../inventory/stock.helpers';
import { LedgerIdempotencyService } from '../inventory/ledger-idempotency.service';
import { CodRecordsService } from '../cod/cod-records.service';
import { ExpectedReturnHoldService } from '../inventory/expected-return-hold.service';
import {
  ADMIN_NOTIFICATION_TYPES,
  NotificationsService,
} from '../notifications/notifications.service';
import {
  assertLocationAllowedForDisposition,
  movementTypeForDisposition,
  stockStatusForDisposition,
} from '../returns/return-disposition.policy';
import { setReturnStockStatusInTx } from '../returns/return-stock-status';
import {
  RECEIPT_REMAINDER_MOVEMENTS,
  REMAINDER_DISPOSITION,
  planReturnReceipt,
  type ReceiptLineInput,
  type ReceiptRemainderChoice,
} from './return-receipt-plan';

/** M1-05 (D-134): the quarantine bin of damaged returned units, and the default scrap bin name. */
export const DAMAGED_RETURNS_LOCATION = 'Damaged returns';
export const SCRAP_LOCATION = 'Scrap';

@Injectable()
export class ShippingAutoReturnService {
  private readonly logger = new Logger(ShippingAutoReturnService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly stockHelpers: StockHelpers,
    private readonly ledger: LedgerIdempotencyService,
    private readonly codRecords: CodRecordsService,
    private readonly expectedReturnHold: ExpectedReturnHoldService,
    @Optional()
    private readonly notifications?: NotificationsService,
  ) {}

  private async resolveCompanyName(companyId: string | null | undefined): Promise<string | null> {
    if (!companyId) return null;
    const company = await this.prisma.company
      .findUnique({ where: { id: companyId }, select: { name: true } })
      .catch(() => null);
    return company?.name ?? null;
  }

  /**
   * Stage 1: Handles carrier/admin return event updates (return_created, returning_to_sender, returned_to_sender).
   * CRITICAL ARCHITECTURAL RULE:
   * Carrier webhooks and polling NEVER restock inventory or touch the ledger.
   * Creates or updates an OmsReturn draft and promotes OMS to return_pending_receipt.
   * Order status only becomes 'returned' after physical warehouse confirmation.
   */
  async processCarrierReturnEvent(params: {
    omsOrderId: string;
    awb: string;
    stage: 'return_created' | 'returning_to_sender' | 'returned_to_sender';
    reason?: string;
    originalStatus?: string;
    timestamp?: Date;
    principal?: AuthPrincipal;
  }): Promise<{
    success: boolean;
    returnId?: string;
    stage?: string;
    message?: string;
    expectedReturnHold?: { activated: boolean; state: string; totalQuantity: string };
  }> {
    const { omsOrderId, awb, stage, reason, originalStatus } = params;
    const eventTime = params.timestamp || new Date();

    this.logger.log(
      `Processing carrier return event: omsOrderId=${omsOrderId}, awb=${awb}, stage=${stage}, reason=${reason || ''}, originalStatus=${originalStatus || ''}`,
    );

    const order = await this.prisma.omsOrder.findUnique({
      where: { id: omsOrderId },
      include: {
        lines: true,
        outboundOrder: { select: { id: true, status: true, orderNumber: true } },
      },
    });

    if (!order) {
      this.logger.warn(`Carrier return event aborted: OMS order ${omsOrderId} not found.`);
      return { success: false, message: 'OMS order not found' };
    }

    // Check if a completed return already exists for this order
    const existingCompleted = await this.prisma.omsReturn.findFirst({
      where: {
        omsOrderId,
        status: OmsReturnStatus.completed,
      },
      select: { id: true, returnNumber: true },
    });

    if (existingCompleted && order.status === OmsOrderStatus.returned) {
      this.logger.log(
        `Order ${order.orderNumber} is already physically confirmed and returned (returnNumber=${existingCompleted.returnNumber}).`,
      );
      return { success: true, returnId: existingCompleted.id, stage, message: 'Already physically confirmed returned' };
    }

    // System principal or passed user principal for audit logging
    const adminUser = !params.principal
      ? await this.prisma.user.findFirst({
          where: { role: 'super_admin' },
          select: { id: true, email: true },
        })
      : null;
    const principal: AuthPrincipal = params.principal || {
      id: adminUser?.id || '00000000-0000-4000-8000-0000000000aa',
      companyId: order.companyId,
      role: 'super_admin',
      tenantScope: 'all',
      authorizedCompanyIds: [],
    };

    // Find any existing active return draft (requested or approved)
    let activeReturn = await this.prisma.omsReturn.findFirst({
      where: {
        omsOrderId,
        status: { in: [OmsReturnStatus.requested, OmsReturnStatus.approved] },
      },
      include: { lines: true },
    });

    if (activeReturn) {
      // Update existing return draft with current carrier return stage and metadata
      const dataToUpdate: Prisma.OmsReturnUpdateInput = {
        carrierReturnStage: stage,
        carrierOriginalStatus: originalStatus ?? activeReturn.carrierOriginalStatus,
        carrierAwb: awb || activeReturn.carrierAwb,
      };

      if (reason && !activeReturn.reason) {
        dataToUpdate.reason = reason;
      }

      if (stage === 'return_created') {
        if (!activeReturn.carrierReturnCreatedAt) dataToUpdate.carrierReturnCreatedAt = eventTime;
      } else if (stage === 'returning_to_sender') {
        if (!activeReturn.carrierReturnCreatedAt) dataToUpdate.carrierReturnCreatedAt = eventTime;
        if (!activeReturn.carrierReturningAt) dataToUpdate.carrierReturningAt = eventTime;
      } else if (stage === 'returned_to_sender') {
        if (!activeReturn.carrierReturnCreatedAt) dataToUpdate.carrierReturnCreatedAt = eventTime;
        if (!activeReturn.carrierReturningAt) dataToUpdate.carrierReturningAt = eventTime;
        if (!activeReturn.carrierReturnedAt) dataToUpdate.carrierReturnedAt = eventTime;
      }

      activeReturn = await this.prisma.omsReturn.update({
        where: { id: activeReturn.id },
        data: dataToUpdate,
        include: { lines: true },
      });
    } else {
      // Calculate returnable lines from order lines
      const activeReturnLines = await this.prisma.omsReturnLine.findMany({
        where: {
          omsReturn: {
            omsOrderId,
            status: { in: [OmsReturnStatus.requested, OmsReturnStatus.approved, OmsReturnStatus.completed] },
          },
        },
        select: { productId: true, quantity: true },
      });
      const alreadyReturnedMap = new Map<string, Prisma.Decimal>();
      for (const rl of activeReturnLines) {
        const cur = alreadyReturnedMap.get(rl.productId) ?? new Prisma.Decimal(0);
        alreadyReturnedMap.set(rl.productId, cur.add(rl.quantity));
      }

      const returnLinesToCreate: Array<{
        productId: string;
        quantity: number;
        unitPrice: Prisma.Decimal | null;
        lotId: string | null;
      }> = [];

      for (const ol of order.lines) {
        const already = alreadyReturnedMap.get(ol.productId) ?? new Prisma.Decimal(0);
        const remaining = Number(ol.requestedQuantity.sub(already));
        if (remaining > 0) {
          returnLinesToCreate.push({
            productId: ol.productId,
            quantity: remaining,
            unitPrice: ol.unitPrice,
            lotId: ol.specificLotId,
          });
        }
      }

      if (returnLinesToCreate.length === 0) {
        let allCovered = true;
        for (const ol of order.lines) {
          const already = alreadyReturnedMap.get(ol.productId) ?? new Prisma.Decimal(0);
          if (already.lessThan(ol.requestedQuantity)) {
            allCovered = false;
            break;
          }
        }
        if (allCovered) {
          // The order's items were already completely received & restocked in prior return(s).
          // Finalize the order status to returned.
          await this.prisma.$transaction(async (tx) => {
            await tx.omsOrder.update({
              where: { id: omsOrderId },
              data: {
                status: OmsOrderStatus.returned,
                returnedAt: new Date(),
              },
            });
            await syncOutboundOnOmsTerminal(tx, order.outboundOrderId, 'returned');
          });
          await this.prisma.omsOrderEvent.create({
            data: {
              omsOrderId,
              companyId: order.companyId,
              eventType: 'oms.returned',
              createdBy: principal.id,
              payload: { reason: 'all_ordered_qty_already_returned_via_prior_returns' },
            },
          });
          if (order.companyId) {
            this.realtime.emitOmsOrderEvent(order.companyId, {
              orderId: order.id,
              status: OmsOrderStatus.returned,
              event: 'oms.returned',
            });
          }
          await this.notifications
            ?.notifyAdminsOmsReturned({
              companyName: await this.resolveCompanyName(order.companyId),
              orderId: order.id,
              orderNumber: order.orderNumber,
            })
            .catch(() => undefined);
          return {
            success: true,
            stage,
            message: 'All order items were already received and restocked by prior returns.',
          };
        }

        // Otherwise fallback to remaining quantity
        for (const ol of order.lines) {
          returnLinesToCreate.push({
            productId: ol.productId,
            quantity: Number(ol.requestedQuantity),
            unitPrice: ol.unitPrice,
            lotId: ol.specificLotId,
          });
        }
      }

      // Resolve warehouse & default execution plan
      let warehouseId = (
        await this.prisma.stockReservation.findFirst({
          where: { outboundOrderId: order.outboundOrderId ?? undefined },
          orderBy: { createdAt: 'desc' },
          select: { location: { select: { warehouseId: true } } },
        })
      )?.location.warehouseId;

      if (!warehouseId && order.outboundOrderId) {
        const ob = await this.prisma.outboundOrder.findUnique({
          where: { id: order.outboundOrderId },
          select: { executionPlan: true },
        });
        if (
          ob?.executionPlan &&
          typeof ob.executionPlan === 'object' &&
          'warehouseId' in ob.executionPlan &&
          typeof (ob.executionPlan as any).warehouseId === 'string'
        ) {
          warehouseId = (ob.executionPlan as any).warehouseId;
        }
      }

      if (!warehouseId) {
        const firstWh = await this.prisma.warehouse.findFirst({
          where: { status: 'active' },
          select: { id: true },
        });
        warehouseId = firstWh?.id;
      }

      let receivingDock = warehouseId
        ? await this.prisma.location.findFirst({
            where: { warehouseId, type: 'input', status: 'active' },
            select: { id: true },
          })
        : null;
      if (!receivingDock && warehouseId) {
        receivingDock = await this.prisma.location.findFirst({
          where: {
            warehouseId,
            OR: [
              { name: { contains: 'استلام', mode: 'insensitive' } },
              { name: { contains: 'dock', mode: 'insensitive' } },
            ],
            status: 'active',
          },
          select: { id: true },
        });
      }

      let returnsLocation = warehouseId
        ? await this.prisma.location.findFirst({
            where: {
              warehouseId,
              name: { equals: 'Returns', mode: 'insensitive' },
              status: 'active',
            },
            select: { id: true },
          })
        : null;
      if (!returnsLocation && warehouseId) {
        returnsLocation = await this.prisma.location.findFirst({
          where: {
            warehouseId,
            name: { contains: 'return', mode: 'insensitive' },
            status: 'active',
          },
          select: { id: true },
        });
      }
      if (!returnsLocation && warehouseId) {
        returnsLocation = await this.prisma.location.findFirst({
          where: {
            warehouseId,
            type: 'internal',
            status: 'active',
          },
          select: { id: true },
        });
      }

      const defaultDockId = receivingDock?.id ?? returnsLocation?.id;
      const defaultPutawayId = returnsLocation?.id ?? receivingDock?.id;

      const defaultPlan =
        warehouseId && defaultDockId && defaultPutawayId
          ? {
              warehouseId,
              receivingDockId: defaultDockId,
              planUpdatedAt: new Date().toISOString(),
              lines: returnLinesToCreate.map((l) => ({
                productId: l.productId,
                expectedQty: l.quantity,
                putaway: [{ locationId: defaultPutawayId, qty: l.quantity }],
              })),
            }
          : undefined;

      const returnReason = reason || originalStatus || `Carrier Return (${awb})`;
      const returnNotes = `Automated return stage (${stage}) for AWB ${awb}. Awaiting physical warehouse receipt.`;

      activeReturn = await this.prisma.omsReturn.create({
        data: {
          companyId: order.companyId,
          omsOrderId: order.id,
          status: OmsReturnStatus.requested,
          executionMode: 'admin',
          reason: returnReason,
          notes: returnNotes,
          createdBy: principal.id,
          executionPlan: (defaultPlan as unknown as Prisma.InputJsonValue) ?? undefined,
          carrierReturnStage: stage,
          carrierOriginalStatus: originalStatus,
          carrierAwb: awb,
          carrierReturnCreatedAt: eventTime,
          carrierReturningAt: stage === 'returning_to_sender' || stage === 'returned_to_sender' ? eventTime : null,
          carrierReturnedAt: stage === 'returned_to_sender' ? eventTime : null,
          lines: {
            create: returnLinesToCreate.map((l, idx) => {
              const qty = new Prisma.Decimal(l.quantity);
              const lineTotal = l.unitPrice != null ? l.unitPrice.mul(qty) : null;
              return {
                productId: l.productId,
                quantity: qty,
                unitPrice: l.unitPrice ?? undefined,
                lineTotal: lineTotal ?? undefined,
                lotId: l.lotId,
                lineNumber: idx + 1,
              };
            }),
          },
        },
        include: { lines: true },
      });
    }

    // Provider/admin return opens a pending warehouse return only.
    // Never restock here — warehouse confirm owns returned + inventory.
    await this.promoteOrderToReturnPendingReceipt(order, principal.id);

    // Audit event log
    await this.prisma.omsOrderEvent.create({
      data: {
        omsOrderId: order.id,
        companyId: order.companyId,
        eventType: 'carrier.return_stage_updated',
        createdBy: principal.id,
        payload: {
          omsReturnId: activeReturn.id,
          returnNumber: activeReturn.returnNumber,
          stage,
          awb,
          reason,
          originalStatus,
        },
      },
    });

    // Realtime events
    if (order.companyId) {
      this.realtime.emitOmsOrderEvent(order.companyId, {
        orderId: omsOrderId,
        status: order.status,
        event: 'carrier.return_stage_updated',
      });
      this.realtime.emitOmsReturnEvent(order.companyId, {
        returnId: activeReturn.id,
        status: activeReturn.status,
        event: 'carrier.return_stage_updated',
        omsOrderId,
      });
    }

    this.logger.log(
      `Carrier return stage (${stage}) updated for order ${order.orderNumber} (returnNumber=${activeReturn.returnNumber}). No inventory modified.`,
    );

    // Path A: open return lines = Expected Return Hold (no current_stock write).
    const hold = await this.expectedReturnHold.activateHold(activeReturn.id);
    this.logger.log(
      `Expected return hold state=${hold.state} activated=${hold.activated} qty=${hold.totalQuantity} for return ${activeReturn.id}`,
    );

    return {
      success: true,
      returnId: activeReturn.id,
      stage,
      message: `Return stage updated to ${stage}. Awaiting warehouse physical confirmation.`,
      expectedReturnHold: hold,
    };
  }

  /**
   * Stage 2: Physical receipt confirmation at the warehouse dock.
   * ONLY this method restocks inventory and sets OmsOrder.status = 'returned'.
   * Can be triggered by warehouse staff or admin from UI.
   */
  async confirmWarehouseReturnReceipt(
    user: AuthPrincipal,
    omsReturnId: string,
    receivedLines?: Array<{ productId: string; quantity: number; locationId?: string; lotId?: string }>,
    targetLocationId?: string,
    /**
     * M1-05 (D-129, D-134): the good quantity per OMS return line typed in the receipt form. The
     * remainder of each line is posted to quarantine or scrap. Omitted = today's full receipt.
     */
    receipt?: ReceiptLineInput[],
  ): Promise<{ success: boolean; returnId?: string; message?: string }> {
    if (user.role === 'client_admin' || user.role === 'client_staff') {
      throw new ForbiddenException(
        'Warehouse return receipt can only be confirmed by warehouse staff.',
      );
    }
    if (receipt?.length && receivedLines?.length) {
      throw new BadRequestException('Give either the received lines or the receipt form, not both.');
    }

    this.logger.log(`Confirming physical warehouse return receipt for returnId=${omsReturnId} by user=${user.id}`);

    const omsReturn = await this.prisma.omsReturn.findUnique({
      where: { id: omsReturnId },
      include: {
        lines: { include: { product: { select: { uom: true } } }, orderBy: { lineNumber: 'asc' } },
        omsOrder: {
          include: {
            lines: true,
            outboundOrder: { select: { id: true, status: true, orderNumber: true } },
          },
        },
      },
    });

    if (!omsReturn) {
      return { success: false, message: 'Return order not found.' };
    }

    if (omsReturn.status === OmsReturnStatus.completed) {
      return { success: true, returnId: omsReturn.id, message: 'Return already completed.' };
    }

    if (omsReturn.status === OmsReturnStatus.cancelled) {
      return { success: false, message: 'Cannot confirm a cancelled return.' };
    }

    if (omsReturn.status === OmsReturnStatus.rejected) {
      return { success: false, message: 'Cannot confirm a rejected return.' };
    }

    // Expected hold must still be active; never convert twice / after release.
    const convertible = await this.expectedReturnHold.assertConvertible(omsReturn.id);
    if (!convertible.ok) {
      return {
        success: convertible.state === 'converted',
        returnId: omsReturn.id,
        message: convertible.reason,
      };
    }

    const order = omsReturn.omsOrder;
    if (!order) {
      return { success: false, message: 'Linked OMS order not found.' };
    }

    // M1-05 (D-134): validated before anything is written, so a refused form changes nothing.
    const plan = planReturnReceipt(
      omsReturn.lines.map((l) => ({
        id: l.id,
        productId: l.productId,
        lotId: l.lotId,
        quantity: l.quantity,
        uom: l.product?.uom ?? null,
      })),
      receivedLines?.length ? undefined : receipt,
    );
    const usesForm = !receivedLines?.length && !!receipt?.length;

    // Resolve warehouse ID
    let warehouseId: string | null = null;
    if (order.outboundOrderId) {
      const reservation = await this.prisma.stockReservation.findFirst({
        where: { outboundOrderId: order.outboundOrderId },
        orderBy: { createdAt: 'desc' },
        select: { location: { select: { warehouseId: true } } },
      });
      warehouseId = reservation?.location.warehouseId ?? null;
    }

    if (!warehouseId) {
      const defaultWh = await this.prisma.warehouse.findFirst({
        where: { status: 'active' },
        select: { id: true },
      });
      warehouseId = defaultWh?.id ?? null;
    }

    if (!warehouseId) {
      return { success: false, message: 'Cannot resolve warehouse for return.' };
    }

    // Resolve destination Returns location
    let returnLocId = targetLocationId;
    if (!returnLocId) {
      const existingLoc = await this.prisma.location.findFirst({
        where: {
          warehouseId,
          name: { equals: 'Returns', mode: 'insensitive' },
          status: 'active',
        },
        select: { id: true },
      });

      if (existingLoc) {
        returnLocId = existingLoc.id;
      } else {
        const barcode = `RET-${Date.now().toString().slice(-6)}`;
        const createdLoc = await this.prisma.location.create({
          data: {
            warehouseId,
            name: 'Returns',
            fullPath: 'Returns',
            barcode,
            type: 'quarantine',
            status: 'active',
          },
          select: { id: true },
        });
        returnLocId = createdLoc.id;
      }
    }

    const linesToRestock = receivedLines && receivedLines.length > 0
      ? receivedLines
      : usesForm
        ? plan
            .filter((p) => p.good.gt(0))
            .map((p) => ({
              productId: p.productId,
              quantity: Number(p.good),
              lotId: p.lotId ?? undefined,
              locationId: returnLocId,
            }))
        : omsReturn.lines.map((l) => ({
            productId: l.productId,
            quantity: Number(l.quantity),
            lotId: l.lotId ?? undefined,
            locationId: returnLocId,
          }));

    // M1-05 (D-134): where each damaged remainder goes, resolved (and checked against the disposition
    // policy) before the transaction, like the Returns location above.
    const remainders = plan.filter((p) => p.remainderDisposition && p.remainder.gt(0));
    const remainderLocation = new Map<ReceiptRemainderChoice, string>();
    for (const choice of new Set(remainders.map((r) => r.remainderDisposition!))) {
      remainderLocation.set(choice, await this.resolveRemainderLocation(warehouseId, choice));
    }

    const now = new Date();
    let partial = false;
    let orderStatusAfter: OmsOrderStatus = OmsOrderStatus.returned;

    // Execute atomic restock transaction
    await this.prisma.$transaction(async (tx) => {
      // 1. Restock current_stock and append ledger entries
      for (let i = 0; i < linesToRestock.length; i++) {
        const line = linesToRestock[i];
        const targetLoc = line.locationId || returnLocId!;

        await this.stockHelpers.upsertPositiveWithMeta(tx, {
          companyId: order.companyId,
          productId: line.productId,
          locationId: targetLoc,
          warehouseId,
          lotId: line.lotId ?? null,
          quantity: line.quantity,
        });

        const idemKey = `return:warehouse_confirm:${omsReturn.id}:line:${line.productId}:${i}:post`;
        await this.ledger.appendIfAbsent(tx, idemKey, {
          companyId: order.companyId,
          productId: line.productId,
          lotId: line.lotId ?? null,
          toLocationId: targetLoc,
          movementType: MovementType.return_receive,
          quantity: new Prisma.Decimal(line.quantity),
          referenceType: LedgerRefType.return_order,
          referenceId: omsReturn.id,
          operatorId: user.id,
        });
      }

      // 1b. M1-05 (D-134): the damaged remainder, posted with the existing damaged dispositions
      // (quarantine = damaged: qc_quarantine; scrap: scrap), so stock and the ledger add up to the
      // expected quantity. Nothing is dropped.
      for (let i = 0; i < remainders.length; i++) {
        const r = remainders[i];
        const disposition = REMAINDER_DISPOSITION[r.remainderDisposition!];
        const locationId = remainderLocation.get(r.remainderDisposition!)!;
        await this.stockHelpers.upsertPositiveWithMeta(tx, {
          companyId: order.companyId,
          productId: r.productId,
          locationId,
          warehouseId,
          lotId: r.lotId ?? null,
          quantity: r.remainder.toString(),
        });
        await setReturnStockStatusInTx(tx, {
          companyId: order.companyId,
          productId: r.productId,
          locationId,
          lotId: r.lotId ?? null,
          status: stockStatusForDisposition(disposition),
        });
        await this.ledger.appendIfAbsent(
          tx,
          `return:warehouse_confirm:${omsReturn.id}:line:${r.lineId}:${i}:remainder`,
          {
            companyId: order.companyId,
            productId: r.productId,
            lotId: r.lotId ?? null,
            toLocationId: locationId,
            movementType: movementTypeForDisposition(disposition),
            quantity: r.remainder,
            referenceType: LedgerRefType.return_order,
            referenceId: omsReturn.id,
            operatorId: user.id,
          },
        );
      }

      // 1c. M1-05 (D-134): what came back, per line (the client sees the two quantities only).
      if (!receivedLines?.length) {
        for (const p of plan) {
          await tx.omsReturnLine.update({
            where: { id: p.lineId },
            data: {
              goodQuantity: p.good,
              damagedQuantity: p.remainder,
              damagedDisposition: p.remainderDisposition,
            },
          });
        }
      }

      // 2. Mark OmsReturn completed with warehouse confirmation metadata
      await tx.omsReturn.update({
        where: { id: omsReturn.id },
        data: {
          status: OmsReturnStatus.completed,
          carrierReturnStage: 'warehouse_confirmed',
          warehouseConfirmedAt: now,
          warehouseConfirmedBy: user.id,
          completedAt: now,
        },
      });

      // 3. FIN-0050: a partial return lowers the COD by the returned lines and the order goes back to
      // its status before the return (Delivered → "Partially delivered" badge). Only a return that
      // brings back every ordered unit marks the order and its COD returned. Same transaction (FIN-0046).
      const completedLines = await tx.omsReturnLine.findMany({
        where: { omsReturn: { omsOrderId: order.id, status: OmsReturnStatus.completed } },
        select: { productId: true, quantity: true },
      });
      partial = !returnCoversWholeOrder(order.lines, completedLines);
      if (partial) {
        orderStatusAfter = await omsStatusBeforeReturn(tx, order.id);
        await tx.omsOrder.update({ where: { id: order.id }, data: { status: orderStatusAfter } });
        await applyReturnAdjustmentInTx(tx, {
          omsReturnId: omsReturn.id,
          omsOrderId: order.id,
          amount: returnLinesValue(omsReturn.lines),
          reason: omsReturn.reason || `Partial return ${omsReturn.returnNumber}`,
          actor: user,
        });
      } else {
        await tx.omsOrder.update({
          where: { id: order.id },
          data: {
            status: OmsOrderStatus.returned,
            returnedAt: now,
          },
        });
        await markCodReturnedInTx(tx, { omsOrderId: order.id, actor: user, reason: 'warehouse_return_confirmed' });
      }

      // 4. Mark Outbound Order returned if linked (full return only)
      if (!partial && order.outboundOrder?.id) {
        await tx.outboundOrder.update({
          where: { id: order.outboundOrder.id },
          data: {
            status: OutboundOrderStatus.returned,
            returnedAt: now,
          },
        });
      }

      // 5. Audit log
      await tx.omsOrderEvent.create({
        data: {
          omsOrderId: order.id,
          companyId: order.companyId,
          eventType: 'return.warehouse_confirmed',
          createdBy: user.id,
          payload: {
            omsReturnId: omsReturn.id,
            returnNumber: omsReturn.returnNumber,
            restockedLocationId: returnLocId,
            linesCount: linesToRestock.length,
            partial,
            // M1-05 (D-134): totals of the receipt form (good back to stock, damaged to quarantine/scrap).
            goodQuantity: plan.reduce((t, p) => t.add(p.good), new Prisma.Decimal(0)).toString(),
            damagedQuantity: plan.reduce((t, p) => t.add(p.remainder), new Prisma.Decimal(0)).toString(),
          },
        },
      });
    });


    // 7. Realtime events
    if (order.companyId) {
      this.realtime.emitOmsOrderEvent(order.companyId, {
        orderId: order.id,
        status: orderStatusAfter,
        event: 'return.warehouse_confirmed',
      });
      this.realtime.emitOmsReturnEvent(order.companyId, {
        returnId: omsReturn.id,
        status: 'completed',
        event: 'return.warehouse_confirmed',
        omsOrderId: order.id,
      });
    }

    if (!partial && orderStatusAfter === OmsOrderStatus.returned) {
      await this.notifications
        ?.notifyAdminsOmsReturned({
          companyName: await this.resolveCompanyName(order.companyId),
          orderId: order.id,
          orderNumber: order.orderNumber,
        })
        .catch(() => undefined);
    }

    this.logger.log(
      `Warehouse return receipt successfully confirmed for order ${order.orderNumber} (returnNumber=${omsReturn.returnNumber}).`,
    );

    const damaged = remainders.reduce((t, r) => t.add(r.remainder), new Prisma.Decimal(0));
    return {
      success: true,
      returnId: omsReturn.id,
      message: damaged.gt(0)
        ? `Return ${omsReturn.returnNumber} confirmed. Good units restocked; ${damaged.toString()} damaged unit(s) recorded.`
        : `Return ${omsReturn.returnNumber} confirmed. Inventory restocked into warehouse.`,
    };
  }

  /**
   * M1-05 (D-134): the bin a damaged remainder goes to. Quarantine: the warehouse's "Damaged returns"
   * quarantine bin (kept apart from the Returns bin of the good units). Scrap: any active scrap bin.
   * Created once when missing, like the Returns bin.
   */
  private async resolveRemainderLocation(warehouseId: string, choice: ReceiptRemainderChoice): Promise<string> {
    const disposition = REMAINDER_DISPOSITION[choice];
    const name = choice === 'quarantine' ? DAMAGED_RETURNS_LOCATION : SCRAP_LOCATION;
    const type = choice === 'quarantine' ? 'quarantine' : 'scrap';
    const existing = await this.prisma.location.findFirst({
      where:
        choice === 'quarantine'
          ? { warehouseId, status: 'active', type, name: { equals: name, mode: 'insensitive' } }
          : { warehouseId, status: 'active', type },
      orderBy: { createdAt: 'asc' },
      select: { id: true, type: true },
    });
    if (existing) {
      assertLocationAllowedForDisposition(disposition, existing.type);
      return existing.id;
    }
    const created = await this.prisma.location.create({
      data: {
        warehouseId,
        name,
        fullPath: name,
        barcode: `${choice === 'quarantine' ? 'DMG' : 'SCR'}-${randomUUID().slice(0, 8).toUpperCase()}`,
        type,
        status: 'active',
      },
      select: { id: true, type: true },
    });
    assertLocationAllowedForDisposition(disposition, created.type);
    return created.id;
  }

  /**
   * Helper to confirm return receipt for an order by omsOrderId directly.
   * Does not invent a return: Field Delivery without an explicit return is not receivable.
   */
  async confirmWarehouseReturnReceiptForOrder(
    user: AuthPrincipal,
    omsOrderId: string,
    targetLocationId?: string,
    receipt?: ReceiptLineInput[],
  ): Promise<{ success: boolean; returnId?: string; message?: string }> {
    const activeReturn = await this.prisma.omsReturn.findFirst({
      where: {
        omsOrderId,
        status: { in: [OmsReturnStatus.requested, OmsReturnStatus.approved] },
      },
      select: { id: true },
    });

    if (!activeReturn) {
      return {
        success: false,
        message:
          'No return is awaiting warehouse receipt for this order. Field Delivery is not a return.',
      };
    }

    return this.confirmWarehouseReturnReceipt(user, activeReturn.id, undefined, targetLocationId, receipt);
  }

  private async promoteOrderToReturnPendingReceipt(
    order: { id: string; companyId: string; status: OmsOrderStatus; orderNumber?: string | null },
    actorId: string,
  ): Promise<void> {
    if (
      order.status === OmsOrderStatus.return_pending_receipt ||
      order.status === OmsOrderStatus.returned ||
      order.status === OmsOrderStatus.cancelled
    ) {
      return;
    }
    await this.prisma.omsOrder.update({
      where: { id: order.id },
      data: { status: OmsOrderStatus.return_pending_receipt },
    });
    await this.prisma.omsOrderEvent.create({
      data: {
        omsOrderId: order.id,
        companyId: order.companyId,
        eventType: 'oms.return_pending_receipt',
        createdBy: actorId,
        payload: { previousStatus: order.status },
      },
    });
    if (order.companyId) {
      this.realtime.emitOmsOrderEvent(order.companyId, {
        orderId: order.id,
        status: OmsOrderStatus.return_pending_receipt,
        event: 'oms.return_pending_receipt',
      });
    }
  }

  /**
   * Super admin only. The confirmation was a mistake and the parcel is still out: reverses the
   * confirmed return's stock, puts the order back to the status it had before the return (Out for
   * delivery when unknown) and the outbound to `shipped`, with the carrier unchanged. The COD is
   * invalidated through the FIN-0048 rollback (a later delivery reactivates it).
   * D-138 (owner, 2026-12-07): when the order was Delivered before the return, it goes back to
   * Delivered, the outbound to `delivered`, and the COD is reactivated as Pending at its full amount
   * (the return adjustment is reversed first) in the same transaction.
   */
  async undoConfirmedReturn(user: AuthPrincipal, omsOrderId: string) {
    if (user.role !== 'super_admin') {
      throw new ForbiddenException('Only a super admin can undo a confirmed return.');
    }
    const completed = await this.prisma.omsReturn.findFirst({
      where: { omsOrderId, status: OmsReturnStatus.completed },
      orderBy: { completedAt: 'desc' },
    });
    if (!completed) {
      throw new BadRequestException('No confirmed return to undo.');
    }
    const already = await this.prisma.inventoryLedger.findFirst({
      where: { idempotencyKey: { startsWith: `return:undo:${completed.id}:` } },
      select: { id: true },
    });
    if (already) {
      throw new BadRequestException('This confirmed return was already undone.');
    }
    const movements = await this.prisma.inventoryLedger.findMany({
      where: {
        referenceId: completed.id,
        // M1-05 (D-134): the damaged remainder of a partial receipt is reversed with the good units.
        movementType: { in: [MovementType.return_receive, ...RECEIPT_REMAINDER_MOVEMENTS] },
      },
      orderBy: { createdAt: 'asc' },
    });
    const order = await this.prisma.omsOrder.findUnique({
      where: { id: omsOrderId },
      select: { id: true, companyId: true, outboundOrder: { select: { id: true } } },
    });
    if (!order) throw new BadRequestException('Order not found.');

    let restored: OmsOrderStatus = OmsOrderStatus.out_for_delivery;
    await this.prisma.$transaction(async (tx) => {
      const restoredStatus = await resolveStatusBeforeReturn(tx, order.id);
      for (const movement of movements) {
        if (!movement.toLocationId) continue;
        const qty = Number(movement.quantity);
        await this.stockHelpers.decrementWithMeta(tx, {
          companyId: movement.companyId,
          productId: movement.productId,
          locationId: movement.toLocationId,
          lotId: movement.lotId,
          quantity: qty,
        });
        await this.ledger.appendIfAbsent(tx, `return:undo:${completed.id}:${movement.id}`, {
          companyId: movement.companyId,
          productId: movement.productId,
          lotId: movement.lotId,
          fromLocationId: movement.toLocationId,
          movementType: MovementType.adjustment_negative,
          quantity: new Prisma.Decimal(qty),
          referenceType: LedgerRefType.return_order,
          referenceId: completed.id,
          operatorId: user.id,
        });
      }
      await tx.omsReturn.update({
        where: { id: completed.id },
        data: { status: OmsReturnStatus.cancelled },
      });
      await tx.omsOrder.update({
        where: { id: order.id },
        data: { status: restoredStatus, returnedAt: null },
      });
      if (order.outboundOrder?.id) {
        await tx.outboundOrder.update({
          where: { id: order.outboundOrder.id },
          data: {
            status: restoredStatus === OmsOrderStatus.delivered ? OutboundOrderStatus.delivered : OutboundOrderStatus.shipped,
            returnedAt: null,
          },
        });
      }
      await tx.omsOrderEvent.create({
        data: {
          omsOrderId: order.id,
          companyId: order.companyId,
          eventType: 'return.undo_confirmed',
          createdBy: user.id,
          payload: { omsReturnId: completed.id, lines: movements.length, restoredStatus },
        },
      });
      // FIN-0048: keep the adjustment and reverse it; the COD becomes invalidated.
      await rollBackReturnCodInTx(tx, {
        omsReturnId: completed.id,
        omsOrderId: order.id,
        actor: user,
        reason: `Confirmed return undone; order back to ${restoredStatus}`,
      });
      if (restoredStatus === OmsOrderStatus.delivered) {
        // D-138: the order is delivered again, so its COD is collectible again (FIN-0044).
        await reactivateCodInTx(tx, {
          omsOrderId: order.id,
          actor: user,
          reason: 'Confirmed return undone; order back to delivered',
        });
      }
      restored = restoredStatus;
    });

    await this.notifications
      ?.dismissAdminOrderEventNotification(
        'oms_order',
        order.id,
        ADMIN_NOTIFICATION_TYPES.omsOrderReturned,
      )
      .catch(() => undefined);

    return { success: true, returnId: completed.id, orderStatus: restored };
  }

  /**
   * Cancel unconfirmed (requested/approved) return drafts without touching inventory.
   * Used when carrier/admin recovers from failed_delivery back to delivered or OFD.
   */
  async cancelUnconfirmedDraftReturns(params: {
    omsOrderId: string;
    reason: string;
    companyId?: string | null;
  }): Promise<{ cancelledIds: string[]; skippedConvertedIds: string[] }> {
    const drafts = await this.prisma.omsReturn.findMany({
      where: {
        omsOrderId: params.omsOrderId,
        status: { in: [OmsReturnStatus.requested, OmsReturnStatus.approved] },
      },
      select: { id: true },
    });
    if (drafts.length === 0) return { cancelledIds: [], skippedConvertedIds: [] };

    const cancelledIds: string[] = [];
    const skippedConvertedIds: string[] = [];

    for (const draft of drafts) {
      const releasable = await this.expectedReturnHold.assertReleasable(draft.id);
      if (!releasable.ok && releasable.state === 'converted') {
        skippedConvertedIds.push(draft.id);
        continue;
      }
      // Idempotent: already released or active → cancel (no stock mutation).
      await this.prisma.omsReturn.update({
        where: { id: draft.id },
        data: {
          status: OmsReturnStatus.cancelled,
          notes: params.reason.slice(0, 2000),
        },
      });
      cancelledIds.push(draft.id);
    }

    const companyId = params.companyId;
    if (companyId) {
      for (const id of cancelledIds) {
        this.realtime.emitOmsReturnEvent(companyId, {
          returnId: id,
          status: 'cancelled',
          event: 'carrier.return_cancelled_by_recovery',
          omsOrderId: params.omsOrderId,
        });
      }
    }

    return { cancelledIds, skippedConvertedIds };
  }

  /**
   * Handles carrier 'delivered' event with conflict and out-of-order resolution.
   * If an unconfirmed return draft exists, it is cancelled, order marked delivered, and COD triggered.
   * If a return was already completed and physically confirmed into inventory, reject rollback and flag conflict.
   */
  async handleCarrierDeliveredEvent(params: {
    omsOrderId: string;
    awb: string;
    timestamp?: Date;
    notes?: string;
  }): Promise<{ actionTaken: string; message?: string }> {
    const { omsOrderId, awb, notes } = params;
    const deliveredTime = params.timestamp || new Date();

    const order = await this.prisma.omsOrder.findUnique({
      where: { id: omsOrderId },
      include: {
        outboundOrder: { select: { id: true } },
        omsReturns: {
          select: { id: true, returnNumber: true, status: true, carrierReturnStage: true },
        },
      },
    });

    if (!order) {
      return { actionTaken: 'order_not_found', message: 'OMS order not found' };
    }

    if (order.status === OmsOrderStatus.delivered) {
      return { actionTaken: 'order_already_delivered', message: 'Order is already marked delivered.' };
    }

    const adminUser = await this.prisma.user.findFirst({
      where: { role: 'super_admin' },
      select: { id: true, email: true },
    });
    const principal: AuthPrincipal = {
      id: adminUser?.id || '00000000-0000-4000-8000-0000000000aa',
      companyId: order.companyId,
      role: 'super_admin',
      tenantScope: 'all',
      authorizedCompanyIds: [],
    };

    // Check for any completed return
    const completedReturn = order.omsReturns.find((r) => r.status === OmsReturnStatus.completed);
    if (completedReturn) {
      this.logger.warn(
        `CONFLICT: Carrier reported DELIVERED for order ${order.orderNumber}, but return ${completedReturn.returnNumber} was already physically confirmed into inventory. Refusing to roll back inventory.`,
      );
      await this.prisma.omsOrderEvent.create({
        data: {
          omsOrderId: order.id,
          companyId: order.companyId,
          eventType: 'carrier.delivered_conflict_ignored',
          createdBy: principal.id,
          payload: {
            awb,
            notes,
            completedReturnId: completedReturn.id,
            completedReturnNumber: completedReturn.returnNumber,
            reason: 'Carrier reported delivered after warehouse physical return confirmation.',
          },
        },
      });
      return {
        actionTaken: 'carrier_delivered_conflict_ignored',
        message: 'Delivered event ignored: goods already confirmed returned in warehouse.',
      };
    }

    // Check for unconfirmed draft returns (requested or approved)
    const unconfirmedReturns = order.omsReturns.filter(
      (r) => r.status === OmsReturnStatus.requested || r.status === OmsReturnStatus.approved,
    );

    await this.prisma.$transaction(async (tx) => {
      // Auto-cancel any unconfirmed return draft
      for (const draft of unconfirmedReturns) {
        await tx.omsReturn.update({
          where: { id: draft.id },
          data: {
            status: OmsReturnStatus.cancelled,
            notes: `Auto-cancelled: carrier confirmed delivery for AWB ${awb}. ${notes || ''}`.trim(),
          },
        });
      }

      // Mark order delivered
      await tx.omsOrder.update({
        where: { id: order.id },
        data: {
          status: OmsOrderStatus.delivered,
          deliveredAt: deliveredTime,
        },
      });

      // Mark outbound order delivered
      if (order.outboundOrder?.id) {
        await tx.outboundOrder.update({
          where: { id: order.outboundOrder.id },
          data: {
            status: OutboundOrderStatus.delivered,
            deliveredAt: deliveredTime,
          },
        });
      }

      // Audit event
      await tx.omsOrderEvent.create({
        data: {
          omsOrderId: order.id,
          companyId: order.companyId,
          eventType: 'carrier.order_delivered',
          createdBy: principal.id,
          payload: {
            awb,
            cancelledDraftReturnIds: unconfirmedReturns.map((r) => r.id),
          },
        },
      });
      // D-141: the movement is closed with "Delivered successfully" unless the carrier's own Delivered
      // event already closed it (the journey check skips it then).
      await recordAutoDeliveredInTx(tx as never, {
        omsOrderId: order.id,
        companyId: order.companyId,
        outboundOrderId: order.outboundOrder?.id ?? null,
        actorId: null,
        at: deliveredTime,
      });
    });

    // Trigger COD generation if COD order
    try {
      await this.codRecords.generateForDeliveredOrder(principal, order.id);
    } catch (codErr) {
      this.logger.warn(`COD generation on delivered for order ${order.orderNumber}: ${(codErr as Error)?.message}`);
    }

    // Realtime events
    if (order.companyId) {
      this.realtime.emitOmsOrderEvent(order.companyId, {
        orderId: order.id,
        status: OmsOrderStatus.delivered,
        event: 'carrier.order_delivered',
      });
      for (const draft of unconfirmedReturns) {
        this.realtime.emitOmsReturnEvent(order.companyId, {
          returnId: draft.id,
          status: 'cancelled',
          event: 'carrier.return_cancelled_by_delivery',
          omsOrderId: order.id,
        });
      }
    }

    await this.notifications
      ?.notifyAdminsOmsDelivered({
        companyName: await this.resolveCompanyName(order.companyId),
        orderId: order.id,
        orderNumber: order.orderNumber,
      })
      .catch(() => undefined);

    const actionTaken = unconfirmedReturns.length > 0 ? 'order_delivered_draft_return_cancelled' : 'order_delivered';
    return {
      actionTaken,
      message: `Order ${order.orderNumber} marked delivered.`,
    };
  }

  /**
   * Milestone 6, FIN-0208 (R-044, D-053): the carrier corrected a Delivered order (a later event
   * says in transit, out for delivery or failed). Applied like the manual delivery revert, in one
   * transaction: the COD is invalidated through the COD lifecycle (FIN-0044), the order and its
   * outbound leave Delivered, and the event `carrier.delivery_corrected` is recorded. A later
   * Delivered reactivates the same COD. Refused (and flagged by the caller) when the COD is no
   * longer Pending: Available stops carrier updates (D-023), paid out / settled cannot change.
   */
  async applyCarrierDeliveryCorrection(params: {
    omsOrderId: string;
    awb: string;
    /** M1-01 (D-127): a correction always lands on Out for delivery; a failed attempt is a movement entry. */
    target: 'out_for_delivery';
    /**
     * True when the carrier event itself was "out for delivery". Only then are the dispatch time and
     * the outbound status refreshed, as before; a failed-attempt or in-transit correction leaves them.
     */
    carrierOutForDelivery?: boolean;
    carrierStatus: string;
    eventTimestamp: Date;
  }): Promise<{ applied: boolean; message: string }> {
    const adminUser = await this.prisma.user.findFirst({
      where: { role: 'super_admin' },
      select: { id: true, email: true },
    });
    const actor = {
      id: adminUser?.id || '00000000-0000-4000-8000-0000000000aa',
      email: adminUser?.email ?? undefined,
      role: 'super_admin' as const,
    };
    const at = new Date(params.eventTimestamp);

    let result: { applied: boolean; message: string; companyId?: string; status?: OmsOrderStatus };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM oms_orders WHERE id = ${params.omsOrderId}::uuid FOR UPDATE`;
        const order = await tx.omsOrder.findUnique({
          where: { id: params.omsOrderId },
          select: {
            id: true,
            orderNumber: true,
            companyId: true,
            status: true,
            deliveredAt: true,
            outForDeliveryAt: true,
            outboundOrderId: true,
            carrierUpdatesDisabledAt: true,
          },
        });
        if (!order || order.status !== OmsOrderStatus.delivered) {
          return { applied: false, message: 'The order is no longer Delivered; nothing was changed.' };
        }
        if (order.carrierUpdatesDisabledAt) {
          return { applied: false, message: 'Carrier updates are stopped for this order; nothing was changed.' };
        }
        const cod = await tx.codRecord.findUnique({
          where: { omsOrderId: order.id },
          select: { status: true },
        });
        if (cod && cod.status !== 'pending' && cod.status !== 'invalidated') {
          return {
            applied: false,
            message: `The COD is ${cod.status}, so the delivery was not changed. Check with the carrier and correct it by hand.`,
          };
        }
        const invalidated = await invalidateCodInTx(tx, {
          omsOrderId: order.id,
          actor,
          reason: `The carrier corrected the delivery (${params.carrierStatus}).`,
        });
        await tx.omsOrder.update({
          where: { id: order.id },
          data: {
            status: params.target,
            deliveredAt: null,
            // M1-01 (D-127): never writes deliveryFailedAt; a failed attempt is a movement entry.
            outForDeliveryAt: params.carrierOutForDelivery ? at : (order.outForDeliveryAt ?? at),
          },
        });
        if (order.outboundOrderId) {
          await syncOutboundOnOmsTerminal(tx, order.outboundOrderId, 'delivery_reverted');
          await tx.outboundOrder.update({
            where: { id: order.outboundOrderId },
            data: {
              deliveredAt: null,
              ...(params.carrierOutForDelivery ? { status: OutboundOrderStatus.out_for_delivery } : {}),
            },
          });
        }
        await tx.omsOrderEvent.create({
          data: {
            omsOrderId: order.id,
            companyId: order.companyId,
            eventType: 'carrier.delivery_corrected',
            createdBy: actor.id,
            payload: {
              awb: params.awb,
              carrierStatus: params.carrierStatus,
              from: 'delivered',
              to: params.target,
              eventTimestamp: at.toISOString(),
              previousDeliveredAt: order.deliveredAt ? order.deliveredAt.toISOString() : null,
              codInvalidated: !!invalidated,
            },
          },
        });
        return {
          applied: true,
          message: `The carrier corrected the delivery of ${order.orderNumber}; the order is now ${params.target}${
            invalidated ? ' and its COD is invalidated' : ''
          }.`,
          companyId: order.companyId,
          status: params.target as OmsOrderStatus,
        };
      });
    } catch (err) {
      if (err instanceof CodLockedError) return { applied: false, message: `${err.message} The delivery was not changed.` };
      throw err;
    }

    if (result.applied && result.companyId) {
      this.realtime.emitOmsOrderEvent(result.companyId, {
        orderId: params.omsOrderId,
        status: result.status!,
        event: 'carrier.delivery_corrected',
      });
      await this.notifications
        ?.dismissAdminOrderEventNotification(
          'oms_order',
          params.omsOrderId,
          ADMIN_NOTIFICATION_TYPES.omsOrderDelivered,
        )
        .catch(() => undefined);
    }
    return { applied: result.applied, message: result.message };
  }

  /**
   * Backward-compatible automated return method (maps to returned_to_sender stage).
   */
  async processAutomatedReturn(
    omsOrderId: string,
    awb: string,
    reason?: string,
  ): Promise<{ success: boolean; returnId?: string; message?: string }> {
    return this.processCarrierReturnEvent({
      omsOrderId,
      awb,
      stage: 'returned_to_sender',
      reason,
    });
  }
}

/**
 * A1: the OMS status the order had before its return started (from the latest
 * `oms.return_pending_receipt` event). Unknown, missing or non-post-dispatch values fall back to
 * Out for delivery; the legacy shipped / failed_delivery map to Out for delivery as well.
 */
export async function resolveStatusBeforeReturn(
  tx: Prisma.TransactionClient,
  omsOrderId: string,
): Promise<OmsOrderStatus> {
  const ev = await tx.omsOrderEvent.findFirst({
    where: { omsOrderId, eventType: 'oms.return_pending_receipt' },
    orderBy: { createdAt: 'desc' },
    select: { payload: true },
  });
  const prev = (ev?.payload as { previousStatus?: string } | null)?.previousStatus;
  const allowed: OmsOrderStatus[] = [
    OmsOrderStatus.out_for_delivery,
    OmsOrderStatus.shipped,
    OmsOrderStatus.failed_delivery,
    OmsOrderStatus.delivered,
  ];
  if (prev && allowed.includes(prev as OmsOrderStatus)) {
    return normalizeLegacyPostDispatchStatus(prev as OmsOrderStatus);
  }
  return OmsOrderStatus.out_for_delivery;
}
