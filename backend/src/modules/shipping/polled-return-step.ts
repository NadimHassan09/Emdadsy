import { reportsLostOrDamaged } from './carrier-event-classification';
import { MOVEMENT_RESTART_EVENT_TYPES } from './movement-sequence.db';
import type { NormalizedTrackingEvent } from './shipping-provider.interface';
import { BABEL_EXPRESS_CODE, DELIVERY_JOUD_CODE } from './shipping.constants';

export type PolledReturnStage = NonNullable<NormalizedTrackingEvent['carrierReturnStage']>;

/**
 * P-010 / D-152 (owner 2026-12-21), the one exception to D-127 "a poll never changes an order".
 *
 * Babel's stop "تم ايقاف الشحنة" and Joud's cancel are the start of the return, and neither is ever sent by
 * webhook, so without this the order stayed out for delivery although its card said "marked as a return"
 * (60 of 60 production stops; a median of 30 hours). Babel's next return steps are read too: 13 of 112 return
 * shipments and 4 of 29 hand-backs never got their webhook.
 *
 * Returns the return stage a polled answer means, or null (stored only, as before). Never for a parcel
 * reported lost or damaged: nothing comes back, staff decide. Sila, Fatih and Sena send webhooks, so their
 * polls stay stored only.
 */
export function polledReturnStep(event: NormalizedTrackingEvent): PolledReturnStage | null {
  if (event.sourceType !== 'poll' && event.costSource !== 'poll') return null;
  const provider = (event.providerCode || '').toUpperCase().trim();
  const text = [event.originalCarrierStatus, event.eventDescription, event.notes, event.returnReason, event.carrierStateText]
    .filter(Boolean)
    .join(' ');
  if (reportsLostOrDamaged(text)) return null;
  if (provider === BABEL_EXPRESS_CODE) return event.carrierReturnStage ?? null;
  if (provider === DELIVERY_JOUD_CODE) return event.normalizedStatus === 'cancelled' ? 'return_created' : null;
  return null;
}

/**
 * D-152: staff decisions about where the parcel is. A polled return step older than one of these never moves
 * the order again: the carrier keeps repeating its last answer on every poll (OMS-2026-10980: return undone by
 * staff, Babel still says "return").
 */
export const RETURN_DECISION_EVENT_TYPES: readonly string[] = [
  ...MOVEMENT_RESTART_EVENT_TYPES,
  'oms.out_for_delivery_resumed',
  'oms_return.rejected',
  // A partial return completed through the warehouse puts the order back out for delivery (Neon review).
  'oms_return.completed',
  'return.warehouse_confirmed',
];
