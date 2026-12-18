import { createHash } from 'node:crypto';

import { Prisma } from '@prisma/client';

import { ACTIVE_CARRIER_SHIPMENT_WHERE } from './shipping-lifecycle.util';

type Tx = Prisma.TransactionClient;

/** Provider code written on a staff entry when the order has no active carrier shipment. */
export const MANUAL_MOVEMENT_PROVIDER = 'manual';

/** Event type and normalized status of a failed delivery attempt (M1-01, D-127). */
export const FAILED_ATTEMPT_EVENT_TYPE = 'failed_attempt';
export const FAILED_ATTEMPT_NORMALIZED_STATUS = 'delivery_failed';

/**
 * Owner 2026-12-11: a staff entry removed by staff (added by mistake). The row is kept for the audit
 * trail but every reader skips it: both movement panels, the journey order rules, the follow-up count
 * and the failed-attempt filter.
 */
export const REMOVED_MOVEMENT_ROW_STATUS = 'removed_by_staff';
/** Order event written when staff remove an entry (staff only; the client never sees it). */
export const MOVEMENT_ENTRY_REMOVED_EVENT = 'order.movement_entry_removed';
/** Event types of the stored rows staff may remove: their own entries and failed attempts. */
export const REMOVABLE_STAFF_EVENT_TYPES = ['staff_entry', FAILED_ATTEMPT_EVENT_TYPE] as const;

export type MovementEntrySource = 'staff' | 'migration' | 'system';

export interface MovementEntryInput {
  omsOrderId: string;
  carrierShipmentId?: string | null;
  /** Accepted for call-site symmetry; the movement log is keyed by the order, not stored per company. */
  companyId?: string | null;
  eventType: string;
  normalizedStatus: string;
  /** Short label shown in the movement log (stored as the event description). */
  label?: string | null;
  /** Free staff comment (stored as notes; internal, the client sees the label only, D-127). */
  comment?: string | null;
  /** D-145: staff chose to show the comment to the client (stored in the row payload). */
  commentForClient?: boolean;
  sourceType: MovementEntrySource;
  actorId?: string | null;
  eventTimestamp?: Date;
}

export function movementEntryPayloadHash(p: {
  omsOrderId: string;
  eventType: string;
  timestamp: Date;
  actorId?: string | null;
}): string {
  return createHash('sha256')
    .update(`${p.omsOrderId}|${p.eventType}|${p.timestamp.toISOString()}|${p.actorId ?? ''}`)
    .digest('hex');
}

/**
 * M1-01 (D-127): writes ONE movement entry (a CarrierShipmentEvent row that is not a carrier event).
 * A movement entry never changes the order's main status, so this function never touches
 * `oms_orders`. It is the only writer of staff-made entries.
 */
export async function recordMovementEntryInTx(tx: Tx, input: MovementEntryInput) {
  const at = input.eventTimestamp ?? new Date();

  let providerCode = MANUAL_MOVEMENT_PROVIDER;
  let carrierShipmentId = input.carrierShipmentId ?? null;
  let awb: string | null = null;

  const order = await tx.omsOrder.findUnique({
    where: { id: input.omsOrderId },
    select: { outboundOrderId: true },
  });
  const shipment = carrierShipmentId
    ? await tx.carrierShipment.findUnique({
        where: { id: carrierShipmentId },
        select: { id: true, providerCode: true, externalAwb: true, trackingNumber: true },
      })
    : order?.outboundOrderId
      ? await tx.carrierShipment.findFirst({
          where: { outboundOrderId: order.outboundOrderId, ...ACTIVE_CARRIER_SHIPMENT_WHERE },
          orderBy: { createdAt: 'desc' },
          select: { id: true, providerCode: true, externalAwb: true, trackingNumber: true },
        })
      : null;
  if (shipment) {
    carrierShipmentId = shipment.id;
    providerCode = shipment.providerCode || MANUAL_MOVEMENT_PROVIDER;
    awb = shipment.trackingNumber || shipment.externalAwb || null;
  }

  const comment = input.comment?.trim() || null;
  return tx.carrierShipmentEvent.create({
    data: {
      omsOrderId: input.omsOrderId,
      carrierShipmentId,
      providerCode,
      awb,
      eventType: input.eventType,
      normalizedStatus: input.normalizedStatus,
      eventDescription: input.label ?? null,
      eventTimestamp: at,
      sourceType: input.sourceType,
      isCarrierEvent: false,
      notes: comment,
      status: 'processed',
      payloadHash: movementEntryPayloadHash({
        omsOrderId: input.omsOrderId,
        eventType: input.eventType,
        timestamp: at,
        actorId: input.actorId,
      }),
      payload: {
        source: input.sourceType,
        comment,
        actorId: input.actorId ?? null,
        ...(comment && input.commentForClient === true ? { commentForClient: true } : {}),
      } as Prisma.InputJsonValue,
      processedAt: at,
    },
  });
}
