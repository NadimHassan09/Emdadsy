import type { NormalizedTrackingStatus } from './shipping-provider.interface';
import {
  BABEL_EXPRESS_CODE,
  DELIVERY_JOUD_CODE,
  FATIH_CARGO_CODE,
  SENA_EXPRESS_CODE,
  SILA_SY_CODE,
} from './shipping.constants';

/**
 * Milestone 6 (D-016, FIN-0199): every carrier event is classified before it may change an order.
 *
 * - `pre_handover`: the carrier does not have the parcel yet (a cancel or rejection here unlinks the
 *   shipment, D-016 case 1).
 * - `post_handover`: the carrier has the parcel (the return lifecycle applies, D-016 case 2).
 * - `ambiguous`: we cannot tell who has the parcel, or the outcome itself is unclear (lost, damaged,
 *   undocumented status). Recorded and flagged for staff; nothing changes automatically (case 3).
 */
export type CarrierEventClassification = 'pre_handover' | 'post_handover' | 'ambiguous';

export type CarrierEventClassificationReason =
  | 'carrier_not_yet_collected'
  | 'carrier_has_parcel'
  | 'dispatched_from_warehouse'
  | 'no_handover_evidence'
  | 'outcome_unclear'
  | 'status_not_documented'
  | 'cancel_after_handover'
  | 'cancel_after_handover_return'
  | 'cancel_after_return_started'
  | 'cancel_pending_courier_confirmation'
  | 'cancel_timing_not_documented'
  | 'carrier_had_parcel_not_dispatched'
  | 'deleted_by_us'
  | 'lookup_not_found';

/** Documented carrier vocabulary, lower-cased: who has the parcel for each status. */
export type CarrierVocabulary = {
  /** The carrier does not have the parcel yet. */
  pre: readonly string[];
  /** The carrier has (or had) the parcel. */
  post: readonly string[];
  /** Known statuses that say nothing about possession (classified by other evidence). */
  neutral: readonly string[];
  /** Known outcomes we must not act on automatically (lost, damaged, undefined possession). */
  ambiguous: readonly string[];
  /** Cancel statuses (their timing decides the class). */
  cancel: readonly string[];
};

/**
 * Sila official cargo statuses (CAP-51, 19 values) plus the legacy aliases the adapter already
 * accepted. `rejected` and `undelivered` are not documented: ambiguous (D-050).
 */
export const SILA_VOCABULARY: CarrierVocabulary = {
  pre: ['draft', 'new', 'awaiting_merchant', 'pending', 'ready_for_pickup', 'created', 'confirmed'],
  post: [
    'received_by_courier',
    'picked_up',
    'at_warehouse',
    'in_transit_intercity',
    'with_distributor',
    'shipped',
    'out_for_delivery',
    'postponed',
    'failed',
    'delivered',
    'returned',
    // legacy aliases
    'received',
    'in_transit',
    'at_hub',
    'delivering',
    'completed',
    'postponed_delivery',
    'delivery_failed',
    'return_created',
    'return_initiated',
    'return_requested',
    'returning',
    'returning_to_sender',
    'in_return',
    'returned_to_sender',
  ],
  // Webhook events that carry no cargo status (identifier updates).
  neutral: ['cargo.courier_barcode_assigned'],
  ambiguous: ['processing', 'lost_compensated', 'rejected', 'undelivered'],
  cancel: ['cancelled', 'canceled'],
};

/** Every documented Sila status (CAP-51), for the documentation coverage test (FIN-0203). */
export const SILA_DOCUMENTED_STATUSES = [
  'draft',
  'new',
  'awaiting_merchant',
  'pending',
  'ready_for_pickup',
  'received_by_courier',
  'processing',
  'picked_up',
  'at_warehouse',
  'in_transit_intercity',
  'with_distributor',
  'shipped',
  'out_for_delivery',
  'postponed',
  'failed',
  'delivered',
  'returned',
  'cancelled',
  'lost_compensated',
] as const;

/** Babel tracking codes and webhook types (official). There is no cancel event. */
export const BABEL_VOCABULARY: CarrierVocabulary = {
  pre: ['created'],
  post: [
    'arrivedtohub',
    'enroute',
    'intransit',
    'deliverycontact',
    'deliveryfailed',
    'createdfollowupshipment',
    'outfordelivery',
    'delivered',
    'returnedtosender',
    'changedreceiver',
  ],
  neutral: [],
  ambiguous: ['disposed', 'shipmentlost'],
  cancel: [],
};

export const BABEL_DOCUMENTED_STATUSES = [
  'Created',
  'ArrivedToHub',
  'EnRoute',
  'DeliveryContact',
  'DeliveryFailed',
  'CreatedFollowupShipment',
  'OutForDelivery',
  'Delivered',
  'ReturnedToSender',
  'ChangedReceiver',
  'Disposed',
  'ShipmentLost',
] as const;

/** Fatih v2 statuses. `pending` is the only cancellable one; statuses may move backwards. */
export const FATIH_VOCABULARY: CarrierVocabulary = {
  pre: ['pending'],
  post: [
    'in_transit',
    'delivered',
    'returning',
    'returned',
    // legacy aliases the mapper already accepted
    'picked_up',
    'out_for_delivery',
    'delivery_failed',
    'failed',
    'return_in_progress',
  ],
  neutral: [],
  ambiguous: ['lost', 'damaged'],
  cancel: ['canceled', 'cancelled'],
};

export const FATIH_DOCUMENTED_STATUSES = [
  'pending',
  'in_transit',
  'delivered',
  'returning',
  'returned',
  'canceled',
  'lost',
  'damaged',
] as const;

/** Sena status codes (merchant portal). Free-text Arabic statuses are not documented: ambiguous. */
export const SENA_VOCABULARY: CarrierVocabulary = {
  pre: ['pending', 'awaiting_pickup', 'awaiting_address_confirmation', 'on_hold', 'customer_confirmed'],
  post: [
    'merchant_pickup_scanned',
    'picked_up',
    'warehouse_pickup_received',
    'logistic_partner_assigned',
    'in_transit',
    'out_for_delivery',
    'delivered',
    'in_return',
    'warehouse_return_received',
    'return_handed_to_courier',
    'returned_to_sender',
    'returned',
    'reverse_return',
    // delivery-attempt outcomes the mapper already accepted
    'client_no_response',
    'customer_not_responding',
    'phone_off',
    'refused',
    'delivery_attempts_completed',
    'delivery_failed',
  ],
  neutral: ['rescheduled'],
  ambiguous: [
    'shipment_lost',
    'shipment_damaged',
    'delivered_with_issues',
    'cod_mismatch',
    'under_investigation',
    'out_of_delivery_area',
    // legacy codes
    'shipment_problem',
    'damaged',
    'lost',
  ],
  cancel: ['cancelled', 'canceled'],
};

export const SENA_DOCUMENTED_STATUSES = [
  'pending',
  'awaiting_pickup',
  'awaiting_address_confirmation',
  'on_hold',
  'customer_confirmed',
  'merchant_pickup_scanned',
  'picked_up',
  'warehouse_pickup_received',
  'logistic_partner_assigned',
  'out_for_delivery',
  'delivered',
  'in_return',
  'warehouse_return_received',
  'return_handed_to_courier',
  'returned_to_sender',
  'reverse_return',
  'cancelled',
  'shipment_lost',
  'shipment_damaged',
  'delivered_with_issues',
  'cod_mismatch',
  'under_investigation',
  'out_of_delivery_area',
] as const;

const VOCABULARIES: Record<string, CarrierVocabulary> = {
  [SILA_SY_CODE]: SILA_VOCABULARY,
  [BABEL_EXPRESS_CODE]: BABEL_VOCABULARY,
  [FATIH_CARGO_CODE]: FATIH_VOCABULARY,
  [SENA_EXPRESS_CODE]: SENA_VOCABULARY,
};

export function carrierVocabulary(providerCode: string | null | undefined): CarrierVocabulary | null {
  return VOCABULARIES[(providerCode || '').toUpperCase().trim()] ?? null;
}

type Possession = 'pre' | 'post' | 'neutral' | 'ambiguous' | 'cancel' | 'undocumented';

/** Where a raw carrier status sits in the carrier's documented vocabulary. */
export function carrierStatusPossession(
  providerCode: string | null | undefined,
  rawStatus: string | null | undefined,
): Possession {
  const vocab = carrierVocabulary(providerCode);
  const raw = (rawStatus || '').trim().toLowerCase();
  if (!vocab) return 'neutral';
  if (vocab.ambiguous.includes(raw)) return 'ambiguous';
  if (vocab.cancel.includes(raw)) return 'cancel';
  if (vocab.pre.includes(raw)) return 'pre';
  if (vocab.post.includes(raw)) return 'post';
  if (vocab.neutral.includes(raw)) return 'neutral';
  return 'undocumented';
}

const PROBLEM_STATUSES: NormalizedTrackingStatus[] = [
  'cancelled',
  'delivery_failed',
  'return_created',
  'returning_to_sender',
  'returned_to_sender',
  'returned',
];

export type ClassifyCarrierEventInput = {
  providerCode: string;
  /** The carrier's own status for this event (originalCarrierStatus, else eventType). */
  rawStatus: string | null | undefined;
  normalizedStatus: NormalizedTrackingStatus;
  /** Our warehouse dispatched the parcel (the order left the warehouse). */
  dispatched: boolean;
  /** The carrier's previous raw status stored on the shipment, if any. */
  lastCarrierStatus?: string | null;
  /** Sila answered the cancel with "pending confirmation" (the courier may have it). */
  silaPendingCancel?: boolean;
  /** Provider lookup answered "not found" (Babel after deleteShipment). */
  lookupNotFound?: boolean;
  /** We deleted the shipment at the carrier ourselves (Babel deleteShipment, FIN-0206). */
  deletedByUs?: boolean;
  /** P-010: the order's current OMS status (a cancel after handover is read by where the order is). */
  orderStatus?: string | null;
  /** P-010: the carrier's text and note for the event (a cancel that says "lost" is never a return). */
  eventText?: string | null;
};

/** P-010: a cancel that reports a lost or damaged parcel: nothing comes back, staff decide (never a return). */
const LOST_OR_DAMAGED_TEXT = /lost|damag|missing|ضائع|ضايع|مفقود|فقدان|فقد|تلف|تالف|متضرر/i;

/** P-010: does a carrier text or note report the parcel lost or damaged? */
export function reportsLostOrDamaged(text: string | null | undefined): boolean {
  return LOST_OR_DAMAGED_TEXT.test(text ?? '');
}

/**
 * P-010: a carrier cancel after the parcel left us is named a stopped return, except when it reports the
 * parcel lost or damaged, or it is our own Sila cancel its courier has not confirmed yet (the parcel may still
 * be delivered). Those keep the plain "cancelled" label for staff to decide.
 */
export function cancelKeepsItsLabel(input: { text?: string | null; classificationReason?: string | null }): boolean {
  return reportsLostOrDamaged(input.text) || input.classificationReason === 'cancel_pending_courier_confirmation';
}

export type CarrierEventClassificationResult = {
  classification: CarrierEventClassification;
  reason: CarrierEventClassificationReason;
};

/** P-010: the order is out with the carrier; a carrier cancel then starts the return. */
export const CANCEL_STARTS_RETURN_FROM: ReadonlySet<string> = new Set(['shipped', 'out_for_delivery', 'failed_delivery']);
/** P-010: a return is already open or done; a late carrier cancel changes nothing and needs no decision. */
const RETURN_UNDER_WAY_STATUSES: ReadonlySet<string> = new Set(['return_pending_receipt', 'returned']);

/** FIN-0199: pure classification of one carrier event (D-016, D-050). */
export function classifyCarrierEvent(input: ClassifyCarrierEventInput): CarrierEventClassificationResult {
  const provider = (input.providerCode || '').toUpperCase().trim();
  const possession = carrierStatusPossession(provider, input.rawStatus);
  const earlierPossession = input.lastCarrierStatus
    ? carrierStatusPossession(provider, input.lastCarrierStatus)
    : 'neutral';
  const carrierHadParcel = earlierPossession === 'post';
  const handover = input.dispatched || carrierHadParcel;

  if (input.lookupNotFound) {
    return input.deletedByUs && !handover
      ? { classification: 'pre_handover', reason: 'deleted_by_us' }
      : { classification: 'ambiguous', reason: 'lookup_not_found' };
  }

  if (possession === 'ambiguous') return { classification: 'ambiguous', reason: 'outcome_unclear' };
  // Undocumented and not understood by the adapter either: never act on it (D-050). When the
  // adapter did understand it (a known normalized status), classify by meaning and evidence.
  if (possession === 'undocumented' && input.normalizedStatus === 'unknown') {
    return { classification: 'ambiguous', reason: 'status_not_documented' };
  }

  const isCancel = possession === 'cancel' || input.normalizedStatus === 'cancelled';
  if (isCancel) {
    if (provider === DELIVERY_JOUD_CODE) {
      return { classification: 'ambiguous', reason: 'cancel_timing_not_documented' };
    }
    if (input.silaPendingCancel) {
      return { classification: 'ambiguous', reason: 'cancel_pending_courier_confirmation' };
    }
    if (handover) {
      // P-010 (client 2026-12-20): a carrier cancel after the parcel left our warehouse is the start of a
      // return, never a cancellation (Sila: 174 of 193 cancels came after the parcel left). Only while the
      // parcel is out with the carrier; a return already under way just records it; a delivered order (or
      // one the carrier had but we never dispatched) still needs a decision, and so does a cancel that
      // reports the parcel lost or damaged (nothing will come back to the warehouse).
      if (LOST_OR_DAMAGED_TEXT.test(`${input.rawStatus ?? ''} ${input.eventText ?? ''}`)) {
        return { classification: 'ambiguous', reason: 'cancel_after_handover' };
      }
      if (input.dispatched && CANCEL_STARTS_RETURN_FROM.has(String(input.orderStatus ?? ''))) {
        return { classification: 'post_handover', reason: 'cancel_after_handover_return' };
      }
      if (input.dispatched && RETURN_UNDER_WAY_STATUSES.has(String(input.orderStatus ?? ''))) {
        return { classification: 'post_handover', reason: 'cancel_after_return_started' };
      }
      return { classification: 'ambiguous', reason: 'cancel_after_handover' };
    }
    return { classification: 'pre_handover', reason: 'carrier_not_yet_collected' };
  }

  const isProblem = PROBLEM_STATUSES.includes(input.normalizedStatus);
  if (isProblem && !input.dispatched && carrierHadParcel) {
    // The carrier reported it had the parcel, but our warehouse never dispatched it.
    return { classification: 'ambiguous', reason: 'carrier_had_parcel_not_dispatched' };
  }
  if (isProblem && !input.dispatched) {
    // D-016 case 1: a rejection before handover (FIN-0202 keeps the unlink).
    return { classification: 'pre_handover', reason: 'no_handover_evidence' };
  }

  if (possession === 'pre') return { classification: 'pre_handover', reason: 'carrier_not_yet_collected' };
  if (possession === 'post') return { classification: 'post_handover', reason: 'carrier_has_parcel' };
  if (input.normalizedStatus === 'out_for_delivery' || input.normalizedStatus === 'delivered') {
    return { classification: 'post_handover', reason: 'carrier_has_parcel' };
  }
  if (handover) {
    return {
      classification: 'post_handover',
      reason: input.dispatched ? 'dispatched_from_warehouse' : 'carrier_has_parcel',
    };
  }
  return { classification: 'pre_handover', reason: 'no_handover_evidence' };
}

/** Short staff-facing explanation for each reason (shown on the order page). */
export const CLASSIFICATION_REASON_TEXT: Record<CarrierEventClassificationReason, string> = {
  carrier_not_yet_collected: 'The carrier has not collected the parcel yet.',
  carrier_has_parcel: 'The carrier has the parcel.',
  dispatched_from_warehouse: 'The parcel left our warehouse.',
  no_handover_evidence: 'Nothing shows the carrier received the parcel.',
  outcome_unclear: 'The carrier reported an unclear outcome (for example lost or damaged).',
  status_not_documented: 'The carrier sent a status that is not in its documentation.',
  cancel_after_handover: 'The carrier cancelled after it received the parcel.',
  cancel_after_handover_return: 'The carrier stopped the shipment after it left our warehouse: it is a return.',
  cancel_after_return_started: 'The carrier stopped the shipment after its return had started.',
  cancel_pending_courier_confirmation: 'The carrier cancelled, but its courier has not confirmed.',
  cancel_timing_not_documented: 'The carrier does not document when a cancel can happen.',
  carrier_had_parcel_not_dispatched: 'The carrier reported having the parcel, but our warehouse never dispatched it.',
  deleted_by_us: 'We deleted the shipment at the carrier.',
  lookup_not_found: 'The carrier no longer finds this shipment.',
};
