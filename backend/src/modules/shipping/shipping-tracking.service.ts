import * as crypto from 'crypto';
import {
  ForbiddenException,
  Injectable, Optional,
  Logger,
  NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import {
  CarrierShipmentStatus,
  OmsOrderStatus,
  OutboundOrderStatus,
  Prisma,
} from '@prisma/client';

import { PrismaService } from '../../common/prisma/prisma.service';
import { REMOVED_MOVEMENT_ROW_STATUS } from './movement-entries';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeService } from '../realtime/realtime.service';
import { EncryptionService } from '../../common/crypto/encryption.service';
import {
  NormalizedTrackingEvent,
  NormalizedTrackingStatus,
  ShipmentTrackingResult,
  ShippingCancelResult,
  ShippingCredentials,
  ShippingProvider,
  UnifiedShipmentMovementEvent,
} from './shipping-provider.interface';
import { ShippingProviderRegistry } from './shipping-provider.registry';
import { ShippingAutoReturnService } from './shipping-auto-return.service';
import { polledReturnStep, RETURN_DECISION_EVENT_TYPES, type PolledReturnStage } from './polled-return-step';
import {
  courierIdFromServiceId,
  extractSilaApiLookupKeys,
  extractSilaCarrierAwb,
  extractSilaCourier,
  extractSilaProviderId,
} from './providers/sila-sy/sila-identifiers';
import {
  ACTIVE_CARRIER_SHIPMENT_WHERE,
  carrierUnlinkPatch,
  confirmedCourierReassignment,
  isAwbPendingReassignment,
  isActiveCarrierShipment,
  isSilaPendingCancelMeta,
  mayUnlockToShippingDetails,
  omsStatusAfterPreDispatchUnlock,
  outboundStatusAfterPreDispatchUnlock,
  shouldApplyTrackingToOrder,
} from './shipping-lifecycle.util';
import {
  displayNameForProviderCode,
  normalizeCourierDisplayName,
  registerCourierName,
  resolveShippingCarrierName,
} from './shipping-carrier-resolver';
import {
  applyConfirmedCarrierAwbToMeta,
  mergeShipmentRawMeta,
  readSilaCancelMeta,
  withSilaCancelMeta,
  type SilaCancelMeta,
} from './providers/sila-sy/sila-meta.util';
import { BABEL_EXPRESS_CODE, isRetiredCarrier, RETIRED_CARRIER_MESSAGE, SILA_SY_CODE } from './shipping.constants';
import { applyCarrierCostEvent, catchUpShipmentQuotes } from './carrier-cost.store';
import {
  CANCEL_STARTS_RETURN_FROM,
  CarrierEventClassification,
  CLASSIFICATION_REASON_TEXT,
  CarrierEventClassificationReason,
  classifyCarrierEvent,
} from './carrier-event-classification';
import { evaluateContactFailureFollowUp, pushFollowUpNotifications } from './contact-failure-follow-up.db';
import { notifyCarrierEventFlag } from './carrier-updates-switch';
import {
  MOVEMENT_ROW_SELECT,
  ROW_STATUS_CARRIER_DISABLED,
  ROW_STATUS_STORE_ONLY,
  confirmPolledReturnSteps,
  labelLiveEvents,
  mergeStoredRows,
  type MovementRow,
} from './movement-events';
import { currentShipmentRows, withoutBackwardSteps } from './movement-current-shipment';
import { isDeletedByUsMeta } from './babel-delete-shipment';
import {
  inactiveShipmentState,
  isProviderLookupNotFoundEvent,
  type ShipmentLookupState,
} from './shipping-lookup.util';

/**
 * Post-release catch-up (2026-12-12): a stored poll that staff apply through the webhook path after a
 * release window. The order event names the staff actor, the carrier row carries the staff note
 * (admin only; the client never sees notes) and no carrier cost is read from the poll payload.
 */
export type TrackingApplyContext = { actorId: string; note: string };

export type CancelShipmentResult = {
  success: boolean;
  status: 'cancelled' | 'pending_confirmation' | 'unsupported' | 'refused' | 'error';
  message: string;
  orderId: string;
  orderNumber: string;
  providerCode?: string | null;
  carrierName?: string | null;
  awb?: string | null;
  errorCode?: string | null;
};

function shipmentLookupOr(value: string) {
  return [
    { externalAwb: value },
    { trackingNumber: value },
    { rawResultMeta: { path: ['id'], equals: value } },
    { rawResultMeta: { path: ['shipment_number'], equals: value } },
    { rawResultMeta: { path: ['shipment_reference'], equals: value } },
    { rawResultMeta: { path: ['tracking_token'], equals: value } },
    { rawResultMeta: { path: ['barcode'], equals: value } },
    { rawResultMeta: { path: ['shipments', '0', 'tracking_number'], equals: value } },
  ];
}

const STATUS_PROGRESS_RANK: Record<string, number> = {
  draft: 0,
  pending: 0,
  processing: 1,
  allocated: 1,
  picking: 1,
  packing: 1,
  ready_to_ship: 1,
  waiting_for_shipping_details: 1,
  shipped: 2,
  out_for_delivery: 3,
  failed_delivery: 3,
  return_pending_receipt: 4,
  delivered: 4,
  returned: 4,
  cancelled: 4,
};

const LEFT_WAREHOUSE_STATUSES = new Set<string>([
  OmsOrderStatus.shipped,
  OmsOrderStatus.out_for_delivery,
  OmsOrderStatus.failed_delivery,
  OmsOrderStatus.return_pending_receipt,
  OmsOrderStatus.delivered,
  OmsOrderStatus.returned,
  OutboundOrderStatus.shipped,
  OutboundOrderStatus.out_for_delivery,
  OutboundOrderStatus.delivered,
  OutboundOrderStatus.returned,
]);

@Injectable()
export class ShippingTrackingService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ShippingTrackingService.name);

  /**
   * Owner 2026-12-12: shipments sent before the quote/actual-fee rule get their quote and a starting
   * actual fee once (never overwrites a quote, carrier fee or manual fee; a second run does nothing).
   */
  async onApplicationBootstrap(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    try {
      const n = await catchUpShipmentQuotes(this.prisma as never);
      if (n > 0) this.logger.log(`Carrier quote catch-up: ${n} shipment(s) got their quote and starting actual fee.`);
    } catch (err) {
      this.logger.warn(`Carrier quote catch-up failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ShippingProviderRegistry,
    private readonly autoReturn: ShippingAutoReturnService,
    private readonly realtime: RealtimeService,
    private readonly encryption: EncryptionService,
    @Optional()
    private readonly notifications?: NotificationsService,
  ) {}

  /**
   * M1-01b (FIN-0220, D-023): false-safe read of the per-carrier "Webhook updates" switch.
   * No row / no value counts as ON (existing carriers stay on).
   */
  async isCarrierWebhookDisabled(providerCode: string | null | undefined): Promise<boolean> {
    const code = (providerCode ?? '').trim();
    if (!code) return false;
    const row = await this.prisma.shippingProvider?.findUnique?.({
      where: { code },
      select: { webhooksEnabled: true },
    });
    return row?.webhooksEnabled === false;
  }

  /**
   * Processes a normalized tracking event idempotently, updates OMS and Outbound order
   * statuses safely, prevents status regression, and triggers automated returns if applicable.
   */
  async processTrackingEvent(
    event: NormalizedTrackingEvent,
    context?: TrackingApplyContext,
  ): Promise<{ success: boolean; action: string; orderId?: string; message?: string }> {
    const result = await this.processTrackingEventCore(event, context);
    // Owner 2026-12-08: tell admins about a failed attempt. Not awaited: it never fails or slows the webhook.
    if (result.orderId && result.action === 'failed_attempt_recorded') {
      void this.notifications?.notifyAdminsOmsDeliveryFailed(result.orderId).catch((err: Error) => {
        this.logger.warn(`Could not notify staff about a failed delivery: ${err.message}`);
      });
    }
    // M1-03 (D-135): after every stored carrier event, re-count the order's contact failures (flag and
    // notify at N; a postponement clears the flag). It never changes the order status; a failure here
    // never fails the webhook.
    if (result.orderId) {
      try {
        const db = this.prisma as unknown as Prisma.TransactionClient;
        const followUp = await evaluateContactFailureFollowUp(db, result.orderId);
        if (followUp.flagged) await pushFollowUpNotifications(db, this.realtime, result.orderId);
      } catch (err) {
        this.logger.warn(`Could not evaluate the follow-up flag: ${(err as Error).message}`);
      }
    }
    return result;
  }

  private async processTrackingEventCore(
    event: NormalizedTrackingEvent,
    context?: TrackingApplyContext,
  ): Promise<{ success: boolean; action: string; orderId?: string; message?: string }> {
    const rawPayload = event.rawPayload ?? {};
    const payloadHash = crypto
      .createHash('sha256')
      .update(typeof rawPayload === 'string' ? rawPayload : JSON.stringify(rawPayload))
      .digest('hex');

    const trimmedAwb = event.awb.trim();

    // 1. Idempotency Check
    const existingEvent = await this.prisma.carrierShipmentEvent.findFirst({
      where: {
        providerCode: event.providerCode,
        OR: [
          ...(event.externalEventId ? [{ externalEventId: event.externalEventId }] : []),
          ...(event.deliveryId ? [{ externalEventId: `sila-delivery:${event.deliveryId}` }] : []),
          { awb: trimmedAwb, payloadHash },
        ],
      },
      select: { id: true, status: true },
    });

    // M1-01b (D-127.1/.2): a poll / catch-up event is stored once; the same poll answer is not stored again.
    const isPollEvent = event.sourceType === 'poll' || event.costSource === 'poll';
    // P-010 / D-152: a polled Babel / Joud return step may start the return. Its repeats are decided below, when
    // the order is known: an answer that was only stored so far may still have to be applied.
    const polledStep = polledReturnStep(event);
    let repeatedPoll: string | null = null;
    if (
      existingEvent &&
      (existingEvent.status === 'processed' ||
        (isPollEvent && !polledStep && existingEvent.status === ROW_STATUS_STORE_ONLY))
    ) {
      this.logger.log(`Skipping duplicate tracking event for awb=${event.awb}, type=${event.eventType}`);
      return { success: true, action: 'skipped_duplicate' };
    }
    if (polledStep) {
      if (existingEvent) repeatedPoll = 'skipped_duplicate';
      const applied = await this.prisma.carrierShipmentEvent.findFirst({
        where: {
          providerCode: event.providerCode,
          awb: trimmedAwb,
          sourceType: 'poll',
          status: 'processed',
          eventDescription: (event.eventDescription || event.notes) ?? null,
          ...(event.timestamp ? { eventTimestamp: event.timestamp } : {}),
        },
        select: { id: true },
      });
      if (applied) return { success: true, action: 'skipped_duplicate' };
    }

    // Owner report 2026-12-07: a Babel poll carries the courier's live position, so its payload hash is
    // new on every poll and the same status was stored again every cycle. A poll answer that says the
    // same as this parcel's last stored carrier entry is skipped; a real change is still stored.
    // Webhooks are not affected.
    if (isPollEvent) {
      const lastEntry = await this.prisma.carrierShipmentEvent.findFirst({
        where: { providerCode: event.providerCode, awb: trimmedAwb },
        orderBy: { createdAt: 'desc' },
        select: { originalCarrierStatus: true, normalizedStatus: true, eventDescription: true, locationText: true },
      });
      if (
        lastEntry &&
        (lastEntry.originalCarrierStatus ?? null) === ((event.originalCarrierStatus || event.eventType) ?? null) &&
        (lastEntry.normalizedStatus ?? null) === (event.normalizedStatus ?? null) &&
        (lastEntry.eventDescription ?? null) === ((event.eventDescription || event.notes) ?? null) &&
        (lastEntry.locationText ?? null) === (event.locationText || null)
      ) {
        if (!polledStep) return { success: true, action: 'skipped_same_as_last_entry' };
        repeatedPoll = 'skipped_same_as_last_entry';
      }
    }

    // 2. Find Carrier Shipment
    // Exact ids and the order reference first. The "contains" fallback is used only when exactly one
    // shipment matches: a short id ("1234") must never land on another parcel ("51234"). Several matches
    // = unmatched (stored for staff), never a guess. (Latent risk found 2026-12-07.)
    const shipmentInclude = { outboundOrder: { include: { omsOrder: true } } } as const;
    let carrierShipment = await this.prisma.carrierShipment.findFirst({
      where: {
        OR: [
          ...shipmentLookupOr(trimmedAwb),
          ...(event.reference?.trim()
            ? [
                { outboundOrder: { orderNumber: event.reference.trim() } },
                { outboundOrder: { omsOrder: { orderNumber: event.reference.trim() } } },
              ]
            : []),
        ],
      },
      include: shipmentInclude,
    });
    if (!carrierShipment) {
      const containing = await this.prisma.carrierShipment.findMany({
        where: { externalAwb: { contains: trimmedAwb, mode: 'insensitive' } },
        include: shipmentInclude,
        take: 2,
      });
      if (containing.length === 1) carrierShipment = containing[0];
      else if (containing.length > 1) {
        this.logger.warn(`AWB "${trimmedAwb}" is part of several shipments' AWBs; not matched to any of them.`);
      }
    }

    let outbound: any = carrierShipment?.outboundOrder ?? null;
    let omsOrder: any = outbound?.omsOrder ?? null;
    let companyId = outbound?.companyId || omsOrder?.companyId;

    if (!carrierShipment) {
      let directOmsOrder = await this.prisma.omsOrder.findFirst({
        where: {
          OR: [
            { trackingNumber: trimmedAwb },
            ...(event.reference?.trim()
              ? [{ orderNumber: event.reference.trim() }]
              : []),
          ],
        },
        include: {
          outboundOrder: true,
        },
      });
      if (!directOmsOrder) {
        // Same rule as the shipments: "contains" only when exactly one order matches.
        const containingOrders = await this.prisma.omsOrder.findMany({
          where: { trackingNumber: { contains: trimmedAwb, mode: 'insensitive' } },
          include: { outboundOrder: true },
          take: 2,
        });
        if (containingOrders.length === 1) directOmsOrder = containingOrders[0];
      }

      if (directOmsOrder) {
        omsOrder = directOmsOrder;
        outbound = directOmsOrder.outboundOrder ?? null;
        companyId = directOmsOrder.companyId;
      }
    }

    if (!carrierShipment && !omsOrder) {
      this.logger.warn(`No carrier shipment or OMS order found matching AWB "${trimmedAwb}". Logging unlinked event.`);
      await this.prisma.carrierShipmentEvent.create({
        data: {
          providerCode: event.providerCode,
          externalEventId: event.externalEventId,
          awb: trimmedAwb,
          eventType: event.eventType,
          normalizedStatus: event.normalizedStatus,
          status: 'unmatched_awb',
          payloadHash,
          payload: rawPayload as any,
          errorMessage: 'No matching carrier shipment or OMS order found for this AWB.',
          processedAt: new Date(),
        },
      });
      return { success: false, action: 'unmatched_awb', message: 'No shipment found for AWB' };
    }

    if (!omsOrder && carrierShipment) {
      this.logger.warn(`Shipment ${carrierShipment.id} is not linked to an OMS order.`);
    }

    const appliedPollStage = polledStep
      ? await this.polledReturnStageToApply(event, polledStep, omsOrder, carrierShipment)
      : null;
    if (repeatedPoll && !appliedPollStage) return { success: true, action: repeatedPoll };
    if (appliedPollStage) {
      event = {
        ...event,
        normalizedStatus: appliedPollStage,
        carrierReturnStage: appliedPollStage,
        returnReason: event.returnReason || event.eventDescription || event.notes,
      };
    }

    if (carrierShipment && !shouldApplyTrackingToOrder(carrierShipment)) {
      const storedExternalEventId = event.deliveryId
        ? `sila-delivery:${event.deliveryId}`
        : event.externalEventId;
      await this.prisma.carrierShipmentEvent.create({
        data: {
          carrierShipmentId: carrierShipment.id,
          providerCode: event.providerCode,
          externalEventId: storedExternalEventId,
          awb: trimmedAwb,
          eventType: event.eventType,
          normalizedStatus: event.normalizedStatus,
          status: 'ignored_superseded',
          payloadHash,
          payload: rawPayload as any,
          processedAt: new Date(),
        },
      });
      this.logger.log(
        `Ignored stale tracking event for superseded shipment ${carrierShipment.id} awb=${trimmedAwb}`,
      );
      return {
        success: true,
        action: 'ignored_superseded_shipment',
        orderId: omsOrder?.id,
        message: 'Event stored on the old shipment and did not update the live order.',
      };
    }

    // Milestone 6 (D-016, FIN-0199): classify before anything may change.
    const preOfd = this.isPreOfd(omsOrder?.status, outbound?.status);
    const lookupNotFound = isProviderLookupNotFoundEvent(event);
    const silaPendingCancel =
      event.providerCode === SILA_SY_CODE &&
      event.normalizedStatus === 'cancelled' &&
      isSilaPendingCancelMeta(carrierShipment?.rawResultMeta);
    const { classification, reason: classificationReason } = classifyCarrierEvent({
      providerCode: event.providerCode,
      rawStatus: event.originalCarrierStatus || event.eventType,
      normalizedStatus: event.normalizedStatus,
      dispatched: !preOfd,
      orderStatus: omsOrder?.status ?? null,
      eventText: [event.eventDescription, event.notes, event.returnReason].filter(Boolean).join(' ') || null,
      lastCarrierStatus: carrierShipment?.originalCarrierStatus ?? null,
      silaPendingCancel,
      lookupNotFound,
      deletedByUs: isDeletedByUsMeta(carrierShipment?.rawResultMeta),
    });
    // P-010 (client 2026-12-20): a carrier cancel after the parcel left our warehouse starts the return
    // ("a sub-status of the return, never a cancelled order"). The stored row keeps the carrier's own
    // "cancelled" code; its label is "تم إيقاف الشحنة وتحديدها كمرتجع" (movement-labels.ts).
    if (classificationReason === 'cancel_after_handover_return') {
      event = {
        ...event,
        normalizedStatus: 'return_created',
        carrierReturnStage: 'return_created',
        returnReason: event.returnReason || event.notes || 'The carrier stopped the shipment after it left our warehouse.',
      };
    }
    const recordOnly = (params: {
      status: string;
      actionTaken: string;
      flag: boolean;
      flagTitle?: string;
      message?: string;
    }) =>
      this.recordCarrierEventOnly({
        ...params,
        event,
        carrierShipment,
        omsOrder,
        companyId,
        trimmedAwb,
        payloadHash,
        rawPayload,
        classification,
        classificationReason,
        context,
      });

    // FIN-0200: events on a cancelled order are recorded only; staff are told (the parcel may still
    // be moving although the order is cancelled).
    if (omsOrder && omsOrder.status === OmsOrderStatus.cancelled) {
      return recordOnly({
        status: 'recorded_order_cancelled',
        actionTaken: 'order_cancelled_event_recorded',
        flag: true,
        flagTitle: 'Carrier event on a cancelled order',
        message: 'The order is cancelled; the carrier event was recorded and did not change anything.',
      });
    }

    // FIN-0209: carrier updates are off for this order. Recorded so staff see what was missed.
    if (omsOrder && omsOrder.carrierUpdatesDisabledAt) {
      return recordOnly({
        status: 'ignored_updates_disabled',
        actionTaken: 'carrier_updates_disabled_recorded',
        flag: false,
        message: 'Carrier updates are stopped for this order; the event was recorded only.',
      });
    }

    // M1-01b (D-127, FIN-0220): the per-carrier switch. While it is off, this carrier's events are
    // stored and shown in the movement log, never applied. Turning it on does not replay them.
    if (await this.isCarrierWebhookDisabled(event.providerCode)) {
      return recordOnly({
        status: ROW_STATUS_CARRIER_DISABLED,
        actionTaken: 'carrier_webhooks_disabled_recorded',
        flag: false,
        message: 'Webhook updates are switched off for this carrier; the event was recorded only.',
      });
    }

    if (lookupNotFound) {
      return this.persistUnconfirmedProviderLookup({
        event,
        carrierShipment,
        omsOrder,
        trimmedAwb,
        payloadHash,
        rawPayload,
        classification,
        classificationReason,
      });
    }

    // M1-01b (D-127.1/.2): NO polling changes anything. A poll / catch-up event (Delivery Joud has no
    // webhook; Sila's twice-daily sync; the manual refresh button) is stored for staff and never applied:
    // no status, outbound, COD or return change, no carrier cost, no notification.
    // D-152 (owner 2026-12-21), the one exception: a return step of Babel or Joud (polled-return-step.ts).
    if (isPollEvent && !appliedPollStage) {
      return recordOnly({
        status: ROW_STATUS_STORE_ONLY,
        actionTaken: 'poll_stored_only',
        flag: false,
        message: 'Polled events are stored in the movement log only; they never change the order.',
      });
    }

    // D-152: Babel stopped this parcel and now sends it on under a new waybill (5 of 826 stops), so the return
    // the order waits for will not come. Staff decide; nothing changes automatically.
    if (
      omsOrder?.status === OmsOrderStatus.return_pending_receipt &&
      event.providerCode === BABEL_EXPRESS_CODE &&
      event.eventType === 'CreatedFollowupShipment' &&
      event.normalizedStatus === 'unknown'
    ) {
      const newAwb = String((rawPayload as { details?: { newAwb?: unknown } })?.details?.newAwb ?? '').trim();
      return recordOnly({
        status: 'processed',
        actionTaken: 'continues_under_new_waybill_flagged',
        flag: true,
        flagTitle: 'The parcel continues under a new waybill',
        message: `The carrier sends this parcel on under ${newAwb ? `waybill ${newAwb}` : 'a new waybill'}, but the order is waiting for a return. Check it with the carrier. Nothing was changed.`,
      });
    }

    // D-016 case 3: ambiguous events are recorded, flagged and staff are told. Nothing changes,
    // except the fee: owner 2026-12-12, a fee the carrier states is the actual fee whatever the
    // movement means (the quote never changes; a manual fee still wins).
    if (omsOrder && classification === 'ambiguous') {
      if (carrierShipment) await this.applyVerifiedCarrierCost(carrierShipment, event);
      return recordOnly({
        status: 'processed',
        actionTaken: silaPendingCancel
          ? 'sila_cancel_pending_ignored_cargo_cancelled'
          : 'carrier_event_ambiguous_flagged',
        flag: true,
        flagTitle: 'Carrier event needs a decision',
      });
    }

    const problemStatuses: NormalizedTrackingStatus[] = [
      'cancelled',
      'delivery_failed',
      'return_created',
      'returning_to_sender',
      'returned_to_sender',
      'returned',
    ];
    const isCarrierProblem = problemStatuses.includes(event.normalizedStatus);

    // 3. Monotonic Status Progression Check
    const currentOmsStatus = omsOrder?.status || 'ready_to_ship';
    const currentRank = STATUS_PROGRESS_RANK[currentOmsStatus] ?? 0;
    const effectiveTarget = this.targetOmsStatus(event.normalizedStatus, preOfd);
    const incomingRank = STATUS_PROGRESS_RANK[effectiveTarget] ?? 0;

    const isReturnEvent = [
      'return_created',
      'returning_to_sender',
      'returned_to_sender',
      'returned',
    ].includes(event.normalizedStatus);

    // FIN-0208 (R-044): a later carrier event that corrects Delivered goes through the COD lifecycle.
    if (omsOrder && this.isDeliveredCorrection(omsOrder, event, classification)) {
      const correction = await this.autoReturn.applyCarrierDeliveryCorrection({
        omsOrderId: omsOrder.id,
        awb: trimmedAwb,
        // M1-01 (D-127): a correction always lands on Out for delivery; a failed attempt or an
        // in-transit event is a movement entry, never a status.
        target: 'out_for_delivery',
        carrierOutForDelivery: event.normalizedStatus === 'out_for_delivery',
        carrierStatus: event.originalCarrierStatus || event.eventType,
        eventTimestamp: event.timestamp!,
      });
      if (!correction.applied) {
        return recordOnly({
          status: 'processed',
          actionTaken: 'delivery_correction_blocked_flagged',
          flag: true,
          flagTitle: 'Carrier corrected a delivered order',
          message: correction.message,
        });
      }
      return this.recordCarrierEventOnly({
        event,
        carrierShipment,
        omsOrder,
        companyId,
        trimmedAwb,
        payloadHash,
        rawPayload,
        classification,
        classificationReason,
        status: 'processed',
        actionTaken: 'delivery_corrected_by_carrier',
        flag: false,
        message: correction.message,
        updateShipment: true,
        context,
      });
    }

    let shouldUpdateStatus = true;
    // Pre-OFD carrier problems unlock shipping — never blocked as "regression".
    if (!(preOfd && isCarrierProblem)) {
      if (
        incomingRank < currentRank &&
        (currentRank >= 4 || currentOmsStatus === 'delivered' || currentOmsStatus === 'returned')
      ) {
        this.logger.warn(
          `Prevented status regression for order ${omsOrder?.orderNumber}: current=${currentOmsStatus} (rank ${currentRank}), incoming=${event.normalizedStatus} (rank ${incomingRank})`,
        );
        shouldUpdateStatus = false;
      }
    }

    // 4. State Transitions & Business Operations
    let actionTaken = `tracking_recorded:${event.normalizedStatus}`;
    const applyReturn =
      Boolean(omsOrder) && isReturnEvent && !(preOfd && isCarrierProblem);
    if (shouldUpdateStatus && omsOrder) {
      if (preOfd && isCarrierProblem) {
        const silaPending =
          event.providerCode === SILA_SY_CODE &&
          event.normalizedStatus === 'cancelled' &&
          isSilaPendingCancelMeta(carrierShipment?.rawResultMeta);
        if (silaPending) {
          actionTaken = 'sila_cancel_pending_ignored_cargo_cancelled';
        } else {
          actionTaken = await this.handlePreDispatchCarrierFailure({
            event,
            omsOrder,
            outbound,
            carrierShipment,
            trimmedAwb,
          });
        }
      } else {
        switch (event.normalizedStatus) {
          case 'in_transit': {
            // Provider acceptance / in-transit never infers Ready to Ship or physical handover.
            actionTaken = 'tracking_recorded:in_transit';
            break;
          }

          case 'out_for_delivery': {
            if (preOfd) {
              actionTaken = 'tracking_recorded:out_for_delivery';
              break;
            }
            // M1-01 (D-127): only a started return (or a legacy failed_delivery row) counts as "was failed".
            const wasFailed =
              omsOrder.status === OmsOrderStatus.failed_delivery ||
              omsOrder.status === OmsOrderStatus.return_pending_receipt;
            await this.prisma.omsOrder.update({
              where: { id: omsOrder.id },
              data: {
                status: OmsOrderStatus.out_for_delivery,
                outForDeliveryAt: omsOrder.outForDeliveryAt || new Date(),
              },
            });
            if (outbound) {
              await this.prisma.outboundOrder.update({
                where: { id: outbound.id },
                data: {
                  status: OutboundOrderStatus.out_for_delivery,
                  outForDeliveryAt: outbound.outForDeliveryAt || new Date(),
                },
              });
            }
            if (wasFailed) {
              await this.autoReturn.cancelUnconfirmedDraftReturns({
                omsOrderId: omsOrder.id,
                companyId,
                reason: `Auto-cancelled: carrier resumed out-for-delivery for AWB ${trimmedAwb}.`,
              });
              actionTaken = 'order_out_for_delivery_draft_return_cancelled';
            } else {
              actionTaken = 'order_out_for_delivery';
            }
            break;
          }

          case 'delivery_failed': {
            // M1-01 (D-127): a failed attempt is a movement entry, never a status. The stored carrier
            // event is the entry; the order stays Out for delivery.
            await this.autoReturn.cancelUnconfirmedDraftReturns({
              omsOrderId: omsOrder.id,
              companyId,
              reason: 'Auto-cancelled: Field Delivery is not a return.',
            });
            actionTaken = 'failed_attempt_recorded';
            break;
          }

          case 'cancelled': {
            // FIN-0201: a carrier cancel never cancels the order. After handover it is ambiguous
            // (handled above); nothing reaches here, but never act on it if it does.
            actionTaken = 'carrier_cancel_recorded';
            break;
          }

          case 'delivered': {
            const res = await this.autoReturn.handleCarrierDeliveredEvent({
              omsOrderId: omsOrder.id,
              awb: trimmedAwb,
              timestamp: event.timestamp || new Date(),
              notes: event.notes,
            });
            actionTaken = res.actionTaken;
            break;
          }

          default:
            break;
        }
      }
    }

    if (applyReturn && omsOrder) {
      const rolledBackReturn = await this.prisma.omsReturn?.findFirst({
        where: {
          omsOrderId: omsOrder.id,
          status: 'cancelled',
          notes: { contains: 'Rollback executed' },
        },
        select: { id: true, returnNumber: true },
      });

      if (rolledBackReturn) {
        this.logger.warn(
          `Ignoring stale carrier return webhook (${event.normalizedStatus}) for order ${omsOrder.orderNumber}: return ${rolledBackReturn.returnNumber} was already rolled back.`,
        );
        actionTaken = 'ignored_rolled_back_return';
      } else {
        let stage: 'return_created' | 'returning_to_sender' | 'returned_to_sender' =
          'returned_to_sender';
        if (event.carrierReturnStage) {
          stage = event.carrierReturnStage;
        } else if (event.normalizedStatus === 'return_created') {
          stage = 'return_created';
        } else if (event.normalizedStatus === 'returning_to_sender') {
          stage = 'returning_to_sender';
        }

        const res = await this.autoReturn.processCarrierReturnEvent({
          omsOrderId: omsOrder.id,
          awb: trimmedAwb,
          stage,
          reason: event.returnReason || event.notes,
          originalStatus: event.originalCarrierStatus || event.eventType,
          timestamp: event.timestamp || new Date(),
        });
        actionTaken = res.success ? `carrier_return_${stage}` : 'carrier_return_failed';
      }
    }

    // 5. Record Event Audit Entry
    const storedExternalEventId = event.deliveryId
      ? `sila-delivery:${event.deliveryId}`
      : event.externalEventId;
    await this.prisma.carrierShipmentEvent.create({
      data: {
        carrierShipmentId: carrierShipment?.id ?? null,
        providerCode: event.providerCode,
        externalEventId: storedExternalEventId,
        awb: trimmedAwb,
        eventType: event.eventType,
        normalizedStatus: event.normalizedStatus,
        originalCarrierStatus: event.originalCarrierStatus || event.eventType,
        eventDescription: event.eventDescription || event.notes || null,
        eventTimestamp: event.timestamp || new Date(),
        sourceType: event.sourceType || 'webhook',
        isCarrierEvent: event.isCarrierEvent ?? true,
        locationText: event.locationText || null,
        notes: context?.note || event.notes || null,
        status: 'processed',
        payloadHash,
        payload: rawPayload as any,
        processedAt: new Date(),
        omsOrderId: omsOrder?.id ?? null,
        classification,
        classificationReason,
      },
    });

    // After a verified pre-dispatch cancel the live order is unlinked. Do not write
    // identifiers from the superseded cargo back onto the order.
    if (
      carrierShipment?.providerCode === SILA_SY_CODE &&
      actionTaken !== 'pre_dispatch_carrier_failure_unlocked'
    ) {
      const previousAwb = carrierShipment.trackingNumber ?? null;
      await this.persistSilaCarrierAwb(carrierShipment, outbound, omsOrder, event.rawPayload);
      await this.persistConfirmedSilaCourier(
        carrierShipment,
        outbound,
        omsOrder,
        event.rawPayload,
        previousAwb,
      );
    }

    // 6. Update Shipment Metadata if linked (skip if pre-dispatch already marked failed)
    if (carrierShipment && !(preOfd && isCarrierProblem)) {
      await this.prisma.carrierShipment.update({
        where: { id: carrierShipment.id },
        data: {
          // P-010: a carrier cancel on a parcel already coming back must not turn the return's
          // tracking status into "cancelled"; the raw carrier status is still kept below.
          ...(classificationReason === 'cancel_after_return_started'
            ? {}
            : { lastTrackingStatus: event.normalizedStatus }),
          originalCarrierStatus: event.originalCarrierStatus || event.eventType,
          originalCarrierDescription: event.eventDescription || event.notes || null,
          lastTrackingAt: new Date(),
        },
      });
      // A poll or a catch-up (which replays a poll payload) is not a webhook payload: no carrier cost is read from it.
      if (!context && !isPollEvent) await this.applyVerifiedCarrierCost(carrierShipment, event);
    }

    // 7. Audit log in OMS Order Events
    if (omsOrder && companyId) {
      await this.prisma.omsOrderEvent.create({
        data: {
          omsOrderId: omsOrder.id,
          companyId,
          eventType: `carrier.tracking.${event.normalizedStatus}`,
          createdBy: context?.actorId ?? omsOrder.createdBy,
          payload: {
            providerCode: event.providerCode,
            awb: trimmedAwb,
            eventType: event.eventType,
            actionTaken,
            ...(context ? { appliedAfterReleaseWindow: true, appliedBy: context.actorId } : {}),
            notes: event.notes,
            location: event.locationText,
            preOfd,
            classification,
            classificationReason,
          },
        },
      });

      this.realtime.emitOmsOrderEvent(companyId, {
        orderId: omsOrder.id,
        status: omsOrder.status,
        event: 'carrier.tracking_updated',
      });
    }

    this.logger.log(
      `Successfully processed tracking event for order=${omsOrder?.orderNumber ?? outbound?.orderNumber ?? trimmedAwb}: action=${actionTaken}`,
    );

    return {
      success: true,
      action: actionTaken,
      orderId: omsOrder?.id,
    };
  }

  /**
   * P-010 / D-152: may this polled return step change the order? Only while the parcel is out with the carrier
   * (or, for the hand-back, while its return is waiting), and never when staff, or a later carrier webhook,
   * already decided after it. Otherwise the poll is stored only, as before.
   */
  private async polledReturnStageToApply(
    event: NormalizedTrackingEvent,
    step: PolledReturnStage,
    omsOrder: { id: string; status: string; carrierUpdatesDisabledAt?: Date | null } | null,
    carrierShipment: { id: string; status?: string | null; supersededAt?: Date | string | null } | null,
  ): Promise<PolledReturnStage | null> {
    if (!omsOrder || !carrierShipment || !shouldApplyTrackingToOrder(carrierShipment)) return null;
    if (omsOrder.carrierUpdatesDisabledAt) return null;

    if (omsOrder.status === OmsOrderStatus.return_pending_receipt) {
      if (step !== 'returned_to_sender') return null;
      const waiting = await this.prisma.omsReturn.findFirst({
        where: { omsOrderId: omsOrder.id, status: { in: ['requested', 'approved'] } },
        orderBy: { createdAt: 'desc' },
        select: { carrierReturnStage: true },
      });
      if (!waiting || waiting.carrierReturnStage === 'returned_to_sender') return null;
    } else if (!CANCEL_STARTS_RETURN_FROM.has(omsOrder.status)) {
      return null;
    }
    if (await this.isCarrierWebhookDisabled(event.providerCode)) return null;

    // An answer without its own time cannot prove it is newer, so any earlier staff decision stands.
    const decided = await this.prisma.omsOrderEvent.findFirst({
      where: {
        omsOrderId: omsOrder.id,
        eventType: { in: [...RETURN_DECISION_EVENT_TYPES] },
        ...(event.timestamp ? { createdAt: { gt: event.timestamp } } : {}),
      },
      select: { id: true },
    });
    if (decided) return null;
    if (event.timestamp) {
      const later = await this.prisma.carrierShipmentEvent.findFirst({
        where: {
          carrierShipmentId: carrierShipment.id,
          sourceType: 'webhook',
          status: 'processed',
          normalizedStatus: { in: ['out_for_delivery', 'delivered'] },
          eventTimestamp: { gt: event.timestamp },
        },
        select: { id: true },
      });
      if (later) return null;
    }
    return step;
  }

  /**
   * Stores a verified carrier cost on the shipment only.
   * Never writes oms/outbound shippingFee (the client rate) or shippingQuotedPrice.
   */
  private async applyVerifiedCarrierCost(
    carrierShipment: { id: string; shippingCost?: unknown; currency?: string | null; shippingCostEventAt?: Date | null },
    event: NormalizedTrackingEvent,
  ): Promise<string> {
    // FIN-0036 / FIN-0213: shared with every other carrier cost write (USD equivalent + marker).
    return applyCarrierCostEvent(this.prisma, carrierShipment, event);
  }

  private async persistUnconfirmedProviderLookup(params: {
    event: NormalizedTrackingEvent;
    carrierShipment: any;
    omsOrder: any;
    trimmedAwb: string;
    payloadHash: string;
    rawPayload: unknown;
    classification?: CarrierEventClassification;
    classificationReason?: CarrierEventClassificationReason;
  }): Promise<{ success: boolean; action: string; orderId?: string; message?: string }> {
    const { event, carrierShipment, omsOrder, trimmedAwb, payloadHash, rawPayload } = params;
    const storedExternalEventId = event.externalEventId;
    await this.prisma.carrierShipmentEvent.create({
      data: {
        carrierShipmentId: carrierShipment?.id ?? null,
        providerCode: event.providerCode,
        externalEventId: storedExternalEventId,
        awb: trimmedAwb,
        eventType: event.eventType,
        normalizedStatus: event.normalizedStatus,
        status: 'processed',
        payloadHash,
        payload: rawPayload as any,
        processedAt: new Date(),
        omsOrderId: omsOrder?.id ?? null,
        classification: params.classification ?? null,
        classificationReason: params.classificationReason ?? null,
        // A shipment we did not delete ourselves vanished: staff should look (D-016 case 3).
        needsReview: params.classification === 'ambiguous' && !!omsOrder,
      },
    });
    if (carrierShipment?.id) {
      await this.prisma.carrierShipment.update({
        where: { id: carrierShipment.id },
        data: {
          lastTrackingAt: new Date(),
          lastErrorSafe: 'Provider lookup returned Shipment not found. Cancellation is not confirmed.',
          rawResultMeta: mergeShipmentRawMeta(carrierShipment.rawResultMeta, {
            babelLookup: {
              state: 'not_found' satisfies ShipmentLookupState,
              at: new Date().toISOString(),
              errorMessage: event.notes || 'Shipment not found',
            },
          }) as any,
        },
      });
    }
    return {
      success: true,
      action: 'provider_lookup_not_found',
      orderId: omsOrder?.id,
      message: 'Provider did not return this shipment. Cancellation is not confirmed.',
    };
  }

  async getLocalShipmentMovement(params: {
    shipment: {
      id: string;
      status?: string | null;
      supersededAt?: Date | string | null;
      trackingNumber?: string | null;
      externalAwb?: string | null;
      providerCode?: string | null;
      lastErrorSafe?: string | null;
    };
    providerName?: string | null;
  }): Promise<ShipmentTrackingResult> {
    const { shipment, providerName } = params;
    const shipmentState = inactiveShipmentState(shipment);
    const rows = await this.prisma.carrierShipmentEvent.findMany({
      where: { carrierShipmentId: shipment.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: MOVEMENT_ROW_SELECT,
    });
    const awb = (shipment.trackingNumber || shipment.externalAwb || '').trim();
    const historical =
      shipmentState === 'superseded'
        ? 'This shipment was replaced and is no longer the active carrier assignment.'
        : 'This shipment is no longer active. Historical AWB is kept for audit.';
    return {
      providerCode: shipment.providerCode || 'UNKNOWN',
      providerName: providerName || shipment.providerCode || 'Carrier',
      awb,
      // M1-01b (D-127): every row carries its EMDAD label; not-applied rows are marked.
      events: mergeStoredRows([], (await this.withMovementActorNames(rows)) as MovementRow[], {
        shipmentSuperseded: shipmentState === 'superseded',
        forLocalShipment: true,
      }),
      shipmentState,
      lookupState: 'ok',
      cancellationUnconfirmed: false,
      message: historical,
    };
  }

  /**
   * D-141 (owner 2026-12-16): the admin movement log names the staff account that added each staff
   * entry. The actor id is in the staff row's own small payload; carrier payloads are never loaded.
   */
  private async withMovementActorNames<R extends { id?: string | null; isCarrierEvent?: boolean | null; sourceType?: string | null }>(
    rows: R[],
  ): Promise<Array<R & { actorName?: string | null; commentForClient?: boolean | null }>> {
    const staffIds = rows
      .filter((r) => r.isCarrierEvent === false && r.sourceType !== 'system' && r.id)
      .map((r) => r.id as string);
    if (staffIds.length === 0) return rows;
    try {
      const payloads = await this.prisma.carrierShipmentEvent.findMany({
        where: { id: { in: staffIds } },
        select: { id: true, payload: true },
      });
      const actorOf = new Map<string, string>();
      // D-145: staff entries whose comment staff chose to show to the client.
      const sharedComment = new Set<string>();
      for (const p of payloads) {
        const payload = p.payload && typeof p.payload === 'object' ? (p.payload as Record<string, unknown>) : null;
        const actorId = payload?.actorId;
        if (typeof actorId === 'string' && actorId) actorOf.set(p.id, actorId);
        if (payload?.commentForClient === true) sharedComment.add(p.id);
      }
      const userIds = [...new Set(actorOf.values())];
      const users = userIds.length
        ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true, email: true } })
        : [];
      const nameOf = new Map(users.map((u) => [u.id, (u.fullName || '').trim() || u.email]));
      return rows.map((r) => {
        const actorId = r.id ? actorOf.get(r.id) : undefined;
        const shared = r.id ? sharedComment.has(r.id) : false;
        if (!actorId && !shared) return r;
        return {
          ...r,
          ...(actorId ? { actorName: nameOf.get(actorId) ?? null } : {}),
          ...(shared ? { commentForClient: true } : {}),
        };
      });
    } catch {
      // A name is a hint: never fail the movement log for it.
      return rows;
    }
  }

  /**
   * D-154: the newest movement card a client may see of each order of a list page, from the stored rows only (no
   * carrier call): the same rows, names and order rules as the order page, so the two never disagree. Two queries
   * for the whole page. `orders` must already be limited to what the user may see.
   */
  async latestStoredMovementFor(
    orders: ReadonlyArray<{ id: string; status: string; outboundOrderId?: string | null }>,
  ): Promise<Map<string, UnifiedShipmentMovementEvent>> {
    const latest = new Map<string, UnifiedShipmentMovementEvent>();
    if (orders.length === 0) return latest;
    const outboundIds = orders.map((o) => o.outboundOrderId).filter((v): v is string => Boolean(v));
    const shipments = outboundIds.length
      ? await this.prisma.carrierShipment.findMany({
          where: { outboundOrderId: { in: outboundIds } },
          orderBy: { createdAt: 'desc' },
          select: { id: true, outboundOrderId: true, status: true, supersededAt: true },
        })
      : [];
    // The current shipment, as on the order page: the newest active one, else the newest.
    const shipmentOf = new Map<string, string>();
    for (const o of orders) {
      const own = o.outboundOrderId ? shipments.filter((s) => s.outboundOrderId === o.outboundOrderId) : [];
      const current = own.find((s) => isActiveCarrierShipment(s)) ?? own[0];
      if (current) shipmentOf.set(o.id, current.id);
    }
    const shipmentIds = [...shipmentOf.values()];
    const rows = await this.prisma.carrierShipmentEvent.findMany({
      where: {
        status: { notIn: ['unmatched_awb', 'ignored_superseded', REMOVED_MOVEMENT_ROW_STATUS] },
        OR: [
          { omsOrderId: { in: orders.map((o) => o.id) } },
          ...(shipmentIds.length ? [{ carrierShipmentId: { in: shipmentIds } }] : []),
        ],
      },
      orderBy: { createdAt: 'desc' },
      select: { ...MOVEMENT_ROW_SELECT, omsOrderId: true, carrierShipmentId: true },
    });
    const byOrder = new Map<string, typeof rows>();
    const orderOfShipment = new Map([...shipmentOf].map(([orderId, shipmentId]) => [shipmentId, orderId]));
    for (const row of rows) {
      // A row of the current shipment, or a row of the order that belongs to no shipment (a staff entry).
      const orderId = row.carrierShipmentId ? orderOfShipment.get(row.carrierShipmentId) : row.omsOrderId;
      if (!orderId) continue;
      const list = byOrder.get(orderId);
      if (list) list.push(row);
      else byOrder.set(orderId, [row]);
    }
    for (const o of orders) {
      const own = currentShipmentRows(byOrder.get(o.id) ?? [], shipmentOf.has(o.id)).slice(0, 100);
      const events = confirmPolledReturnSteps(mergeStoredRows([], own as MovementRow[]), o.status);
      const top = events.find((e) => e.recordedOnly !== true);
      if (top) latest.set(o.id, top);
    }
    return latest;
  }

  /**
   * M1-01b (D-127): the order's movement log = the carrier timeline (live, or empty) + every stored row
   * of the order: staff entries (also for manual own-driver shipping, which has no carrier shipment),
   * store-only catch-up events and events received while a switch was off. D-186: only the current
   * shipment's journey (movement-current-shipment.ts). Safe to call on a result
   * that already merged the shipment's rows (rows are recognised by id).
   */
  async withStoredOrderMovement<T extends { events?: UnifiedShipmentMovementEvent[]; providerCode?: string | null }>(
    result: T,
    params: { omsOrderId: string; shipmentId?: string | null; providerCode?: string | null },
  ): Promise<T> {
    const rows = await this.prisma.carrierShipmentEvent.findMany({
      where: {
        status: { notIn: ['unmatched_awb', 'ignored_superseded', REMOVED_MOVEMENT_ROW_STATUS] },
        OR: [
          {
            omsOrderId: params.omsOrderId,
            ...(params.shipmentId
              ? { OR: [{ carrierShipmentId: params.shipmentId }, { carrierShipmentId: null }] }
              : { carrierShipmentId: null }),
          },
          ...(params.shipmentId ? [{ carrierShipmentId: params.shipmentId }] : []),
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { ...MOVEMENT_ROW_SELECT, carrierShipmentId: true },
    });
    const own = currentShipmentRows(rows, Boolean(params.shipmentId));
    const live = labelLiveEvents(params.providerCode ?? result.providerCode, [...(result.events ?? [])]);
    const events = mergeStoredRows(live, (await this.withMovementActorNames(own)) as MovementRow[]);
    return { ...result, events: withoutBackwardSteps(events) };
  }

  /**
   * True while goods are still in warehouse (not yet shipped / OFD / failed / delivered).
   */
  isPreOfd(omsStatus?: string | null, outboundStatus?: string | null): boolean {
    if (omsStatus && LEFT_WAREHOUSE_STATUSES.has(omsStatus)) return false;
    if (outboundStatus && LEFT_WAREHOUSE_STATUSES.has(outboundStatus)) return false;
    return true;
  }

  /**
   * Carrier cancelled/failed before goods left the warehouse:
   * supersede shipment, undo confirm, unlock shipping, flag batch row red.
   */
  private async handlePreDispatchCarrierFailure(params: {
    event: NormalizedTrackingEvent;
    omsOrder: any;
    outbound: any;
    carrierShipment: any;
    trimmedAwb: string;
  }): Promise<string> {
    const { event, omsOrder, outbound, carrierShipment, trimmedAwb } = params;
    const reason =
      (event.returnReason || event.notes || event.originalCarrierStatus || event.eventType || 'cancelled')
        .toString()
        .trim()
        .slice(0, 400);
    const carrierLabel =
      (omsOrder.carrier || outbound?.carrier || event.providerCode || 'Carrier').toString().trim();
    const issueNote =
      `Provider cancelled: ${reason} | Carrier: ${carrierLabel} | AWB: ${trimmedAwb}`.slice(0, 500);

    const now = new Date();
    if (carrierShipment) {
      await this.prisma.carrierShipment.update({
        where: { id: carrierShipment.id },
        data: {
          status: CarrierShipmentStatus.failed,
          supersededAt: now,
          lastTrackingStatus: event.normalizedStatus,
          lastTrackingAt: now,
          lastErrorSafe: issueNote,
          nextPollAt: null,
        },
      });
    }

    // Mark any other created shipments on this outbound as failed too.
    if (outbound?.id) {
      await this.prisma.carrierShipment.updateMany({
        where: {
          outboundOrderId: outbound.id,
          status: CarrierShipmentStatus.created,
          ...(carrierShipment ? { id: { not: carrierShipment.id } } : {}),
        },
        data: {
          status: CarrierShipmentStatus.failed,
          supersededAt: now,
          lastErrorSafe: issueNote,
          nextPollAt: null,
        },
      });
    }

    const unlink = carrierUnlinkPatch();
    if (outbound?.id && mayUnlockToShippingDetails(omsOrder.status)) {
      const outboundData: Record<string, unknown> = {
        ...unlink,
        status: outboundStatusAfterPreDispatchUnlock(outbound.status),
      };
      await this.prisma.outboundOrder.update({
        where: { id: outbound.id },
        data: outboundData,
      });
    }

    if (mayUnlockToShippingDetails(omsOrder.status)) {
      await this.prisma.omsOrder.update({
        where: { id: omsOrder.id },
        data: {
          ...unlink,
          status: omsStatusAfterPreDispatchUnlock(omsOrder.status),
        },
      });
    }

    // Auto-flag every active batch membership for this order (red row).
    await this.prisma.omsBatchOrder.updateMany({
      where: {
        omsOrderId: omsOrder.id,
        removedAt: null,
      },
      data: { issueNote },
    });

    this.logger.warn(
      `Pre-dispatch carrier failure for order=${omsOrder.orderNumber} awb=${trimmedAwb}: unlocked shipping + batch issueNote`,
    );

    return 'pre_dispatch_carrier_failure_unlocked';
  }

  /**
   * Polls live tracking status for an active shipment by AWB and STORES it in the movement log.
   * M1-01b (D-127.1): polling never changes an order; only an enabled webhook or staff do. The one exception
   * is a Babel / Joud return step (P-010, D-152).
   */
  async syncShipmentByAwb(
    awb: string,
    providerCode?: string,
  ): Promise<{ success: boolean; event?: NormalizedTrackingEvent; message?: string }> {
    const trimmed = awb.trim();
    if (!trimmed) return { success: false, message: 'AWB required' };

    const shipment = await this.prisma.carrierShipment.findFirst({
      where: {
        OR: shipmentLookupOr(trimmed),
      },
      include: {
        provider: {
          include: { connection: true },
        },
        outboundOrder: { select: { omsOrder: { select: { carrierUpdatesDisabledAt: true } } } },
      },
    });

    if (!shipment) {
      return { success: false, message: 'Shipment not found for this AWB' };
    }
    // FIN-0209 (Q-34): stopped carrier updates also stop polling.
    if (shipment.outboundOrder?.omsOrder?.carrierUpdatesDisabledAt) {
      return { success: false, message: 'Carrier updates are stopped for this order.' };
    }

    if (isRetiredCarrier(shipment.providerCode)) return { success: false, message: RETIRED_CARRIER_MESSAGE };

    // M1-01b (FIN-0220): a carrier whose "Webhook updates" switch is off is not polled either.
    if ((shipment.provider as { webhooksEnabled?: boolean } | null)?.webhooksEnabled === false) {
      return { success: false, message: 'Webhook updates are switched off for this carrier.' };
    }

    const code = providerCode || shipment.providerCode;
    const adapter = this.registry.get(code);
    if (!adapter || !adapter.pollTracking) {
      return { success: false, message: `Provider ${code} does not support tracking polling.` };
    }

    const connection = shipment.provider.connection;
    if (!connection || connection.status !== 'connected' || !connection.encryptedUsername) {
      return { success: false, message: `Provider ${code} is not connected.` };
    }

    const credentials: ShippingCredentials = {
      username: this.encryption.decrypt(connection.encryptedUsername),
      password: connection.encryptedPassword ? this.encryption.decrypt(connection.encryptedPassword) : '',
    };

    const trackingEvent = await adapter.pollTracking(credentials, trimmed);
    if (!trackingEvent) {
      return { success: false, message: 'No new tracking information returned by provider.' };
    }
    trackingEvent.costSource = 'poll';
    // M1-01b (D-127.1): a poll is store-only (D-152: except a Babel / Joud return step).
    trackingEvent.sourceType = 'poll';

    const result = await this.processTrackingEvent(trackingEvent);
    return {
      success: result.success,
      event: trackingEvent,
      message: result.action,
    };
  }

  /**
   * Retrieves shipment movement events from the integrated carrier API.
   * Gracefully falls back when provider is not configured or fails.
   */
  async getShipmentTrackingHistory(params: {
    awb: string;
    providerCode?: string | null;
    carrierName?: string | null;
  }): Promise<ShipmentTrackingResult> {
    const trimmed = (params.awb || '').trim();
    if (!trimmed) {
      return {
        providerCode: params.providerCode || 'UNKNOWN',
        providerName: params.carrierName || 'Unknown Carrier',
        awb: '',
        events: [],
        message: 'لا توجد بيانات لحركة الشحنة حالياً.',
      };
    }

    let code = (params.providerCode || '').toUpperCase().trim();
    const carrierName = (params.carrierName || '').toLowerCase().trim();

    if (!code) {
      if (carrierName.includes('babel')) {
        code = 'BABEL_EXPRESS';
      } else if (
        carrierName.includes('sila') ||
        carrierName.includes('مسارات') ||
        carrierName.includes('ترابط') ||
        carrierName.includes('ديليفرو') ||
        carrierName.includes('masarat')
      ) {
        code = 'SILA_SY';
      }
    }

    if (!code) {
      const shipment = await this.prisma.carrierShipment.findFirst({
        where: {
          OR: shipmentLookupOr(trimmed),
        },
        select: { providerCode: true },
      });
      if (shipment?.providerCode) {
        code = shipment.providerCode;
      }
    }

    if (!code) {
      return {
        providerCode: 'UNKNOWN',
        providerName: params.carrierName || 'Carrier',
        awb: trimmed,
        events: [],
        message: 'لا توجد بيانات لحركة الشحنة من الناقل.',
      };
    }

    let adapter;
    try {
      adapter = this.registry.get(code);
    } catch {
      return {
        providerCode: code,
        providerName: params.carrierName || code,
        awb: trimmed,
        events: [],
        message: 'لا توجد بيانات لحركة الشحنة من الناقل.',
      };
    }

    if (!adapter || !adapter.getTrackingHistory) {
      return {
        providerCode: code,
        providerName: params.carrierName || code,
        awb: trimmed,
        events: [],
        message: 'لا توجد بيانات لحركة الشحنة من الناقل.',
      };
    }

    const connection = await this.prisma.shippingProviderConnection.findFirst({
      where: { provider: { code } },
    });

    if (!connection || connection.status !== 'connected' || !connection.encryptedUsername) {
      return {
        providerCode: code,
        providerName: params.carrierName || code,
        awb: trimmed,
        events: [],
        message: 'الناقل غير متصل بالنظام حالياً.',
      };
    }

    try {
      const credentials: ShippingCredentials = {
        username: this.encryption.decrypt(connection.encryptedUsername),
        password: connection.encryptedPassword ? this.encryption.decrypt(connection.encryptedPassword) : '',
      };

      const result = await adapter.getTrackingHistory(credentials, trimmed);
      if (!result) {
        return {
          providerCode: code,
          providerName: params.carrierName || code,
          awb: trimmed,
          events: [],
          message: 'لا توجد بيانات لحركة الشحنة من الناقل.',
        };
      }
      const withHistory = await this.withSilaAlternateHistory(
        adapter,
        credentials,
        code,
        trimmed,
        result,
      );
      return this.finalizeTrackingHistoryIdentity(code, trimmed, params.carrierName, withHistory);
    } catch (err: any) {
      this.logger.error(`Error querying tracking history for awb=${trimmed}, provider=${code}: ${err?.message}`);
      return {
        providerCode: code,
        providerName: params.carrierName || code,
        awb: trimmed,
        events: [],
        error: 'تعذر الحصول على حركة الشحنة من الناقل حالياً.',
      };
    }
  }

  /**
   * FIN-0208: the carrier moved a Delivered order back (in transit, out for delivery or failed)
   * with an event dated after our delivery time. Events without their own time, or older than the
   * delivery, stay blocked as regressions (out-of-order webhooks).
   */
  private isDeliveredCorrection(
    omsOrder: any,
    event: NormalizedTrackingEvent,
    classification: CarrierEventClassification,
  ): boolean {
    if (omsOrder.status !== OmsOrderStatus.delivered) return false;
    if (classification !== 'post_handover') return false;
    if (!['in_transit', 'out_for_delivery', 'delivery_failed'].includes(event.normalizedStatus)) return false;
    if (!event.timestamp || !omsOrder.deliveredAt) return false;
    const at = new Date(event.timestamp).getTime();
    const deliveredAt = new Date(omsOrder.deliveredAt).getTime();
    return Number.isFinite(at) && Number.isFinite(deliveredAt) && at > deliveredAt;
  }

  /**
   * Milestone 6: stores the carrier event on the order without applying it (cancelled order,
   * updates stopped, ambiguous event, or a correction already applied in its own transaction).
   * A flagged event is shown to staff on the order page and notified to super_admin / wh_manager.
   */
  private async recordCarrierEventOnly(params: {
    event: NormalizedTrackingEvent;
    carrierShipment: any;
    omsOrder: any;
    companyId: string | null | undefined;
    trimmedAwb: string;
    payloadHash: string;
    rawPayload: unknown;
    classification: CarrierEventClassification;
    classificationReason: CarrierEventClassificationReason;
    status: string;
    actionTaken: string;
    flag: boolean;
    flagTitle?: string;
    message?: string;
    /** Keep the shipment's last carrier status current (only when the event was applied). */
    updateShipment?: boolean;
    context?: TrackingApplyContext;
  }): Promise<{ success: boolean; action: string; orderId?: string; message?: string }> {
    const { event, carrierShipment, omsOrder, companyId, trimmedAwb } = params;
    const storedExternalEventId = event.deliveryId
      ? `sila-delivery:${event.deliveryId}`
      : event.externalEventId;
    await this.prisma.carrierShipmentEvent.create({
      data: {
        carrierShipmentId: carrierShipment?.id ?? null,
        providerCode: event.providerCode,
        externalEventId: storedExternalEventId,
        awb: trimmedAwb,
        eventType: event.eventType,
        normalizedStatus: event.normalizedStatus,
        originalCarrierStatus: event.originalCarrierStatus || event.eventType,
        eventDescription: event.eventDescription || event.notes || null,
        eventTimestamp: event.timestamp || new Date(),
        sourceType: event.sourceType || 'webhook',
        isCarrierEvent: event.isCarrierEvent ?? true,
        locationText: event.locationText || null,
        notes: params.context?.note || event.notes || null,
        status: params.status,
        payloadHash: params.payloadHash,
        payload: params.rawPayload as any,
        processedAt: new Date(),
        omsOrderId: omsOrder?.id ?? null,
        classification: params.classification,
        classificationReason: params.classificationReason,
        needsReview: params.flag,
      },
    });

    if (params.updateShipment && carrierShipment?.id) {
      await this.prisma.carrierShipment.update({
        where: { id: carrierShipment.id },
        data: {
          lastTrackingStatus: event.normalizedStatus,
          originalCarrierStatus: event.originalCarrierStatus || event.eventType,
          originalCarrierDescription: event.eventDescription || event.notes || null,
          lastTrackingAt: new Date(),
        },
      });
    }

    if (omsOrder && companyId) {
      await this.prisma.omsOrderEvent.create({
        data: {
          omsOrderId: omsOrder.id,
          companyId,
          eventType: `carrier.tracking.${event.normalizedStatus}`,
          createdBy: params.context?.actorId ?? omsOrder.createdBy,
          payload: {
            providerCode: event.providerCode,
            awb: trimmedAwb,
            eventType: event.eventType,
            actionTaken: params.actionTaken,
            ...(params.context ? { appliedAfterReleaseWindow: true, appliedBy: params.context.actorId } : {}),
            notes: event.notes,
            location: event.locationText,
            classification: params.classification,
            classificationReason: params.classificationReason,
            recordedOnly: params.actionTaken !== 'delivery_corrected_by_carrier',
            flagged: params.flag,
          },
        },
      });

      if (params.flag) {
        try {
          await notifyCarrierEventFlag(this.prisma as unknown as Prisma.TransactionClient, {
            omsOrderId: omsOrder.id,
            companyId,
            orderNumber: omsOrder.orderNumber,
            title: params.flagTitle || 'Carrier event needs a decision',
            body: `${event.originalCarrierStatus || event.eventType}. ${
              CLASSIFICATION_REASON_TEXT[params.classificationReason]
            } ${params.message ?? 'Nothing was changed automatically.'}`,
          });
        } catch (err) {
          this.logger.warn(`Could not notify staff about a flagged carrier event: ${(err as Error).message}`);
        }
      }

      this.realtime.emitOmsOrderEvent(companyId, {
        orderId: omsOrder.id,
        status: omsOrder.status,
        event: 'carrier.tracking_updated',
      });
    }

    this.logger.log(
      `Carrier event ${params.actionTaken} for order=${omsOrder?.orderNumber ?? trimmedAwb} (${params.classification}: ${params.classificationReason})`,
    );
    return {
      success: true,
      action: params.actionTaken,
      orderId: omsOrder?.id,
      ...(params.message ? { message: params.message } : {}),
    };
  }

  /**
   * One Sila cancel PUT from an operator action. Repeat while pending is GET-only.
   */
  async requestSilaCancel(params: {
    outboundOrderId?: string | null;
    orderNumber?: string | null;
  }): Promise<ShippingCancelResult | null> {
    if (!params.outboundOrderId) return null;
    const shipment = await this.prisma.carrierShipment.findFirst({
      where: {
        outboundOrderId: params.outboundOrderId,
        providerCode: SILA_SY_CODE,
        status: CarrierShipmentStatus.created,
      },
      orderBy: { createdAt: 'desc' },
      include: { provider: { include: { connection: true } } },
    });
    if (!shipment) return null;

    const silaId = (shipment.externalAwb || '').trim();
    if (!silaId) {
      return {
        outcome: 'refused',
        errorCode: 'missing_sila_id',
        message: 'This Sila shipment has no cargo id yet, so it cannot be cancelled at Sila.',
      };
    }

    const pending = readSilaCancelMeta(shipment.rawResultMeta);
    const credentials = this.credentialsFromConnection(shipment.provider.connection);
    const adapter = this.registry.get(SILA_SY_CODE);
    if (!credentials || !adapter) {
      return {
        outcome: 'refused',
        errorCode: 'sila_not_connected',
        message: 'Sila-SY is not connected.',
      };
    }

    if (pending?.state === 'pending_confirmation') {
      if (!adapter.pollTracking) {
        return {
          outcome: 'pending_confirmation',
          courierCancel: pending.courierCancel,
          message: pending.message || 'Cancellation is still waiting for the courier.',
        };
      }
      const latest = await adapter.pollTracking(credentials, silaId);
      const cargoStatus = String(
        (latest?.rawPayload as { status?: string } | null)?.status ||
          latest?.originalCarrierStatus ||
          '',
      ).toLowerCase();
      // Guide: cargo.cancelled after pending_confirmation is not courier confirmation.
      return {
        outcome: 'pending_confirmation',
        courierCancel: pending.courierCancel,
        cargoStatus,
        message:
          pending.message ||
          'Cancellation is still waiting for the courier. The OMS order is not cancelled.',
      };
    }

    if (!adapter.cancelShipment) {
      return {
        outcome: 'refused',
        errorCode: 'cancel_unsupported',
        message: 'Sila cancel is not available.',
      };
    }

    const result = await adapter.cancelShipment(credentials, silaId);
    if (result.outcome === 'pending_confirmation') {
      await this.writeSilaCancelMeta(shipment.id, shipment.rawResultMeta, {
        state: 'pending_confirmation',
        courierCancel: result.courierCancel,
        message: result.message,
        at: new Date().toISOString(),
      });
    } else if (result.outcome === 'cancelled' || result.outcome === 'already_cancelled') {
      await this.writeSilaCancelMeta(shipment.id, shipment.rawResultMeta, {
        state: result.outcome,
        courierCancel: result.courierCancel,
        message: result.message,
        at: new Date().toISOString(),
      });
    }
    return result;
  }

  async clearSilaCancelMeta(carrierShipmentId: string, previous: unknown): Promise<void> {
    await this.writeSilaCancelMeta(carrierShipmentId, previous, null);
  }

  private async writeSilaCancelMeta(
    carrierShipmentId: string,
    previous: unknown,
    silaCancel: SilaCancelMeta | null,
  ): Promise<void> {
    const latest = await this.prisma.carrierShipment.findUnique({
      where: { id: carrierShipmentId },
      select: { rawResultMeta: true },
    });
    await this.prisma.carrierShipment.update({
      where: { id: carrierShipmentId },
      data: {
        rawResultMeta: withSilaCancelMeta(
          latest?.rawResultMeta ?? previous,
          {},
          silaCancel,
        ) as object,
      },
    });
  }

  /**
   * Cancel an active carrier shipment for an OMS order.
   * If the carrier confirms cancellation, the order returns to Ready to Ship / Shipping Details.
   * If the carrier does not support cancel or refuses, state remains unchanged.
   */
  /**
   * Owner 2026-12-12: cancelling in EMDAD never depends on the carrier. The carrier is asked first;
   * when it refuses, is down, no longer has the shipment, or is not connected, the admin's "cancel
   * locally" (force) still releases the order, and the carrier's answer is kept in the reason.
   * An order already past shipping preparation is still refused.
   */
  async cancelCarrierShipmentForOrder(params: {
    omsOrderId: string;
    user: { id: string; role: string; companyId?: string | null };
    reason?: string;
    force?: boolean;
  }): Promise<CancelShipmentResult> {
    const attempt = await this.cancelViaCarrier(params);
    if (attempt.success || !params.force) return attempt;
    if (attempt.errorCode === 'invalid_status' || attempt.errorCode === 'no_active_shipment') return attempt;

    const omsOrder = await this.prisma.omsOrder.findUnique({
      where: { id: params.omsOrderId },
      include: {
        outboundOrder: {
          include: {
            carrierShipments: {
              where: { supersededAt: null },
              orderBy: { createdAt: 'desc' },
              include: { provider: { include: { connection: true } } },
            },
          },
        },
      },
    });
    const outbound = omsOrder?.outboundOrder;
    const activeShipment = outbound?.carrierShipments?.find((cs) => isActiveCarrierShipment(cs));
    if (!omsOrder || !outbound || !activeShipment) return attempt;

    const carrierSaid = attempt.message?.trim() || attempt.errorCode || attempt.status;
    const carrierName = attempt.carrierName || attempt.providerCode || activeShipment.providerCode;
    await this.applyConfirmedShipmentCancellation({
      omsOrder,
      outbound,
      carrierShipment: activeShipment,
      user: params.user,
      reason: `${params.reason?.trim() || 'Cancelled locally in EMDAD by admin'} (carrier ${carrierName} said: ${carrierSaid})`,
    });
    return {
      ...attempt,
      success: true,
      status: 'cancelled',
      message: `Cancelled in EMDAD only. ${carrierName} said: ${carrierSaid}. If the shipment still exists at ${carrierName}, cancel it in their portal too.`,
      errorCode: undefined,
    };
  }

  private async cancelViaCarrier(params: {
    omsOrderId: string;
    user: { id: string; role: string; companyId?: string | null };
    reason?: string;
    force?: boolean;
  }): Promise<CancelShipmentResult> {
    const { omsOrderId, user, reason, force } = params;
    if (
      user.role !== 'super_admin' &&
      user.role !== 'wh_manager' &&
      user.role !== 'wh_operator'
    ) {
      throw new ForbiddenException(
        'Shipment cancellation is restricted to warehouse staff and administrators.',
      );
    }

    const omsOrder = await this.prisma.omsOrder.findUnique({
      where: { id: omsOrderId },
      include: {
        outboundOrder: {
          include: {
            carrierShipments: {
              where: { supersededAt: null },
              orderBy: { createdAt: 'desc' },
              include: { provider: { include: { connection: true } } },
            },
          },
        },
      },
    });

    if (!omsOrder) {
      throw new NotFoundException(`Order with ID ${omsOrderId} not found.`);
    }

    if (user.role !== 'super_admin' && user.companyId && omsOrder.companyId !== user.companyId) {
      throw new ForbiddenException('You do not have access to this order.');
    }

    if (!mayUnlockToShippingDetails(omsOrder.status)) {
      return {
        success: false,
        status: 'refused',
        message: `Cannot cancel shipment: order is in status "${omsOrder.status}" and has already progressed past shipment preparation.`,
        orderId: omsOrder.id,
        orderNumber: omsOrder.orderNumber,
        errorCode: 'invalid_status',
      };
    }

    const outbound = omsOrder.outboundOrder;
    const activeShipment = outbound?.carrierShipments?.find((cs) =>
      isActiveCarrierShipment(cs),
    );

    if (!activeShipment) {
      return {
        success: false,
        status: 'refused',
        message: 'Order does not have an active carrier shipment to cancel.',
        orderId: omsOrder.id,
        orderNumber: omsOrder.orderNumber,
        errorCode: 'no_active_shipment',
      };
    }

    const providerCode = activeShipment.providerCode;
    const awb = activeShipment.externalAwb || activeShipment.trackingNumber;
    const resolvedCarrierName =
      resolveShippingCarrierName({
        carrier: omsOrder.carrier,
        shippingProviderCode: providerCode,
        shippingServiceId: omsOrder.shippingServiceId || outbound?.shippingServiceId,
        outboundOrder: outbound,
      }) ||
      displayNameForProviderCode(providerCode) ||
      providerCode;

    if (providerCode === 'manual' || !providerCode) {
      await this.applyConfirmedShipmentCancellation({
        omsOrder,
        outbound,
        carrierShipment: activeShipment,
        user,
        reason: reason || 'Manual shipment cancelled by admin',
      });
      return {
        success: true,
        status: 'cancelled',
        message: 'Manual shipment cancelled successfully. Order returned to Shipping Details.',
        orderId: omsOrder.id,
        orderNumber: omsOrder.orderNumber,
        providerCode,
        carrierName: resolvedCarrierName,
        awb,
      };
    }

    if (isRetiredCarrier(providerCode)) {
      return {
        success: false,
        status: 'refused',
        message: RETIRED_CARRIER_MESSAGE,
        orderId: omsOrder.id,
        orderNumber: omsOrder.orderNumber,
        errorCode: 'retired_carrier',
      };
    }
    const adapter = this.registry.get(providerCode);
    const credentials = this.credentialsFromConnection(activeShipment.provider?.connection);

    if (providerCode === SILA_SY_CODE) {
      const silaCancel = await this.requestSilaCancel({
        outboundOrderId: outbound!.id,
        orderNumber: omsOrder.orderNumber,
      });

      if (!silaCancel) {
        return {
          success: false,
          status: 'error',
          message: 'Failed to initiate cancellation with Sila-SY.',
          orderId: omsOrder.id,
          orderNumber: omsOrder.orderNumber,
          providerCode,
          carrierName: resolvedCarrierName,
          awb,
          errorCode: 'sila_failed',
        };
      }

      if (silaCancel.outcome === 'pending_confirmation') {
        return {
          success: false,
          status: 'pending_confirmation',
          message:
            silaCancel.message ||
            'Cancellation was submitted to Sila and is waiting for courier confirmation. The shipment remains active until confirmed.',
          orderId: omsOrder.id,
          orderNumber: omsOrder.orderNumber,
          providerCode,
          carrierName: resolvedCarrierName,
          awb,
          errorCode: 'pending_courier_confirmation',
        };
      }

      if (silaCancel.outcome === 'refused' || silaCancel.outcome === 'retry') {
        return {
          success: false,
          status: 'refused',
          message: silaCancel.message || 'Sila refused cancellation.',
          orderId: omsOrder.id,
          orderNumber: omsOrder.orderNumber,
          providerCode,
          carrierName: resolvedCarrierName,
          awb,
          errorCode: silaCancel.errorCode || 'sila_refused',
        };
      }

      await this.applyConfirmedShipmentCancellation({
        omsOrder,
        outbound,
        carrierShipment: activeShipment,
        user,
        reason: reason || `Sila cancellation confirmed (${silaCancel.courierCancel || 'confirmed'})`,
        cancelResult: silaCancel,
      });

      return {
        success: true,
        status: 'cancelled',
        message: 'Sila shipment cancelled successfully. Order returned to Shipping Details.',
        orderId: omsOrder.id,
        orderNumber: omsOrder.orderNumber,
        providerCode,
        carrierName: resolvedCarrierName,
        awb,
      };
    }

    if (!adapter || !adapter.cancelShipment) {
      const provName = displayNameForProviderCode(providerCode) || adapter?.code || providerCode;
      if (force) {
        await this.applyConfirmedShipmentCancellation({
          omsOrder,
          outbound,
          carrierShipment: activeShipment,
          user,
          reason: reason || `Manual WMS shipment release by admin (${provName} automated cancel unsupported)`,
        });
        return {
          success: true,
          status: 'cancelled',
          message: `${provName} shipment cancelled manually in WMS. Order returned to Shipping Details.`,
          orderId: omsOrder.id,
          orderNumber: omsOrder.orderNumber,
          providerCode,
          carrierName: resolvedCarrierName,
          awb,
        };
      }
      return {
        success: false,
        status: 'unsupported',
        message: `${provName} does not support automated cancellation via API. Please cancel the shipment directly in the ${provName} portal.`,
        orderId: omsOrder.id,
        orderNumber: omsOrder.orderNumber,
        providerCode,
        carrierName: resolvedCarrierName,
        awb,
        errorCode: 'cancel_unsupported',
      };
    }

    if (!credentials) {
      return {
        success: false,
        status: 'error',
        message: `Provider ${providerCode} is not connected or credentials are missing.`,
        orderId: omsOrder.id,
        orderNumber: omsOrder.orderNumber,
        providerCode,
        carrierName: resolvedCarrierName,
        awb,
        errorCode: 'provider_not_connected',
      };
    }

    try {
      const cancelResult = await adapter.cancelShipment(credentials, awb || '');
      if (cancelResult.outcome === 'cancelled' || cancelResult.outcome === 'already_cancelled') {
        await this.applyConfirmedShipmentCancellation({
          omsOrder,
          outbound,
          carrierShipment: activeShipment,
          user,
          reason: reason || cancelResult.message || 'Carrier cancellation confirmed',
          cancelResult,
        });

        return {
          success: true,
          status: 'cancelled',
          message: cancelResult.message || 'Shipment cancelled successfully. Order returned to Shipping Details.',
          orderId: omsOrder.id,
          orderNumber: omsOrder.orderNumber,
          providerCode,
          carrierName: resolvedCarrierName,
          awb,
        };
      }

      if (cancelResult.outcome === 'pending_confirmation') {
        return {
          success: false,
          status: 'pending_confirmation',
          message: cancelResult.message || 'Cancellation is pending carrier confirmation.',
          orderId: omsOrder.id,
          orderNumber: omsOrder.orderNumber,
          providerCode,
          carrierName: resolvedCarrierName,
          awb,
          errorCode: 'pending_confirmation',
        };
      }

      // FIN-0206: when Babel refuses the delete, the admin may still release the shipment locally
      // after cancelling it in the Babel portal (the same manual release as before deleteShipment).
      const manualReleaseAllowed =
        cancelResult.errorCode === 'cancel_unsupported' ||
        (cancelResult.outcome === 'refused' && providerCode === BABEL_EXPRESS_CODE);
      if (manualReleaseAllowed) {
        if (force) {
          await this.applyConfirmedShipmentCancellation({
            omsOrder,
            outbound,
            carrierShipment: activeShipment,
            user,
            reason: reason || `Manual WMS shipment release by admin (${providerCode} automated cancel unsupported)`,
            cancelResult,
          });
          return {
            success: true,
            status: 'cancelled',
            message: `${providerCode} shipment cancelled manually in WMS. Order returned to Shipping Details.`,
            orderId: omsOrder.id,
            orderNumber: omsOrder.orderNumber,
            providerCode,
            carrierName: resolvedCarrierName,
            awb,
          };
        }
      }

      return {
        success: false,
        status: cancelResult.errorCode === 'cancel_unsupported' ? 'unsupported' : 'refused',
        message: cancelResult.message || 'Carrier refused cancellation.',
        orderId: omsOrder.id,
        orderNumber: omsOrder.orderNumber,
        providerCode,
        carrierName: resolvedCarrierName,
        awb,
        errorCode: cancelResult.errorCode || 'carrier_refused',
      };
    } catch (err: any) {
      this.logger.error(`Error requesting cancellation for order ${omsOrder.orderNumber}: ${err.message}`, err.stack);
      return {
        success: false,
        status: 'error',
        message: `Carrier cancellation request failed: ${err.message}`,
        orderId: omsOrder.id,
        orderNumber: omsOrder.orderNumber,
        providerCode,
        awb,
        errorCode: 'api_error',
      };
    }
  }

  private async applyConfirmedShipmentCancellation(params: {
    omsOrder: any;
    outbound: any;
    carrierShipment: any;
    user: { id: string; role: string; companyId?: string | null };
    reason: string;
    cancelResult?: any;
  }): Promise<void> {
    const { omsOrder, outbound, carrierShipment, user, reason, cancelResult } = params;
    const now = new Date();
    const unlink = carrierUnlinkPatch();

    await this.prisma.$transaction(async (tx) => {
      await tx.carrierShipment.update({
        where: { id: carrierShipment.id },
        data: {
          status: CarrierShipmentStatus.failed,
          supersededAt: now,
          lastTrackingStatus: 'cancelled',
          lastTrackingAt: now,
          lastErrorSafe: `Manually cancelled by admin: ${reason}`.slice(0, 500),
          nextPollAt: null,
          rawResultMeta: cancelResult
            ? (mergeShipmentRawMeta(carrierShipment.rawResultMeta, { cancelResult, cancelledAt: now.toISOString() }) as object)
            : carrierShipment.rawResultMeta,
        },
      });

      if (outbound?.id) {
        await tx.carrierShipment.updateMany({
          where: {
            outboundOrderId: outbound.id,
            status: { in: [CarrierShipmentStatus.created, CarrierShipmentStatus.pending] },
            id: { not: carrierShipment.id },
          },
          data: {
            status: CarrierShipmentStatus.failed,
            supersededAt: now,
            lastErrorSafe: `Superseded by cancellation of shipment ${carrierShipment.id}`,
            nextPollAt: null,
          },
        });
      }

      const payloadHash = crypto
        .createHash('sha256')
        .update(JSON.stringify({ carrierShipmentId: carrierShipment.id, cancelledAt: now.toISOString(), cancelledBy: user.id }))
        .digest('hex');

      await tx.carrierShipmentEvent.create({
        data: {
          carrierShipmentId: carrierShipment.id,
          providerCode: carrierShipment.providerCode,
          externalEventId: `cancel:${carrierShipment.id}:${now.getTime()}`,
          awb: carrierShipment.externalAwb || carrierShipment.trackingNumber,
          eventType: 'shipment.cancelled',
          normalizedStatus: 'cancelled',
          sourceType: 'manual',
          isCarrierEvent: false,
          eventTimestamp: now,
          notes: `Cancelled by ${user.role}: ${reason}`,
          payloadHash,
          payload: {
            cancelledBy: user.id,
            userRole: user.role,
            reason,
            cancelResult: cancelResult ?? null,
          },
        },
      });

      if (outbound?.id) {
        await tx.outboundOrder.update({
          where: { id: outbound.id },
          data: {
            ...unlink,
            status: OutboundOrderStatus.waiting_for_shipping_details,
          },
        });
      }

      await tx.omsOrder.update({
        where: { id: omsOrder.id },
        data: {
          ...unlink,
          status: OmsOrderStatus.ready_to_ship,
        },
      });

      await tx.omsOrderEvent.create({
        data: {
          omsOrderId: omsOrder.id,
          companyId: omsOrder.companyId,
          eventType: 'shipment.cancelled',
          createdBy: user.id,
          payload: {
            providerCode: carrierShipment.providerCode,
            awb: carrierShipment.externalAwb || carrierShipment.trackingNumber,
            reason,
            carrierShipmentId: carrierShipment.id,
            cancelledAt: now.toISOString(),
          },
        },
      });

      await tx.omsBatchOrder.updateMany({
        where: { omsOrderId: omsOrder.id, removedAt: null },
        data: {
          issueNote: `Shipment cancelled (${carrierShipment.providerCode}): order returned to Shipping Details.`,
        },
      });
    });

    this.realtime.emitOmsOrderEvent(omsOrder.companyId, {
      orderId: omsOrder.id,
      status: OmsOrderStatus.ready_to_ship,
      event: 'shipment.cancelled',
    });
  }

  private credentialsFromConnection(
    connection: {
      status?: string | null;
      encryptedUsername?: string | null;
      encryptedPassword?: string | null;
    } | null,
  ): ShippingCredentials | null {
    if (!connection || connection.status !== 'connected' || !connection.encryptedUsername) {
      return null;
    }
    return {
      username: this.encryption.decrypt(connection.encryptedUsername),
      password: connection.encryptedPassword
        ? this.encryption.decrypt(connection.encryptedPassword)
        : '',
    };
  }

  /**
   * Pull the live Sila cargo and store the courier AWB only.
   * Does not run processTrackingEvent, so OMS/outbound status is unchanged.
   */
  async refreshSilaCarrierIdentifiers(outboundOrderId: string): Promise<{
    success: boolean;
    matched: boolean;
    trackingNumber: string | null;
    omsStatus: string | null;
    outboundStatus: string | null;
    message: string;
  }> {
    const shipment = await this.prisma.carrierShipment.findFirst({
      where: { outboundOrderId, providerCode: SILA_SY_CODE },
      orderBy: { createdAt: 'desc' },
      include: {
        outboundOrder: { include: { omsOrder: true } },
        provider: { include: { connection: true } },
      },
    });
    if (!shipment?.externalAwb) {
      return {
        success: false,
        matched: false,
        trackingNumber: null,
        omsStatus: null,
        outboundStatus: null,
        message: 'No Sila carrier shipment with a cargo id for this outbound order.',
      };
    }

    const adapter = this.registry.get(SILA_SY_CODE);
    if (!adapter?.pollTracking) {
      return {
        success: false,
        matched: false,
        trackingNumber: shipment.trackingNumber ?? null,
        omsStatus: shipment.outboundOrder?.omsOrder?.status ?? null,
        outboundStatus: shipment.outboundOrder?.status ?? null,
        message: 'Sila adapter does not support cargo lookup.',
      };
    }

    const credentials = this.credentialsFromConnection(shipment.provider.connection);
    if (!credentials) {
      return {
        success: false,
        matched: false,
        trackingNumber: shipment.trackingNumber ?? null,
        omsStatus: shipment.outboundOrder?.omsOrder?.status ?? null,
        outboundStatus: shipment.outboundOrder?.status ?? null,
        message: 'Sila is not connected.',
      };
    }

    const snapshot = await adapter.pollTracking(credentials, shipment.externalAwb);
    const cargo =
      snapshot?.rawPayload && typeof snapshot.rawPayload === 'object'
        ? (snapshot.rawPayload as Record<string, unknown>)
        : null;
    const cargoId = extractSilaProviderId(cargo);
    const token =
      cargo && typeof cargo.tracking_token === 'string' ? cargo.tracking_token.trim() : '';
    const matched =
      Boolean(cargoId) &&
      [cargoId, token].includes(shipment.externalAwb.trim());
    if (!matched || !cargo) {
      return {
        success: false,
        matched: false,
        trackingNumber: shipment.trackingNumber ?? null,
        omsStatus: shipment.outboundOrder?.omsOrder?.status ?? null,
        outboundStatus: shipment.outboundOrder?.status ?? null,
        message: 'Live Sila cargo did not match the stored shipment identifier. No local write.',
      };
    }

    const beforeOms = shipment.outboundOrder?.omsOrder?.status ?? null;
    const beforeOutbound = shipment.outboundOrder?.status ?? null;
    const previousAwb = shipment.trackingNumber ?? null;
    await this.persistSilaCarrierAwb(
      shipment,
      shipment.outboundOrder,
      shipment.outboundOrder?.omsOrder ?? null,
      cargo,
    );
    await this.persistConfirmedSilaCourier(
      shipment,
      shipment.outboundOrder,
      shipment.outboundOrder?.omsOrder ?? null,
      cargo,
      previousAwb,
    );
    const latest = await this.prisma.carrierShipment.findUnique({
      where: { id: shipment.id },
      select: {
        trackingNumber: true,
        outboundOrder: { select: { status: true, omsOrder: { select: { status: true } } } },
      },
    });
    return {
      success: true,
      matched: true,
      trackingNumber: latest?.trackingNumber ?? extractSilaCarrierAwb(cargo) ?? null,
      omsStatus: latest?.outboundOrder?.omsOrder?.status ?? beforeOms,
      outboundStatus: latest?.outboundOrder?.status ?? beforeOutbound,
      message: 'Sila courier AWB refreshed from live cargo. Order shipping status was not changed.',
    };
  }

  /**
   * When a poll or webhook payload includes the final-carrier AWB, store it on the
   * shipment and the order. Sila's own token stays in rawResultMeta and externalAwb.
   * Tracking writes must preserve silaCancel.
   */
  private async persistSilaCarrierAwb(
    carrierShipment: { id: string; trackingNumber?: string | null; rawResultMeta?: unknown },
    outbound: { id?: string } | null,
    omsOrder: { id?: string } | null,
    raw: unknown,
  ): Promise<void> {
    if (!raw || typeof raw !== 'object') return;
    const latest = await this.prisma.carrierShipment.findUnique({
      where: { id: carrierShipment.id },
      select: { rawResultMeta: true, trackingNumber: true },
    });
    const previous = latest?.rawResultMeta ?? carrierShipment.rawResultMeta;
    const prevMeta =
      previous && typeof previous === 'object' && !Array.isArray(previous)
        ? (previous as Record<string, unknown>)
        : {};
    const awb = extractSilaCarrierAwb(raw as Record<string, unknown>);
    const pending = Boolean(prevMeta.awbPendingReassignment);
    const previousAwb = typeof prevMeta.previousAwb === 'string' ? prevMeta.previousAwb.trim() : '';
    const isStaleAwbAfterReassignment =
      pending && Boolean(awb) && Boolean(previousAwb) && awb === previousAwb;
    let merged = mergeShipmentRawMeta(previous, {
      ...(raw as object),
      ...(awb && !isStaleAwbAfterReassignment
        ? { awbPendingReassignment: false, previousAwb: null }
        : {}),
    });
    if (awb && !isStaleAwbAfterReassignment) {
      merged = applyConfirmedCarrierAwbToMeta(merged, awb);
    }

    await this.prisma.carrierShipment.update({
      where: { id: carrierShipment.id },
      data: {
        ...(awb && !isStaleAwbAfterReassignment && awb !== latest?.trackingNumber
          ? { trackingNumber: awb }
          : {}),
        rawResultMeta: merged as object,
      },
    });
    if (awb && !isStaleAwbAfterReassignment && awb !== (latest?.trackingNumber || carrierShipment.trackingNumber)) {
      if (outbound?.id) {
        await this.prisma.outboundOrder.update({
          where: { id: outbound.id },
          data: { trackingNumber: awb },
        });
      }
      if (omsOrder?.id) {
        await this.prisma.omsOrder.update({
          where: { id: omsOrder.id },
          data: { trackingNumber: awb },
        });
      }
    }
  }

  /**
   * Update the live carrier display only when Sila cargo/GET confirms a courier id or name.
   * Does not create a new cargo. Status-only payloads without courier identity are ignored.
   * A courier change without a new AWB shows the new carrier with a pending AWB.
   */
  private async persistConfirmedSilaCourier(
    carrierShipment: { id: string; rawResultMeta?: unknown },
    outbound: { id?: string; shippingServiceId?: string | null; carrier?: string | null } | null,
    omsOrder: { id?: string; shippingServiceId?: string | null; carrier?: string | null } | null,
    raw: unknown,
    previousAwb?: string | null,
  ): Promise<void> {
    if (!raw || typeof raw !== 'object') return;
    const cargo = raw as Record<string, unknown>;
    const confirmed = extractSilaCourier(cargo);
    if (!confirmed.courierId && !confirmed.courierName) return;

    const storedServiceId = outbound?.shippingServiceId || omsOrder?.shippingServiceId || '';
    const decision = confirmedCourierReassignment({
      storedCourierId: courierIdFromServiceId(storedServiceId),
      storedCarrierName: outbound?.carrier || omsOrder?.carrier || null,
      confirmed: {
        courierId: confirmed.courierId || null,
        courierName: confirmed.courierName || null,
      },
    });
    if (!decision.changed) return;

    if (decision.courierId && decision.displayName) {
      registerCourierName(decision.courierId, decision.displayName);
    }
    const displayName = decision.displayName
      ? normalizeCourierDisplayName(decision.displayName)
      : null;
    const areaSuffix = storedServiceId.split(':').slice(2).join(':');
    const nextServiceId = decision.courierId
      ? `SILA_SY:${decision.courierId}${areaSuffix ? `:${areaSuffix}` : ''}`
      : storedServiceId || null;

    const payloadAwb = extractSilaCarrierAwb(cargo);
    const storedAwb = (previousAwb || '').trim();
    const pendingAwb = !payloadAwb;

    const latest = await this.prisma.carrierShipment.findUnique({
      where: { id: carrierShipment.id },
      select: { rawResultMeta: true },
    });
    const previous = latest?.rawResultMeta ?? carrierShipment.rawResultMeta;
    const merged = mergeShipmentRawMeta(previous, {
      courier_id: decision.courierId,
      courier_name: displayName,
      courierHistory: {
        previousServiceId: storedServiceId || null,
        previousCarrier: outbound?.carrier || omsOrder?.carrier || null,
        previousAwb: storedAwb || null,
        at: new Date().toISOString(),
      },
      ...(pendingAwb ? { awbPendingReassignment: true, previousAwb: storedAwb } : {}),
    });
    await this.prisma.carrierShipment.update({
      where: { id: carrierShipment.id },
      data: {
        rawResultMeta: merged as object,
        ...(pendingAwb ? { trackingNumber: null } : {}),
      },
    });
    if (outbound?.id) {
      await this.prisma.outboundOrder.update({
        where: { id: outbound.id },
        data: {
          ...(displayName ? { carrier: displayName } : {}),
          ...(nextServiceId ? { shippingServiceId: nextServiceId } : {}),
          ...(pendingAwb ? { trackingNumber: null } : {}),
        },
      });
    }
    if (omsOrder?.id) {
      await this.prisma.omsOrder.update({
        where: { id: omsOrder.id },
        data: {
          ...(displayName ? { carrier: displayName } : {}),
          ...(nextServiceId ? { shippingServiceId: nextServiceId } : {}),
          ...(pendingAwb ? { trackingNumber: null } : {}),
        },
      });
    }
  }

  /**
   * Persist confirmed Sila courier + AWB from a live GET so Order Details,
   * Shipment Movement, and the waybill read the same active identity.
   */
  private async persistSilaIdentityFromHistory(lookup: string, cargo: unknown): Promise<void> {
    const shipment = await this.prisma.carrierShipment.findFirst({
      where: {
        providerCode: SILA_SY_CODE,
        ...ACTIVE_CARRIER_SHIPMENT_WHERE,
        OR: shipmentLookupOr(lookup),
      },
      include: {
        outboundOrder: {
          select: {
            id: true,
            shippingServiceId: true,
            carrier: true,
            omsOrder: { select: { id: true, shippingServiceId: true, carrier: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!shipment) return;
    const previousAwb = shipment.trackingNumber ?? null;
    await this.persistSilaCarrierAwb(
      shipment,
      shipment.outboundOrder,
      shipment.outboundOrder?.omsOrder ?? null,
      cargo,
    );
    await this.persistConfirmedSilaCourier(
      shipment,
      shipment.outboundOrder,
      shipment.outboundOrder?.omsOrder ?? null,
      cargo,
      previousAwb,
    );
  }

  private async finalizeTrackingHistoryIdentity(
    code: string,
    lookup: string,
    fallbackCarrierName: string | null | undefined,
    result: ShipmentTrackingResult,
  ): Promise<ShipmentTrackingResult> {
    if (code === SILA_SY_CODE && result.rawPayload) {
      await this.persistSilaIdentityFromHistory(lookup, result.rawPayload);
    }
    const shipment = await this.prisma.carrierShipment.findFirst({
      where: {
        providerCode: code,
        ...ACTIVE_CARRIER_SHIPMENT_WHERE,
        OR: shipmentLookupOr(lookup),
      },
      select: {
        id: true,
        trackingNumber: true,
        providerCode: true,
        lastErrorSafe: true,
        rawResultMeta: true,
        outboundOrder: {
          select: {
            carrier: true,
            shippingProviderCode: true,
            shippingServiceId: true,
            omsOrder: {
              select: { carrier: true, shippingProviderCode: true, shippingServiceId: true },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    const pending = isAwbPendingReassignment(shipment?.rawResultMeta);
    const carrierName =
      resolveShippingCarrierName({
        carrier: shipment?.outboundOrder?.omsOrder?.carrier || shipment?.outboundOrder?.carrier,
        shippingProviderCode:
          shipment?.outboundOrder?.omsOrder?.shippingProviderCode ||
          shipment?.outboundOrder?.shippingProviderCode ||
          shipment?.providerCode,
        shippingServiceId:
          shipment?.outboundOrder?.omsOrder?.shippingServiceId ||
          shipment?.outboundOrder?.shippingServiceId,
        outboundOrder: shipment
          ? {
              carrier: shipment.outboundOrder?.carrier,
              shippingProviderCode: shipment.outboundOrder?.shippingProviderCode,
              shippingServiceId: shipment.outboundOrder?.shippingServiceId,
              carrierShipments: [
                {
                  status: 'created',
                  supersededAt: null,
                  providerCode: shipment.providerCode,
                  rawResultMeta: shipment.rawResultMeta,
                },
              ],
            }
          : null,
      }) ||
      result.providerName ||
      fallbackCarrierName ||
      code;
    const displayAwb = pending
      ? ''
      : shipment?.trackingNumber?.trim() || result.awb || lookup;
    const { rawPayload: _raw, ...safe } = result;
    if (shipment?.id && (result.lookupState === 'not_found' || result.lookupState === 'error' || result.lookupState === 'ok')) {
      const recovered = result.lookupState === 'ok';
      const previousError = String(shipment.lastErrorSafe || '');
      await this.prisma.carrierShipment.update({
        where: { id: shipment.id },
        data: {
          lastTrackingAt: new Date(),
          lastErrorSafe: recovered
            ? /cancellation is not confirmed/i.test(previousError)
              ? null
              : shipment.lastErrorSafe
            : result.lookupState === 'not_found'
              ? 'Provider lookup returned Shipment not found. Cancellation is not confirmed.'
              : (result.error || 'Provider tracking lookup failed.').slice(0, 500),
          rawResultMeta: mergeShipmentRawMeta(shipment.rawResultMeta, {
            babelLookup: recovered
              ? null
              : {
                  state: result.lookupState,
                  at: new Date().toISOString(),
                  errorMessage: result.error || result.message || null,
                },
          }) as any,
        },
      });
    }
    // M1-01b (D-127): one label per event (movement-labels.ts), and the stored rows (staff entries,
    // store-only events, events received while a switch was off) merged in once.
    let mergedEvents = labelLiveEvents(code, [...(safe.events || [])]);
    if (shipment?.id) {
      const storedRows = await this.prisma.carrierShipmentEvent.findMany({
        where: { carrierShipmentId: shipment.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: MOVEMENT_ROW_SELECT,
      });
      mergedEvents = mergeStoredRows(mergedEvents, (await this.withMovementActorNames(storedRows)) as MovementRow[]);
    }

    return {
      ...safe,
      events: mergedEvents,
      providerName: carrierName,
      awb: displayAwb,
      awbPending: pending,
      lookupState: result.lookupState,
      cancellationUnconfirmed: Boolean(result.cancellationUnconfirmed),
      shipmentState: result.shipmentState || 'active',
    };
  }

  /**
   * Sila movement is keyed by tracking token or cargo id.
   * Older orders stored the courier barcode as the OMS tracking number, which
   * the tracking API does not accept. Retry the shipment's other identifiers.
   */
  private async withSilaAlternateHistory(
    adapter: { getTrackingHistory?: ShippingProvider['getTrackingHistory'] },
    credentials: ShippingCredentials,
    code: string,
    awb: string,
    result: ShipmentTrackingResult,
  ): Promise<ShipmentTrackingResult> {
    const missing =
      result.events.length === 0 &&
      (!result.error || /not found|cargo not found|لا توجد بيانات/i.test(result.error));
    if (code !== 'SILA_SY' || !missing || !adapter.getTrackingHistory) {
      return result;
    }
    const shipment = await this.prisma.carrierShipment.findFirst({
      where: {
        providerCode: 'SILA_SY',
        OR: shipmentLookupOr(awb),
      },
      select: { externalAwb: true, trackingNumber: true, rawResultMeta: true },
    });
    const meta =
      shipment?.rawResultMeta && typeof shipment.rawResultMeta === 'object'
        ? (shipment.rawResultMeta as Record<string, unknown>)
        : null;
    const candidates = [...new Set(
      [
        shipment?.externalAwb,
        ...extractSilaApiLookupKeys(meta, shipment?.externalAwb ?? undefined),
      ]
        .map((value) => (value || '').trim())
        .filter((value) => value && value !== awb),
    )];
    for (const candidate of candidates) {
      const next = await adapter.getTrackingHistory(credentials, candidate);
      if (next && !next.error && next.events.length > 0) return next;
    }
    return result;
  }

  /**
   * Helper mapping normalized tracking status to target OMS status.
   * M1-01 (D-127): post-handover problems map to out_for_delivery (rank only; failed attempts are
   * movement entries). 'shipped' is kept for in_transit as a progress rank and is never written.
   */
  private targetOmsStatus(normalized: NormalizedTrackingStatus, preOfd = false): string {
    switch (normalized) {
      case 'in_transit':
        return 'shipped';
      case 'out_for_delivery':
        return 'out_for_delivery';
      case 'delivery_failed':
      case 'return_created':
      case 'returning_to_sender':
      case 'returned_to_sender':
      case 'cancelled':
        // Pre-OFD unlock keeps stage roughly at ready_to_ship / waiting; post → out_for_delivery.
        return preOfd ? 'ready_to_ship' : 'out_for_delivery';
      case 'delivered':
        return 'delivered';
      case 'returned':
        return preOfd ? 'ready_to_ship' : 'out_for_delivery';
      default:
        return 'ready_to_ship';
    }
  }
}
