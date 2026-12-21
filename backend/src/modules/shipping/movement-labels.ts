import { normalizeArabic } from './arabic-text';
import { movementReasonKey } from './movement-reason';
import { joudStatusFromCode } from './providers/delivery-joud/delivery-joud.statuses';
import { BABEL_EXPRESS_CODE, DELIVERY_JOUD_CODE } from './shipping.constants';

/**
 * M1-01b (D-127): the ONE label mapping layer for the shipment-movement log.
 *
 * Every movement entry (a carrier event from any adapter, a catch-up sync event, or a staff entry)
 * is shown with an EMDAD label. The admin portal shows the EMDAD label plus the raw carrier text;
 * the client portal shows the label only (never the raw text, a staff comment or a carrier name).
 *
 * ---------------------------------------------------------------------------------------------
 * LABEL TABLE (for the owner to check, D-127.4). Arabic = approved by the owner (M1-01 issue file)
 * unless marked "generic". English is a proposal written for every Arabic label.
 *
 * A. Babel Express (mapped by code first, then by free text)
 *   ArrivedToHub  "وصلت الشحنة الى نقطة التحويل"   (owner 2026-12-16, D-141: by the journey stage)
 *       before EnRoute  AR: وصلت إلى مركز الانطلاق     EN: Arrived at the departure centre
 *       after EnRoute   AR: وصلت إلى مدينة التسليم     EN: Arrived at the delivery city
 *       (resolveArrivalLabels; one event alone is the departure centre)
 *   EnRoute       "الشحنة ضمن النقل"
 *       AR: الشحنة في طريقها إلى مدينة التسليم    EN: The shipment is on its way to the delivery city
 *   OutForDelivery "خرجت الشحنة للتسليم"
 *       AR: خرجت للتسليم مع المندوب               EN: Out for delivery with the courier
 *   DeliveryContact "تم الاتصال بالمستلم والاتفاق على تفاصيل التسليم"
 *       AR: تم التواصل مع العميل والاتفاق على موعد التسليم
 *       EN: Contacted the customer and agreed the delivery time
 *       (a DeliveryContact whose text says no answer / postponed / unavailable gets the generic
 *        "Shipment update" label: the approved label only covers a successful agreement)
 *   Delivered     "تم تسليم الشحنة"
 *       AR: تم التسليم بنجاح                      EN: Delivered successfully
 *   Any other Babel code or text (Created, DeliveryFailed, ReturnedToSender, ...) -> the generic
 *   label of its normalized status (section B).
 *
 * B. Generic EMDAD label per normalized status (Sila, Fatih, Sena, Joud, mock, and Babel codes that
 *    are not in section A). All "generic".
 *   in_transit            AR: الشحنة في طريقها إلى مدينة التسليم  EN: The shipment is on its way to the delivery city
 *   (D-141) a carrier code that means "not moving yet" (created, pending, new, processing, ...) is
 *   "Shipment update"; a carrier "postponed" is the staff label delivery_postponed.
 *   out_for_delivery      AR: خرجت للتسليم مع المندوب           EN: Out for delivery with the courier
 *   delivered             AR: تم التسليم بنجاح                  EN: Delivered successfully
 *   delivery_failed       AR: محاولة تسليم غير ناجحة            EN: Unsuccessful delivery attempt
 *   return_created        AR: تم إنشاء طلب إرجاع               EN: A return was created
 *   returning_to_sender   AR: الشحنة في طريق العودة            EN: The shipment is on its way back
 *   returned_to_sender    AR: عادت الشحنة إلى المرسل            EN: The shipment returned to the sender
 *   returned              AR: عادت الشحنة إلى المرسل            EN: The shipment returned to the sender
 *   cancelled             AR: تم إلغاء الشحنة                   EN: The shipment was cancelled
 *   unknown / anything else
 *                         AR: تحديث على الشحنة                  EN: Shipment update
 *   The raw carrier text is shown to staff only.
 *
 * C. Staff built-in labels (the "extra manual statuses" of the M1-01 issue file + failed attempt)
 *   left_main_warehouse        AR: خرجت من المستودع الرئيسي إلى مركز الانطلاق
 *                              EN: Left the main warehouse for the departure centre
 *   arrived_departure_centre   AR: وصلت إلى مركز الانطلاق                 (owner 2026-12-12)
 *                              EN: Arrived at the departure centre
 *   in_transit_between_governorates AR: الشحنة في طريقها إلى مدينة التسليم (D-141, owner 2026-12-16)
 *                              EN: The shipment is on its way to the delivery city
 *   contacted_delivery_agreed  AR: تم التواصل مع العميل والاتفاق على موعد التسليم (owner 2026-12-12)
 *                              EN: Contacted the customer and agreed the delivery time
 *   arrived_delivery_city      AR: وصلت إلى مدينة التسليم
 *                              EN: Arrived at the delivery city
 *   contacted_no_answer        AR: تم التواصل مع العميل ولم يتم الرد
 *                              EN: Contacted the customer, no answer
 *   phone_off_message_sent     AR: هاتف العميل مغلق - تم إرسال رسالة للمتابعة
 *                              EN: The customer's phone is off, a follow-up message was sent
 *   delivery_postponed         AR: تم الاتفاق مع العميل على تأجيل التسليم
 *                              EN: Delivery postponed by agreement with the customer
 *   undeliverable_phone_closed AR: تعذر التسليم - العميل أغلق هاتفه بعد التواصل
 *                              EN: Delivery not possible, the customer switched off the phone after contact
 *   returned_customer_refused  AR: مرتجعة - العميل رفض الاستلام
 *                              EN: Returned, the customer refused the delivery
 *   failed_attempt             AR: محاولة تسليم غير ناجحة
 *                              EN: Failed delivery attempt
 * ---------------------------------------------------------------------------------------------
 */

export type MovementLabel = {
  /** Stable key of the label (for tests and for storing a staff choice). */
  key: string;
  ar: string;
  en: string;
  /** True when the label is the carrier-agnostic fallback of a status (not a carrier-specific approved row). */
  generic: boolean;
};

/** Normalized carrier statuses (kept as plain strings so this file has no dependency on adapters). */
export type MovementNormalizedStatus =
  | 'in_transit'
  | 'out_for_delivery'
  | 'delivered'
  | 'delivery_failed'
  | 'return_created'
  | 'returning_to_sender'
  | 'returned_to_sender'
  | 'returned'
  | 'cancelled'
  | 'unknown';

const GENERIC_BY_STATUS: Record<MovementNormalizedStatus, { ar: string; en: string }> = {
  // Owner 2026-12-16 (D-141): every carrier's "on the way" is the owner's EnRoute name.
  in_transit: { ar: 'الشحنة في طريقها إلى مدينة التسليم', en: 'The shipment is on its way to the delivery city' },
  out_for_delivery: { ar: 'خرجت للتسليم مع المندوب', en: 'Out for delivery with the courier' },
  delivered: { ar: 'تم التسليم بنجاح', en: 'Delivered successfully' },
  delivery_failed: { ar: 'محاولة تسليم غير ناجحة', en: 'Unsuccessful delivery attempt' },
  return_created: { ar: 'تم إنشاء طلب إرجاع', en: 'A return was created' },
  returning_to_sender: { ar: 'الشحنة في طريق العودة', en: 'The shipment is on its way back' },
  returned_to_sender: { ar: 'عادت الشحنة إلى المرسل', en: 'The shipment returned to the sender' },
  returned: { ar: 'عادت الشحنة إلى المرسل', en: 'The shipment returned to the sender' },
  cancelled: { ar: 'تم إلغاء الشحنة', en: 'The shipment was cancelled' },
  unknown: { ar: 'تحديث على الشحنة', en: 'Shipment update' },
};

/** The label used for an unknown status. Its raw text is for staff only. */
export const UNKNOWN_MOVEMENT_LABEL: MovementLabel = {
  key: 'shipment_update',
  ...GENERIC_BY_STATUS.unknown,
  generic: true,
};

/**
 * Owner 2026-12-16 (D-141): Babel's "arrived at the transfer point" is named by the stage of the journey.
 * Before the shipment is on its way (no EnRoute yet) it is the departure centre; after it, the delivery
 * city. One event alone is labelled as the departure centre; `resolveArrivalLabels` (which sees the whole
 * movement list) renames an arrival that follows an "on its way" step. Production: Babel sends
 * Created > ArrivedToHub > EnRoute > ArrivedToHub > OutForDelivery.
 */
export const BABEL_ARRIVED_DEPARTURE_LABEL: MovementLabel = {
  key: 'babel_arrived_departure_centre',
  ar: 'وصلت إلى مركز الانطلاق',
  en: 'Arrived at the departure centre',
  generic: false,
};
export const BABEL_ARRIVED_DELIVERY_CITY_LABEL: MovementLabel = {
  key: 'babel_arrived_delivery_city',
  ar: 'وصلت إلى مدينة التسليم',
  en: 'Arrived at the delivery city',
  generic: false,
};
/**
 * P-010 (client 2026-12-20): Babel's arrival at its hub once the shipment has been out for delivery is the
 * parcel coming back after a failed attempt (production: 244 of 253 failed deliveries), "a normal step of the
 * return path, not a new arrival in the delivery city and not out of order". It never takes a journey rank.
 */
export const BABEL_ARRIVED_DELIVERY_POINT_LABEL: MovementLabel = {
  key: 'babel_arrived_delivery_point',
  ar: 'وصلت إلى نقطة التسليم',
  en: 'Arrived at the delivery point',
  generic: false,
};
/**
 * P-010: a carrier stop or cancel after the parcel left us (Babel's undocumented `Cancelled` "تم ايقاف الشحنة",
 * a Sila / Fatih / Sena / Joud cancel after handover) is the start of a return, never a cancellation:
 * "a sub-status of the return, never counted with the cancelled orders". Babel: 818 stops, 526 followed by a
 * return follow-up and 196 by the hand-back; Sila: 174 of 193 cancels came after the parcel left.
 */
export const CARRIER_STOPPED_RETURN_LABEL: MovementLabel = {
  key: 'shipment_stopped_return',
  ar: 'تم إيقاف الشحنة وتحديدها كمرتجع',
  en: 'Shipment stopped and marked as a return',
  generic: false,
};
/**
 * P-010: Babel "تم تسليم الشحنة الى المرسل" (ReturnedToSender) is the parcel handed back to our warehouse: the
 * return received at the warehouse, kept apart from a delivery to the customer (other colour, never counted as
 * delivered). The warehouse check and the stock entry still happen when staff confirm the return.
 */
export const BABEL_RETURNED_TO_WAREHOUSE_LABEL: MovementLabel = {
  key: 'babel_returned_to_warehouse',
  ar: 'تم استلام المرتجع في المستودع',
  en: 'Return received at the warehouse',
  generic: false,
};
/**
 * P-010: order statuses where the parcel is with the carrier or coming back. A carrier cancel then is a stopped
 * return. Delivered/completed are left out: a cancel after delivery is for staff to review.
 */
const LEFT_US_STATUSES: ReadonlySet<string> = new Set([
  'shipped',
  'out_for_delivery',
  'failed_delivery',
  'return_pending_receipt',
  'returned',
]);

/** P-010: is this carrier cancel really a stopped return (not lost/damaged, not an unconfirmed cancel)? */
export function isStoppedReturn(orderStatus: string, cancelKeepsLabel: boolean | null | undefined): boolean {
  return LEFT_US_STATUSES.has(orderStatus) && !cancelKeepsLabel;
}

/**
 * P-010: our name for the last carrier event in an Orders list (admin and client) when it is one of the return
 * steps the client named; null = keep the carrier's text (an arrival cannot be named from one row).
 */
export function returnStepLabel(
  orderStatus: string,
  event: { labelKey?: string | null; cancelKeepsLabel?: boolean | null },
): MovementLabel | null {
  if (event.labelKey === CARRIER_STOPPED_RETURN_LABEL.key) return CARRIER_STOPPED_RETURN_LABEL;
  if (event.labelKey === BABEL_RETURNED_TO_WAREHOUSE_LABEL.key) return BABEL_RETURNED_TO_WAREHOUSE_LABEL;
  if (event.labelKey === 'generic_cancelled' && isStoppedReturn(orderStatus, event.cancelKeepsLabel)) return CARRIER_STOPPED_RETURN_LABEL;
  return null;
}

/** @deprecated D-141: kept for older callers; an arrival is labelled by its stage now. */
export const BABEL_TRANSFER_POINT_LABEL: MovementLabel = BABEL_ARRIVED_DEPARTURE_LABEL;

/** Label keys of the "on its way to the delivery city" step (any carrier, or staff). */
const ON_THE_WAY_KEYS = new Set(['babel_en_route', 'generic_in_transit', 'in_transit_between_governorates']);
/** Label keys at or after the delivery city: an arrival after them is the delivery city too. */
const AT_DELIVERY_CITY_OR_LATER_KEYS = new Set([
  'arrived_delivery_city',
  'babel_arrived_delivery_city',
]);
/**
 * P-010: label keys that show the shipment has been out for delivery (or its delivery failed, or its return
 * started). An arrival at a hub after any of them, however many steps later, is the delivery point.
 */
const DELIVERY_STARTED_KEYS = new Set([
  'babel_out_for_delivery',
  'generic_out_for_delivery',
  // An agreed delivery time can come before the parcel reaches the delivery city: it does not count.
  'contacted_no_answer',
  'phone_off_message_sent',
  'delivery_postponed',
  'undeliverable_phone_closed',
  'failed_attempt',
  'generic_delivery_failed',
  'returned_customer_refused',
  'shipment_stopped_return',
  'generic_return_created',
  'generic_returning_to_sender',
]);

/**
 * D-141 + P-010: names each Babel arrival by its stage. `labels` must be in time order (oldest first); returns
 * a new array of the same length. Once the shipment has been out for delivery (or failed, or its return
 * started) an arrival is the delivery point; after an "on its way" step (or the delivery city) it is the
 * delivery city; any earlier arrival is the departure centre.
 */
export function resolveArrivalLabels(labels: ReadonlyArray<MovementLabel>): MovementLabel[] {
  let pastDeparture = false;
  let deliveryStarted = false;
  return labels.map((label) => {
    if (label.key === BABEL_ARRIVED_DEPARTURE_LABEL.key) {
      if (deliveryStarted) return BABEL_ARRIVED_DELIVERY_POINT_LABEL;
      if (pastDeparture) return BABEL_ARRIVED_DELIVERY_CITY_LABEL;
    }
    if (DELIVERY_STARTED_KEYS.has(label.key)) deliveryStarted = true;
    if (ON_THE_WAY_KEYS.has(label.key) || AT_DELIVERY_CITY_OR_LATER_KEYS.has(label.key) || deliveryStarted) {
      pastDeparture = true;
    }
    return label;
  });
}

/**
 * D-141: carrier codes that mean the shipment exists but has not left yet (created, pending, processing,
 * awaiting the merchant, ready for pickup). No owner name fits them, so they are a plain "Shipment update"
 * (never "on its way"). Production sends Sila pending / new / processing and Fatih pending.
 */
const NOT_YET_MOVING_CODES = new Set([
  'created',
  'pending',
  'new',
  'draft',
  'confirmed',
  'processing',
  'awaiting_merchant',
  'ready_for_pickup',
]);

/** D-141: a carrier's "postponed" is the owner's "postponed by agreement with the customer". */
const POSTPONED_CODES = new Set(['postponed', 'postponed_delivery']);

/** Babel rows of the owner-approved table (M1-01 issue file). */
const BABEL_APPROVED: Record<
  'EnRoute' | 'OutForDelivery' | 'DeliveryContact' | 'Delivered',
  MovementLabel
> = {
  EnRoute: {
    key: 'babel_en_route',
    ar: 'الشحنة في طريقها إلى مدينة التسليم',
    en: 'The shipment is on its way to the delivery city',
    generic: false,
  },
  OutForDelivery: {
    key: 'babel_out_for_delivery',
    ar: 'خرجت للتسليم مع المندوب',
    en: 'Out for delivery with the courier',
    generic: false,
  },
  DeliveryContact: {
    key: 'babel_delivery_contact',
    ar: 'تم التواصل مع العميل والاتفاق على موعد التسليم',
    en: 'Contacted the customer and agreed the delivery time',
    generic: false,
  },
  Delivered: {
    key: 'babel_delivered',
    ar: 'تم التسليم بنجاح',
    en: 'Delivered successfully',
    generic: false,
  },
};

/** Every Babel code that has an approved (or approved-generic) label, with its label. For tests and docs. */
export const BABEL_CODE_LABELS: Record<string, MovementLabel> = {
  ArrivedToHub: BABEL_ARRIVED_DEPARTURE_LABEL,
  EnRoute: BABEL_APPROVED.EnRoute,
  OutForDelivery: BABEL_APPROVED.OutForDelivery,
  DeliveryContact: BABEL_APPROVED.DeliveryContact,
  Delivered: BABEL_APPROVED.Delivered,
};

type BabelApprovedCode = 'ArrivedToHub' | 'EnRoute' | 'OutForDelivery' | 'DeliveryContact' | 'Delivered';
/** P-010: the return path. `ReturnCreated` is CreatedFollowupShipment when its text says it is a return. */
type BabelReturnCode = 'Cancelled' | 'ReturnCreated' | 'ReturnedToSender';
type BabelCode = BabelApprovedCode | BabelReturnCode;

const BABEL_CODE_ALIASES: Record<string, BabelCode> = {
  arrivedtohub: 'ArrivedToHub',
  enroute: 'EnRoute',
  outfordelivery: 'OutForDelivery',
  deliverycontact: 'DeliveryContact',
  delivered: 'Delivered',
  // P-010: undocumented in Babel's webhooks, seen in every polled return history ("تم ايقاف الشحنة").
  cancelled: 'Cancelled',
  returnedtosender: 'ReturnedToSender',
};

/**
 * P-010: return phrases read BEFORE the code. A stored poll row carries the shipment's overall code with the
 * text of another update (production: "تم ايقاف الشحنة" and "بانتظار الاعادة الى المرسل" stored under
 * ArrivedToHub), and "تم تسليم الشحنة الى المرسل" also contains the delivered phrase. Normalised text
 * (ى→ي, ة→ه, إ→ا). The hand-back phrases are exact: "بانتظار الاعادة الى المرسل" (waiting to go back) is the
 * stop, never the hand-back.
 */
const BABEL_RETURN_TEXT_RULES: Array<{ code: BabelReturnCode; phrases: string[] }> = [
  {
    code: 'ReturnedToSender',
    phrases: ['تم تسليم الشحنه الي المرسل', 'تمت الاعاده الي المرسل', 'تم ارجاع الشحنه الي المرسل'],
  },
  { code: 'Cancelled', phrases: ['تم ايقاف الشحنه', 'تم ايفاف الشحنه', 'بانتظار الاعاده الي المرسل'] },
  { code: 'ReturnCreated', phrases: ['تكوين شحنه الاعاده'] },
];
/** Raw codes (lower case, no separators) whose own meaning always wins over a return phrase. */
const BABEL_CODES_NEVER_RELABELLED: ReadonlySet<string> = new Set([
  'deliverycontact',
  'deliveryfailed',
  'outfordelivery',
  // Lost or destroyed: nothing comes back.
  'shipmentlost',
  'disposed',
]);

/** The carrier's own status text without a courier note: the adapter writes "<status> - <note>". */
function babelStatusSegment(value: string): string {
  return normalizeArabic(value.split(' - ')[0] ?? '');
}

function babelReturnCodeFromText(raw: string, text: string): BabelReturnCode | null {
  for (const candidate of [babelStatusSegment(text), babelStatusSegment(raw)]) {
    if (!candidate) continue;
    for (const rule of BABEL_RETURN_TEXT_RULES) {
      if (rule.phrases.some((p) => candidate.includes(p))) return rule.code;
    }
  }
  return null;
}

/** Babel free text -> code. Order matters: the more specific phrases first. */
const BABEL_TEXT_RULES: Array<{ code: BabelApprovedCode; phrases: string[] }> = [
  { code: 'ArrivedToHub', phrases: ['نقطه التحويل'] },
  { code: 'EnRoute', phrases: ['الشحنه ضمن النقل'] },
  { code: 'OutForDelivery', phrases: ['خرجت الشحنه للتسليم', 'خرجت للتسليم'] },
  { code: 'DeliveryContact', phrases: ['الاتصال بالمستلم', 'تم التواصل مع العميل'] },
  { code: 'Delivered', phrases: ['تم تسليم الشحنه', 'تم التسليم'] },
];

/** P-010: the normalized statuses a carrier cancel takes when it is applied as the start of a return. */
const RETURN_STATUSES_OF_A_CANCEL: ReadonlySet<string> = new Set(['return_created', 'returning_to_sender']);

/** A DeliveryContact that failed or postponed is not the approved "agreed on a time" label. */
const CONTACT_FAILURE_PHRASES = ['لم يتم الرد', 'فشل', 'غير متاح', 'تاجيل', 'مغلق', 'لا يرد', 'تعذر'];

/** Phrases of CONTACT_FAILURE_PHRASES that mean the delivery itself failed (not only the call). */
const CONTACT_FAILED_DELIVERY_PHRASES = ['فشل', 'تعذر'];

/** A failed contact, by its words ("no request to postpone" is not one). */
const contactFailedWithoutPostponement = (normalizedText: string) =>
  CONTACT_FAILURE_PHRASES.some((p) => p !== 'تاجيل' && normalizedText.includes(p));

/** The phrase of CONTACT_FAILURE_PHRASES that means "postponed" (M1-03: a reset, not a failure). */
const POSTPONED_CONTACT_PHRASE = 'تاجيل';

/**
 * D-154: is this contact really a postponement agreed with the customer? Not when the same text says the customer
 * refused, did not answer or gives another standard reason ("رفض الاستلام - تأجيل متكرر" was titled "agreed to
 * postpone"), nor when it says there was no request to postpone.
 */
function isPostponedContact(raw: string, text: string, notes: string | null | undefined, normalizedText: string): boolean {
  return (
    normalizedText.includes(POSTPONED_CONTACT_PHRASE) &&
    !normalizedText.includes('لم يتواجد طلب التاجيل') &&
    !movementReasonKey(raw, text, notes)
  );
}

function babelCodeFrom(raw: string, text: string): BabelCode | null {
  const key = raw.replace(/[\s_-]+/g, '').toLowerCase();
  // P-010: a return phrase wins over the shipment-level code a poll row carries, never over a contact,
  // a failed delivery or out for delivery (their text may carry a courier note).
  if (!BABEL_CODES_NEVER_RELABELLED.has(key)) {
    const returnCode = babelReturnCodeFromText(raw, text);
    if (returnCode) return returnCode;
  }
  if (key && BABEL_CODE_ALIASES[key]) return BABEL_CODE_ALIASES[key];
  // Free text, from the code field (the adapter sometimes stores the Arabic text as the code) or the text field.
  for (const candidate of [normalizeArabic(raw), normalizeArabic(text)]) {
    if (!candidate) continue;
    for (const rule of BABEL_TEXT_RULES) {
      if (rule.phrases.some((p) => candidate.includes(p))) return rule.code;
    }
  }
  return null;
}

function genericLabel(status: string | null | undefined): MovementLabel {
  const s = (status ?? '').trim().toLowerCase() as MovementNormalizedStatus;
  if (!GENERIC_BY_STATUS[s] || s === 'unknown') return UNKNOWN_MOVEMENT_LABEL;
  return { key: `generic_${s}`, ...GENERIC_BY_STATUS[s], generic: true };
}

/**
 * Best-effort normalized status for a LIVE carrier timeline event (the carrier history API has no
 * normalized status). Only used to pick a generic label; unknown stays "Shipment update".
 */
export function inferNormalizedStatus(
  rawStatusOrCode?: string | null,
  rawText?: string | null,
): MovementNormalizedStatus {
  const code = (rawStatusOrCode ?? '').toLowerCase().replace(/[\s-]+/g, '_');
  const text = normalizeArabic(rawText ?? '');
  if (/return(ed)?_to_sender|returned_to_sender|return_arrived|return_picked_up|merchant_collected/.test(code))
    return 'returned_to_sender';
  if (/returning/.test(code)) return 'returning_to_sender';
  if (/return_created|return_request/.test(code)) return 'return_created';
  if (/out_?for_?delivery|ofd|on_the_way_to_customer/.test(code)) return 'out_for_delivery';
  if (/delivery_?failed|failed|undelivered|rejected/.test(code)) return 'delivery_failed';
  if (/cancel/.test(code)) return 'cancelled';
  if (/(^|_)delivered(_|$)|^completed$/.test(code)) return 'delivered';
  if (/transit|picked_?up|en_?route|hub|arrived|dispatched|shipped/.test(code)) return 'in_transit';
  if (text.includes('خرجت') && text.includes('للتسليم')) return 'out_for_delivery';
  // P-010: "delivered / returned to the sender" is a return, never a delivery (read before "تم تسليم");
  // "waiting to go back to the sender" is still on its way back.
  const toSender = text.includes('الي المرسل') || text.includes('للمرسل');
  if (toSender && text.includes('بانتظار')) return 'returning_to_sender';
  if (toSender) return 'returned_to_sender';
  if (text.includes('تم تسليم') || text.includes('تم التسليم')) return 'delivered';
  if (text.includes('فشل') || text.includes('تعذر')) return 'delivery_failed';
  if (text.includes('ملغ') || text.includes('الغاء')) return 'cancelled';
  if (text.includes('نقل') || text.includes('وصلت')) return 'in_transit';
  return 'unknown';
}

/**
 * M1-03 (D-135): the outcome of a Babel "delivery contact" event, from the same code matcher and the
 * same CONTACT_FAILURE_PHRASES the label uses (no second text matcher). A contact that was postponed is
 * a reset; one that failed (no answer, phone off, unreachable) is a contact failure; an agreed time is
 * neither. Every other event returns null.
 */
export function deliveryContactOutcome(
  providerCode: string | null | undefined,
  rawStatusOrCode: string | null | undefined,
  rawText?: string | null,
  /** D-154: Babel's webhook puts the standard reason here, not in the text. */
  notes?: string | null,
): 'failure' | 'postponed' | null {
  if ((providerCode ?? '').toUpperCase() !== BABEL_EXPRESS_CODE) return null;
  const raw = (rawStatusOrCode ?? '').trim();
  const text = (rawText ?? '').trim();
  if (babelCodeFrom(raw, text) !== 'DeliveryContact') return null;
  const normalizedText = normalizeArabic(`${raw} ${text}`);
  if (isPostponedContact(raw, text, notes, normalizedText)) return 'postponed';
  if (contactFailedWithoutPostponement(normalizedText)) return 'failure';
  return null;
}

/**
 * The EMDAD label of one carrier event.
 * @param providerCode    carrier code (Babel is mapped by its own approved table; every other carrier is generic)
 * @param rawStatusOrCode the carrier's status code (or, when it has none, its status text)
 * @param normalizedStatus the normalized status the adapter gave the event (optional for live history)
 * @param rawText         the carrier's text for the event (optional; used for Babel free-text matching)
 * @param notes           the event's second text: Babel's webhook puts the standard reason there (D-154)
 */
export function movementLabel(
  providerCode: string | null | undefined,
  rawStatusOrCode: string | null | undefined,
  normalizedStatus?: string | null,
  rawText?: string | null,
  notes?: string | null,
): MovementLabel {
  const raw = (rawStatusOrCode ?? '').trim();
  const text = (rawText ?? '').trim();
  if ((providerCode ?? '').toUpperCase() === BABEL_EXPRESS_CODE) {
    const code = babelCodeFrom(raw, text);
    // P-010: the return path is never "cancelled" or "delivered".
    if (code === 'Cancelled') return CARRIER_STOPPED_RETURN_LABEL;
    if (code === 'ReturnedToSender') return BABEL_RETURNED_TO_WAREHOUSE_LABEL;
    if (code === 'ReturnCreated') return genericLabel('return_created');
    if (code === 'ArrivedToHub') return BABEL_ARRIVED_DEPARTURE_LABEL;
    if (code === 'DeliveryContact') {
      const normalizedText = normalizeArabic(`${raw} ${text}`);
      // D-141: a postponed contact is the owner's "postponed" step (it may repeat, like the staff one).
      if (isPostponedContact(raw, text, notes, normalizedText)) return staffMovementLabel('delivery_postponed')!;
      // A contact that failed or has no usable answer is not "agreed on a time".
      // Owner 2026-12-16: no "Shipment update" any more; a failed contact is the matching EMDAD step.
      if (CONTACT_FAILED_DELIVERY_PHRASES.some((p) => normalizedText.includes(p))) return genericLabel('delivery_failed');
      // D-154: a standard reason (refused, out of coverage, ...) is never titled "agreed the delivery time".
      const reason = movementReasonKey(raw, text, notes);
      if (reason === 'no_answer' || reason === 'out_of_coverage') return staffMovementLabel('contacted_no_answer')!;
      if (reason) return genericLabel('delivery_failed');
      if (contactFailedWithoutPostponement(normalizedText)) return staffMovementLabel('contacted_no_answer')!;
      return BABEL_APPROVED.DeliveryContact;
    }
    if (code) return BABEL_APPROVED[code];
  }
  const codeKey = raw.toLowerCase().replace(/[\s-]+/g, '_');
  // P-010: a carrier cancel after handover is applied as the start of a return (shipping-tracking.service).
  if (/cancel|الغاء|إلغاء|ملغ/.test(codeKey) && RETURN_STATUSES_OF_A_CANCEL.has(String(normalizedStatus ?? ''))) {
    return CARRIER_STOPPED_RETURN_LABEL;
  }
  if (POSTPONED_CODES.has(codeKey)) return staffMovementLabel('delivery_postponed')!;
  if (NOT_YET_MOVING_CODES.has(codeKey)) return UNKNOWN_MOVEMENT_LABEL;
  // Joud's own codes (`returned_delivered` is a return, never a delivery).
  const joud = (providerCode ?? '').toUpperCase() === DELIVERY_JOUD_CODE ? joudStatusFromCode(raw) : null;
  // Joud's code wins over the stored status: rows stored before the table had `returned_delivered` as delivered.
  const status =
    joud ?? (normalizedStatus && normalizedStatus !== 'unknown' ? normalizedStatus : inferNormalizedStatus(raw, text));
  return genericLabel(status);
}

// ---------------------------------------------------------------------------------------------
// Staff built-in labels
// ---------------------------------------------------------------------------------------------

export type StaffMovementLabelKey =
  | 'left_main_warehouse'
  | 'arrived_departure_centre'
  | 'in_transit_between_governorates'
  | 'arrived_delivery_city'
  | 'contacted_delivery_agreed'
  | 'contacted_no_answer'
  | 'phone_off_message_sent'
  | 'delivery_postponed'
  | 'undeliverable_phone_closed'
  | 'delivered_successfully'
  | 'returned_customer_refused'
  | 'failed_attempt';

export type StaffMovementLabel = { key: StaffMovementLabelKey; ar: string; en: string };

/** The fixed list a staff member picks from. Keys are stable (they are stored and sent by the API). */
export const STAFF_MOVEMENT_LABELS: ReadonlyArray<StaffMovementLabel> = [
  {
    key: 'left_main_warehouse',
    ar: 'خرجت من المستودع الرئيسي إلى مركز الانطلاق',
    en: 'Left the main warehouse for the departure centre',
  },
  // Owner 2026-12-12: three more built-in steps (journey steps 2, 3 and 6 of movement-sequence.ts).
  { key: 'arrived_departure_centre', ar: 'وصلت إلى مركز الانطلاق', en: 'Arrived at the departure centre' },
  // D-141: the owner's name for this step is the EnRoute one (the key stays: it is stored).
  {
    key: 'in_transit_between_governorates',
    ar: 'الشحنة في طريقها إلى مدينة التسليم',
    en: 'The shipment is on its way to the delivery city',
  },
  { key: 'arrived_delivery_city', ar: 'وصلت إلى مدينة التسليم', en: 'Arrived at the delivery city' },
  {
    key: 'contacted_delivery_agreed',
    ar: 'تم التواصل مع العميل والاتفاق على موعد التسليم',
    en: 'Contacted the customer and agreed the delivery time',
  },
  {
    key: 'contacted_no_answer',
    ar: 'تم التواصل مع العميل ولم يتم الرد',
    en: 'Contacted the customer, no answer',
  },
  {
    key: 'phone_off_message_sent',
    ar: 'هاتف العميل مغلق - تم إرسال رسالة للمتابعة',
    en: "The customer's phone is off, a follow-up message was sent",
  },
  {
    key: 'delivery_postponed',
    ar: 'تم الاتفاق مع العميل على تأجيل التسليم',
    en: 'Delivery postponed by agreement with the customer',
  },
  {
    key: 'undeliverable_phone_closed',
    ar: 'تعذر التسليم - العميل أغلق هاتفه بعد التواصل',
    en: 'Delivery not possible, the customer switched off the phone after contact',
  },
  // D-141: closes the journey; added by the system when the order becomes Delivered, or by staff.
  { key: 'delivered_successfully', ar: 'تم التسليم بنجاح', en: 'Delivered successfully' },
  {
    key: 'returned_customer_refused',
    ar: 'مرتجعة - العميل رفض الاستلام',
    en: 'Returned, the customer refused the delivery',
  },
  { key: 'failed_attempt', ar: 'محاولة تسليم غير ناجحة', en: 'Failed delivery attempt' },
];

export const STAFF_MOVEMENT_LABEL_KEYS: ReadonlyArray<StaffMovementLabelKey> = STAFF_MOVEMENT_LABELS.map(
  (l) => l.key,
);

export function isStaffMovementLabelKey(value: unknown): value is StaffMovementLabelKey {
  return typeof value === 'string' && (STAFF_MOVEMENT_LABEL_KEYS as readonly string[]).includes(value);
}

export function staffMovementLabel(key: string): MovementLabel | null {
  const found = STAFF_MOVEMENT_LABELS.find((l) => l.key === key);
  return found ? { key: found.key, ar: found.ar, en: found.en, generic: false } : null;
}

/** Stored in `normalizedStatus` of a one-off custom staff movement; its text is the row's description. */
export const CUSTOM_MOVEMENT_STATUS = 'custom_movement';
export const CUSTOM_MOVEMENT_KEY = 'custom_movement';
export const CUSTOM_MOVEMENT_MIN = 3;
export const CUSTOM_MOVEMENT_MAX = 120;

/** Event type written on a staff entry (the key of the chosen label is stored beside it). */
export const STAFF_ENTRY_EVENT_TYPE = 'staff_entry';

/** The label of one stored movement row (a staff entry or a carrier event). */
export function labelForStoredRow(row: {
  providerCode?: string | null;
  eventType?: string | null;
  normalizedStatus?: string | null;
  originalCarrierStatus?: string | null;
  eventDescription?: string | null;
  notes?: string | null;
  isCarrierEvent?: boolean | null;
}): MovementLabel {
  if (row.isCarrierEvent === false) {
    // Staff entries: failed attempts (and migrated ones) use the failed-attempt key; the others keep
    // the chosen key in `normalizedStatus`.
    if (row.eventType === 'failed_attempt') return staffMovementLabel('failed_attempt')!;
    const byKey = row.normalizedStatus ? staffMovementLabel(row.normalizedStatus) : null;
    if (byKey) return byKey;
    // A one-off custom movement: its own text is the label (same in both languages, never listed).
    if (row.eventType === STAFF_ENTRY_EVENT_TYPE && row.normalizedStatus === CUSTOM_MOVEMENT_STATUS) {
      const text = (row.eventDescription ?? '').trim();
      if (text) return { key: CUSTOM_MOVEMENT_KEY, ar: text, en: text, generic: false };
    }
    // Other internal rows (for example a manual shipment cancellation) use the generic label of their status.
    return genericLabel(row.normalizedStatus);
  }
  return movementLabel(
    row.providerCode,
    row.originalCarrierStatus || row.eventType,
    row.normalizedStatus,
    row.eventDescription,
    row.notes,
  );
}
