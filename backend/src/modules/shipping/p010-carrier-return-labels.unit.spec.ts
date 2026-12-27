/**
 * P-010 (client report 2026-12-20): carrier statuses on the shipment movement timeline.
 *
 * Built from real production sequences (read 2026-12-21):
 * - Babel's failed delivery: ... OutForDelivery > DeliveryContact > DeliveryFailed > ArrivedToHub (back at the hub)
 *   > `Cancelled` "تم ايقاف الشحنة" > CreatedFollowupShipment "تم تكوين شحنة الاعادة" > ReturnedToSender
 *   "تم تسليم الشحنة الى المرسل" (818 stops: 526 return follow-ups, 196 handed back, 5 continued under a new waybill).
 * - Order OMS-2026-10845 (the client's screenshot) showed the stop as "تم إلغاء الشحنة", the hub arrival as
 *   "وصلت إلى مدينة التسليم" + out of order, and the hand-back as "تم التسليم بنجاح".
 * - Sila sends `cancelled` after the parcel left us (174 of 193): really a return.
 *
 * The client's rules:
 * 1. A stop / cancel after the parcel left us is "تم إيقاف الشحنة وتحديدها كمرتجع", a return step, never a cancel.
 * 2. Babel "delivered to the sender" is "تم استلام المرتجع في المستودع", a return colour, never "delivered".
 * 3. A hub arrival once the shipment has been out for delivery is "وصلت إلى نقطة التسليم", never out of order.
 */
import {
  BABEL_ARRIVED_DELIVERY_CITY_LABEL,
  BABEL_ARRIVED_DELIVERY_POINT_LABEL,
  BABEL_RETURNED_TO_WAREHOUSE_LABEL,
  CARRIER_STOPPED_RETURN_LABEL,
  inferNormalizedStatus,
  movementLabel,
} from './movement-labels';
import { checkStaffMovementEntry, journeyAcceptance } from './movement-sequence';
import {
  clientStyleKey,
  labelLiveEvents,
  mergeStoredRows,
  storedRowToEvent,
  toClientMovementEvent as toClient,
  withArrivalStages,
  type MovementRow,
} from './movement-events';
import { BABEL_EXPRESS_CODE, DELIVERY_JOUD_CODE, SILA_SY_CODE } from './shipping.constants';
import { classifyCarrierEvent } from './carrier-event-classification';
import { clientLatestMovement as latestOfCard } from '../client-portal/oms/client-latest-movement';
import type { UnifiedShipmentMovementEvent } from './shipping-provider.interface';
import { movementStyle as adminMovementStyle } from '../../../../frontend/src/lib/oms-movement-style';
import { movementStyle } from '../../../../shared/design-system-next/lib/movement-style';

/** D-154: the client list reads the newest card; here that card is the order's last carrier event. */
const clientLatestMovement = (item: {
  status: string;
  statusChangedAt?: null;
  lastCarrierEvent: { labelKey: string; labelAr?: string; at: string | null; needsReview?: boolean; cancelKeepsLabel?: boolean; [key: string]: unknown };
}) => {
  const ev = item.lastCarrierEvent;
  return latestOfCard(item, {
    timestamp: ev.at ?? '2026-12-02T10:00:00.000Z',
    title: 'raw carrier text',
    source: 'carrier',
    labelKey: ev.labelKey,
    labelAr: ev.labelAr ?? 'label',
    labelEn: 'label',
    cancelKeepsLabel: ev.cancelKeepsLabel,
  });
};

const babel = (code: string, text = '') => movementLabel(BABEL_EXPRESS_CODE, code, undefined, text);

const STOP_AR = 'تم إيقاف الشحنة وتحديدها كمرتجع';
const RETURNED_AR = 'تم استلام المرتجع في المستودع';
const DELIVERY_POINT_AR = 'وصلت إلى نقطة التسليم';

/** A live Babel history update (what getTrackingHistory returns), oldest timestamps first in this helper. */
function live(code: string, text: string, at: string): UnifiedShipmentMovementEvent {
  return {
    timestamp: new Date(at).toISOString(),
    title: text,
    location: null,
    color: 'default',
    code,
    source: 'carrier',
    originalDescription: text,
  };
}

describe('P-010 Babel labels', () => {
  it('the stop is a return step, never "cancelled" (code, stored shipment-level text, awaiting-return text)', () => {
    expect(babel('Cancelled', 'تم ايقاف الشحنة')).toEqual(CARRIER_STOPPED_RETURN_LABEL);
    expect(babel('Cancelled', 'تم ايقاف الشحنة').ar).toBe(STOP_AR);
    // Stored poll rows carry the shipment-level code with the stop text (production: 60 + 54 rows).
    expect(babel('ArrivedToHub', 'تم ايقاف الشحنة')).toEqual(CARRIER_STOPPED_RETURN_LABEL);
    expect(babel('ArrivedToHub', 'تم ايفاف الشحنة')).toEqual(CARRIER_STOPPED_RETURN_LABEL);
    expect(babel('ArrivedToHub', 'بانتظار الاعادة الى المرسل')).toEqual(CARRIER_STOPPED_RETURN_LABEL);
  });

  it('"delivered to the sender" is the return received at the warehouse, never "delivered successfully"', () => {
    expect(babel('ReturnedToSender', 'تم تسليم الشحنة الى المرسل')).toEqual(BABEL_RETURNED_TO_WAREHOUSE_LABEL);
    expect(babel('ReturnedToSender', 'تمت الاعادة الى المرسل')).toEqual(BABEL_RETURNED_TO_WAREHOUSE_LABEL);
    expect(babel('ReturnedToSender', 'تم تسليم الشحنة الى المرسل').ar).toBe(RETURNED_AR);
    // The text alone (a row whose code is another one) is read the same way.
    expect(babel('', 'تم تسليم الشحنة الى المرسل')).toEqual(BABEL_RETURNED_TO_WAREHOUSE_LABEL);
    // A real delivery is unchanged.
    expect(babel('Delivered', 'تم تسليم الشحنة').ar).toBe('تم التسليم بنجاح');
  });

  it('a return follow-up is "a return was created"; a follow-up that continues under a new waybill stays hidden', () => {
    expect(babel('CreatedFollowupShipment', 'تم تكوين شحنة الاعادة').key).toBe('generic_return_created');
    expect(babel('CreatedFollowupShipment', 'تم اكمال الشحنة ببوليصة جديدة').key).toBe('shipment_update');
  });

  it('the new steps use the return colour (orange), never the delivered green; the delivery point is a place colour', () => {
    expect(adminMovementStyle(CARRIER_STOPPED_RETURN_LABEL.key).tone).toBe('orange');
    expect(adminMovementStyle(BABEL_RETURNED_TO_WAREHOUSE_LABEL.key).tone).toBe('orange');
    expect(adminMovementStyle(BABEL_ARRIVED_DELIVERY_POINT_LABEL.key).tone).toBe('sky');
    // The client portal gets the key without the carrier prefix and must find the same look.
    expect(movementStyle(clientStyleKey(BABEL_RETURNED_TO_WAREHOUSE_LABEL.key)).tone).toBe('orange');
    expect(movementStyle(clientStyleKey(BABEL_ARRIVED_DELIVERY_POINT_LABEL.key)).tone).toBe('sky');
    expect(movementStyle(clientStyleKey(CARRIER_STOPPED_RETURN_LABEL.key)).tone).toBe('orange');
  });

  it('no new label names a carrier (client portal rule)', () => {
    for (const l of [CARRIER_STOPPED_RETURN_LABEL, BABEL_RETURNED_TO_WAREHOUSE_LABEL, BABEL_ARRIVED_DELIVERY_POINT_LABEL]) {
      expect(`${l.ar} ${l.en}`).not.toMatch(/بابل|babel|الناقل|carrier/i);
      expect(clientStyleKey(l.key) ?? '').not.toMatch(/babel|sila|fatih|sena|joud/i);
    }
  });
});

describe('P-010 the screenshot order (OMS-2026-10845) end to end', () => {
  const history = [
    live('Created', 'تم تكوين الشحنة', '2026-12-09T07:20:00Z'),
    live('ArrivedToHub', 'وصلت الشحنة الى نقطة التحويل', '2026-12-09T15:00:00Z'),
    live('OutForDelivery', 'خرجت الشحنة للتسليم', '2026-12-10T06:30:00Z'),
    live('DeliveryFailed', 'فشل التسليم بعد الذهاب الى العنوان - تم الاتصال ورفض الاستلام - رفض الاستلام بسبب السعر', '2026-12-10T08:09:00Z'),
    live('ArrivedToHub', 'وصلت الشحنة الى نقطة التحويل', '2026-12-10T10:40:00Z'),
    live('Cancelled', 'تم ايقاف الشحنة', '2026-12-10T13:52:00Z'),
    live('ReturnedToSender', 'تم تسليم الشحنة الى المرسل', '2026-12-12T17:33:00Z'),
  ].reverse(); // the carrier API answers newest first

  // The only stored row: the hand-back, polled (stored only) because the webhook then pointed at staging.
  const stored: MovementRow[] = [
    {
      id: 'row-1',
      createdAt: new Date('2026-12-12T22:40:00Z'),
      eventTimestamp: new Date('2026-12-12T17:33:00Z'),
      eventType: 'ReturnedToSender',
      providerCode: BABEL_EXPRESS_CODE,
      normalizedStatus: 'returned_to_sender',
      originalCarrierStatus: 'ReturnedToSender',
      eventDescription: 'تم تسليم الشحنة الى المرسل',
      sourceType: 'poll',
      isCarrierEvent: true,
      status: 'recorded_store_only',
    },
  ];

  const timeline = mergeStoredRows(labelLiveEvents(BABEL_EXPRESS_CODE, history), stored);
  const byCode = (code: string) => timeline.filter((e) => e.code === code);

  it('the stop reads as a return, and is not out of order', () => {
    const [stop] = byCode('Cancelled');
    expect(stop.labelAr).toBe(STOP_AR);
    expect(stop.notAppliedReason).not.toBe('out_of_order');
  });

  it('the hub arrival after the failed attempt is the delivery point, without the out-of-order tag', () => {
    const arrivals = byCode('ArrivedToHub');
    const afterFailure = arrivals.find((e) => e.timestamp === new Date('2026-12-10T10:40:00Z').toISOString())!;
    expect(afterFailure.labelAr).toBe(DELIVERY_POINT_AR);
    expect(afterFailure.recordedOnly).toBeFalsy();
    expect(afterFailure.notAppliedReason).toBeUndefined();
  });

  it('the hand-back reads "return received at the warehouse", never "delivered"', () => {
    const [back] = byCode('ReturnedToSender');
    expect(back.labelAr).toBe(RETURNED_AR);
    expect(back.labelKey).not.toMatch(/delivered/);
    // It was only polled (the webhook went to staging): staff still see it was not applied.
    expect(back.notAppliedReason).toBe('stored_only');
  });

  it('nothing on the timeline says cancelled or delivered', () => {
    expect(timeline.map((e) => e.labelAr)).not.toContain('تم إلغاء الشحنة');
    expect(timeline.map((e) => e.labelAr)).not.toContain('تم التسليم بنجاح');
  });
});

describe('P-010 hub arrivals by stage', () => {
  const arrivalsOf = (codes: Array<[string, string]>) => {
    const events = codes.map(([c, t], i) => live(c, t, new Date(Date.UTC(2026, 11, 10, 6 + i)).toISOString()));
    return mergeStoredRows(labelLiveEvents(BABEL_EXPRESS_CODE, events.slice().reverse()), [])
      .filter((e) => e.code === 'ArrivedToHub')
      .reverse()
      .map((e) => ({ ar: e.labelAr, outOfOrder: e.notAppliedReason === 'out_of_order' }));
  };

  it('right after transit it stays the delivery city (unchanged)', () => {
    expect(
      arrivalsOf([
        ['ArrivedToHub', 'وصلت الشحنة الى نقطة التحويل'],
        ['EnRoute', 'الشحنة ضمن النقل'],
        ['ArrivedToHub', 'وصلت الشحنة الى نقطة التحويل'],
      ]),
    ).toEqual([
      { ar: 'وصلت إلى مركز الانطلاق', outOfOrder: false },
      { ar: BABEL_ARRIVED_DELIVERY_CITY_LABEL.ar, outOfOrder: false },
    ]);
  });

  it('after out for delivery, even with a contact step in between, it is the delivery point (never out of order)', () => {
    expect(
      arrivalsOf([
        ['ArrivedToHub', 'وصلت الشحنة الى نقطة التحويل'],
        ['EnRoute', 'الشحنة ضمن النقل'],
        ['ArrivedToHub', 'وصلت الشحنة الى نقطة التحويل'],
        ['OutForDelivery', 'خرجت الشحنة للتسليم'],
        ['DeliveryContact', 'فشل الاتصال بالمستلم لتحديد التسليم - تم الاتصال - رفض الاستلام'],
        ['ArrivedToHub', 'وصلت الشحنة الى نقطة التحويل'],
      ]).at(-1),
    ).toEqual({ ar: DELIVERY_POINT_AR, outOfOrder: false });
  });

  it('a second return to the hub (after a second attempt) is the delivery point again, not out of order', () => {
    const rows = arrivalsOf([
      ['OutForDelivery', 'خرجت الشحنة للتسليم'],
      ['DeliveryFailed', 'فشل التسليم بعد الذهاب الى العنوان'],
      ['ArrivedToHub', 'وصلت الشحنة الى نقطة التحويل'],
      ['OutForDelivery', 'خرجت الشحنة للتسليم'],
      ['DeliveryFailed', 'فشل التسليم بعد الذهاب الى العنوان'],
      ['ArrivedToHub', 'وصلت الشحنة الى نقطة التحويل'],
    ]);
    expect(rows).toEqual([
      { ar: DELIVERY_POINT_AR, outOfOrder: false },
      { ar: DELIVERY_POINT_AR, outOfOrder: false },
    ]);
  });
});

describe('P-010 the return leg of the journey', () => {
  const carrier = (key: string) => ({ key, carrier: true });

  it('stop > return created > received at the warehouse are all accepted', () => {
    expect(
      journeyAcceptance([
        carrier('babel_out_for_delivery'),
        carrier('generic_delivery_failed'),
        carrier(BABEL_ARRIVED_DELIVERY_POINT_LABEL.key),
        carrier(CARRIER_STOPPED_RETURN_LABEL.key),
        carrier('generic_return_created'),
        carrier(BABEL_RETURNED_TO_WAREHOUSE_LABEL.key),
      ]),
    ).toEqual([true, true, true, true, true, true]);
  });

  it('on its way back, then returned to the sender: both shown (the returned step is no longer hidden)', () => {
    expect(journeyAcceptance([carrier('generic_returning_to_sender'), carrier('generic_returned_to_sender')])).toEqual([true, true]);
  });

  it('a delivery after a stop is accepted (5 Babel and 3 Sila shipments were delivered after all)', () => {
    expect(journeyAcceptance([carrier(CARRIER_STOPPED_RETURN_LABEL.key), carrier('babel_delivered')])).toEqual([true, true]);
  });

  it('after the return is back at the warehouse, the journey is closed', () => {
    const existing = [CARRIER_STOPPED_RETURN_LABEL.key, BABEL_RETURNED_TO_WAREHOUSE_LABEL.key];
    expect(checkStaffMovementEntry(existing, 'arrived_delivery_city').ok).toBe(false);
    expect(checkStaffMovementEntry(existing, 'contacted_no_answer').ok).toBe(false);
  });

  it('once the return started, staff cannot add contact attempts (as before, when a return closed the journey)', () => {
    expect(checkStaffMovementEntry([CARRIER_STOPPED_RETURN_LABEL.key], 'contacted_no_answer')).toMatchObject({ ok: false, reason: 'closed' });
    expect(checkStaffMovementEntry(['generic_return_created'], 'failed_attempt')).toMatchObject({ ok: false, reason: 'closed' });
    // Before the return they still can.
    expect(checkStaffMovementEntry(['babel_out_for_delivery'], 'contacted_no_answer').ok).toBe(true);
  });

  it('a delivered shipment is still closed for every other step', () => {
    expect(checkStaffMovementEntry(['babel_delivered'], 'contacted_no_answer')).toMatchObject({ ok: false, reason: 'closed' });
    expect(checkStaffMovementEntry(['delivered_successfully'], CARRIER_STOPPED_RETURN_LABEL.key)).toMatchObject({ ok: false, reason: 'closed' });
  });
});

describe('P-010 other carriers: a cancel after the parcel left us is a return step', () => {
  const row = (over: Partial<MovementRow> & { eventTimestamp: Date }): MovementRow => ({
    createdAt: over.eventTimestamp,
    eventType: 'cargo.status_changed',
    providerCode: SILA_SY_CODE,
    isCarrierEvent: true,
    sourceType: 'webhook',
    status: 'processed',
    ...over,
  });
  const at = (h: number) => new Date(Date.UTC(2026, 11, 14, h));

  it('Sila: shipped > cancelled reads as a stopped return', () => {
    const rows: MovementRow[] = [
      {
        createdAt: at(1),
        eventTimestamp: at(1),
        eventType: 'staff_entry',
        normalizedStatus: 'left_main_warehouse',
        isCarrierEvent: false,
        sourceType: 'system',
        status: 'processed',
      },
      row({ eventTimestamp: at(2), originalCarrierStatus: 'shipped', normalizedStatus: 'in_transit', eventDescription: 'shipped' }),
      row({ eventTimestamp: at(9), originalCarrierStatus: 'cancelled', normalizedStatus: 'cancelled', eventDescription: 'تم إلغاء الشحنة' }),
    ];
    const cancel = mergeStoredRows([], rows).find((e) => e.code === 'cancelled')!;
    expect(cancel.labelAr).toBe(STOP_AR);
    expect(cancel.notAppliedReason).toBeUndefined();
  });

  it('a cancel applied as a return (normalized return_created, carrier code cancelled) reads as a stopped return', () => {
    expect(movementLabel(SILA_SY_CODE, 'cancelled', 'return_created', 'تم إلغاء الشحنة')).toEqual(CARRIER_STOPPED_RETURN_LABEL);
  });

  it('Sila: a cancel before the parcel left us stays "تم إلغاء الشحنة"', () => {
    const rows: MovementRow[] = [
      row({ eventTimestamp: at(2), originalCarrierStatus: 'processing', normalizedStatus: 'in_transit', eventDescription: 'processing', eventType: 'cargo.created' }),
      row({ eventTimestamp: at(3), originalCarrierStatus: 'cancelled', normalizedStatus: 'cancelled', eventDescription: 'تم إلغاء الشحنة' }),
    ];
    // "processing" is a not-yet-moving code: it is hidden and does not count as having left.
    const cancel = mergeStoredRows([], rows).find((e) => e.code === 'cancelled')!;
    expect(cancel.labelAr).toBe('تم إلغاء الشحنة');
  });

  it('our own manual shipment cancellation (not a carrier event) is never relabelled', () => {
    const rows: MovementRow[] = [
      row({ eventTimestamp: at(2), originalCarrierStatus: 'shipped', normalizedStatus: 'in_transit', eventDescription: 'shipped' }),
      {
        createdAt: at(4),
        eventTimestamp: at(4),
        eventType: 'shipment.cancelled',
        normalizedStatus: 'cancelled',
        isCarrierEvent: false,
        sourceType: 'manual',
        status: 'processed',
      },
    ];
    const ours = mergeStoredRows([], rows).find((e) => e.source === 'emdad')!;
    expect(ours.labelAr).toBe('تم إلغاء الشحنة');
  });
});

describe('P-010 order effect: a carrier cancel after the parcel left us starts a return', () => {
  const sila = (over: Partial<Parameters<typeof classifyCarrierEvent>[0]>) =>
    classifyCarrierEvent({ providerCode: SILA_SY_CODE, rawStatus: 'cancelled', normalizedStatus: 'cancelled', dispatched: true, ...over });

  it('out with the carrier (out for delivery / shipped / failed delivery): a return, not a decision for staff', () => {
    for (const orderStatus of ['out_for_delivery', 'shipped', 'failed_delivery']) {
      expect(sila({ orderStatus })).toEqual({ classification: 'post_handover', reason: 'cancel_after_handover_return' });
    }
  });

  it('a return already open or done: recorded with it, no new decision (132 Sila cancels came on returned orders)', () => {
    expect(sila({ orderStatus: 'return_pending_receipt' })).toEqual({ classification: 'post_handover', reason: 'cancel_after_return_started' });
    expect(sila({ orderStatus: 'returned' })).toEqual({ classification: 'post_handover', reason: 'cancel_after_return_started' });
  });

  it('a delivered order is never turned into a return by a late cancel: staff decide', () => {
    expect(sila({ orderStatus: 'delivered' })).toEqual({ classification: 'ambiguous', reason: 'cancel_after_handover' });
  });

  it('before the parcel left us a cancel stays a cancel (unchanged)', () => {
    expect(sila({ dispatched: false, orderStatus: 'ready_to_ship' }).classification).toBe('pre_handover');
  });

  it('Joud (no documented cancel timing, polled only) stays a decision for staff', () => {
    expect(
      classifyCarrierEvent({ providerCode: DELIVERY_JOUD_CODE, rawStatus: 'تم الغاء الشحنة', normalizedStatus: 'cancelled', dispatched: true, orderStatus: 'out_for_delivery' }),
    ).toEqual({ classification: 'ambiguous', reason: 'cancel_timing_not_documented' });
  });
});

describe('P-010 the client Orders table shows the EMDAD label, never the carrier wording', () => {
  const cancelEvent = { description: 'تم إلغاء الشحنة', normalizedStatus: 'cancelled', labelKey: 'generic_cancelled', labelAr: 'تم إلغاء الشحنة', at: null };

  it('a carrier cancel on an order that left us reads as a stopped return', () => {
    expect(clientLatestMovement({ status: 'out_for_delivery', lastCarrierEvent: cancelEvent })).toMatchObject({ text: STOP_AR });
    expect(clientLatestMovement({ status: 'returned', lastCarrierEvent: cancelEvent })).toMatchObject({ text: STOP_AR });
  });

  it('before the parcel left us it stays "تم إلغاء الشحنة"', () => {
    expect(clientLatestMovement({ status: 'processing', lastCarrierEvent: cancelEvent })).toMatchObject({ text: 'تم إلغاء الشحنة' });
  });

  it('Babel "delivered to the sender" reads "return received at the warehouse"', () => {
    const label = movementLabel(BABEL_EXPRESS_CODE, 'ReturnedToSender', 'returned_to_sender', 'تمت الاعادة الى المرسل');
    expect(
      clientLatestMovement({
        status: 'return_pending_receipt',
        lastCarrierEvent: { description: 'تمت الاعادة الى المرسل', normalizedStatus: 'returned_to_sender', labelKey: label.key, at: null },
      }),
    ).toMatchObject({ text: RETURNED_AR });
  });
});

describe('P-010 review round (Neon): journey edge cases', () => {
  const carrier = (key: string) => ({ key, carrier: true });

  it('a Sila "returned" does not close the journey: a later delivery still shows', () => {
    expect(journeyAcceptance([carrier('generic_returned_to_sender'), carrier('generic_delivered')])).toEqual([true, true]);
  });

  it('the delivery point never appears after the journey is closed', () => {
    expect(checkStaffMovementEntry(['babel_delivered'], BABEL_ARRIVED_DELIVERY_POINT_LABEL.key).ok).toBe(false);
    expect(checkStaffMovementEntry([CARRIER_STOPPED_RETURN_LABEL.key], BABEL_ARRIVED_DELIVERY_POINT_LABEL.key).ok).toBe(true);
  });

  it('a courier note never turns a contact or a failed delivery into a return step', () => {
    expect(babel('DeliveryContact', 'فشل الاتصال بالمستلم لتحديد التسليم - تم ايقاف الشحنة بطلب الزبون').key).not.toBe(CARRIER_STOPPED_RETURN_LABEL.key);
    expect(babel('DeliveryFailed', 'فشل تسليم الشحنة - تكوين شحنة الاعادة لاحقا').key).toBe('generic_delivery_failed');
    // Only the carrier's own status text counts: a note after " - " is ignored.
    expect(babel('ArrivedToHub', 'وصلت الشحنة الى نقطة التحويل - تم ايقاف الشحنة سابقا').key).toBe('babel_arrived_departure_centre');
  });
});

describe('P-010 review round 2 (Neon)', () => {
  const event = (
    key: string,
    ar: string,
    opts: { recordedOnly?: boolean; source?: 'carrier' | 'emdad'; text?: string; at: string },
  ): UnifiedShipmentMovementEvent => ({
    timestamp: new Date(opts.at).toISOString(),
    title: opts.text ?? ar,
    location: null,
    color: 'default',
    source: opts.source ?? 'carrier',
    originalDescription: opts.text ?? ar,
    labelKey: key,
    labelAr: ar,
    labelEn: key,
    recordedOnly: opts.recordedOnly ?? false,
  });

  it('B1: the client list shows our step name, never the carrier text (D-154)', () => {
    const arrival = { description: 'وصلت الشحنة الى نقطة التحويل', normalizedStatus: 'in_transit', labelKey: 'babel_arrived_delivery_city', labelAr: 'وصلت إلى مدينة التسليم', at: null };
    expect(clientLatestMovement({ status: 'out_for_delivery', lastCarrierEvent: arrival })).toMatchObject({ text: 'وصلت إلى مدينة التسليم' });
  });

  it('B2: an event staff must review is never shown to the client; a cancel after delivery is not a stopped return', () => {
    const cancel = { description: 'تم إلغاء الشحنة', normalizedStatus: 'cancelled', labelKey: 'generic_cancelled', labelAr: 'تم إلغاء الشحنة', at: null };
    expect(clientLatestMovement({ status: 'delivered', statusChangedAt: null, lastCarrierEvent: { ...cancel, needsReview: true } })).toEqual({
      source: 'status',
      status: 'delivered',
      at: null,
    });
    expect(clientLatestMovement({ status: 'delivered', lastCarrierEvent: cancel })).not.toMatchObject({ text: STOP_AR });
  });

  it('B3: "waiting to go back to the sender" is on its way back; "back to the sender" is returned', () => {
    expect(inferNormalizedStatus(null, 'بانتظار الاعادة الى المرسل')).toBe('returning_to_sender');
    expect(inferNormalizedStatus(null, 'تم تسليم الشحنة الى المرسل')).toBe('returned_to_sender');
  });

  it('B4: an event shown to staff only is still named from the whole history', () => {
    const named = withArrivalStages([
      event('generic_cancelled', 'تم إلغاء الشحنة', { recordedOnly: true, at: '2026-12-02T10:00:00Z' }),
      event('generic_out_for_delivery', 'خرجت للتسليم', { at: '2026-12-01T10:00:00Z' }),
    ]);
    expect(named[0]).toMatchObject({ labelKey: CARRIER_STOPPED_RETURN_LABEL.key, recordedOnly: true });
    expect(named[1]).toMatchObject({ labelKey: 'generic_out_for_delivery', recordedOnly: false });
  });

  it('B4: a cancel that reports the parcel lost keeps its cancel label (staff decide)', () => {
    const named = withArrivalStages([
      event('generic_cancelled', 'تم إلغاء الشحنة', { text: 'تم إلغاء الشحنة - الشحنة مفقودة', at: '2026-12-02T10:00:00Z' }),
      event('generic_out_for_delivery', 'خرجت للتسليم', { at: '2026-12-01T10:00:00Z' }),
    ]);
    expect(named[0].labelKey).toBe('generic_cancelled');
  });

  it('B6: an Arabic cancel code that starts a return reads as a stopped return', () => {
    expect(movementLabel(SILA_SY_CODE, 'تم الغاء الشحنة', 'return_created').key).toBe(CARRIER_STOPPED_RETURN_LABEL.key);
  });
});

describe('P-010 review round 3 (Neon)', () => {
  const row = (normalizedStatus: string, at: string, extra: Partial<MovementRow> = {}): MovementRow => ({
    createdAt: new Date(at),
    eventTimestamp: new Date(at),
    eventType: normalizedStatus,
    providerCode: SILA_SY_CODE,
    normalizedStatus,
    originalCarrierStatus: normalizedStatus,
    isCarrierEvent: true,
    status: 'processed',
    ...extra,
  });
  const timeline = (rows: MovementRow[]) => withArrivalStages(rows.map((r) => storedRowToEvent(r)).reverse());

  it('our own Sila cancel its courier has not confirmed stays "cancelled" on the timeline, never a stopped return', () => {
    const events = timeline([
      row('out_for_delivery', '2026-12-01T10:00:00Z'),
      row('cancelled', '2026-12-02T10:00:00Z', { classificationReason: 'cancel_pending_courier_confirmation' }),
    ]);
    expect(events[0].labelKey).toBe('generic_cancelled');
    // The naming hint is internal: the client event never carries it.
    expect(toClient(events[0])).not.toHaveProperty('cancelKeepsLabel');
  });

  it('a stored lost-parcel cancel stays "cancelled"; a plain one after out for delivery is a stopped return', () => {
    const lost = timeline([row('out_for_delivery', '2026-12-01T10:00:00Z'), row('cancelled', '2026-12-02T10:00:00Z', { notes: 'الشحنة مفقودة' })]);
    expect(lost[0].labelKey).toBe('generic_cancelled');
    const plain = timeline([row('out_for_delivery', '2026-12-01T10:00:00Z'), row('cancelled', '2026-12-02T10:00:00Z')]);
    expect(plain[0].labelKey).toBe(CARRIER_STOPPED_RETURN_LABEL.key);
  });

  it('the client Orders table colours a stopped return as a return, never as cancelled', () => {
    const cancel = { description: 'تم إلغاء الشحنة', normalizedStatus: 'cancelled', labelKey: 'generic_cancelled', labelAr: 'تم إلغاء الشحنة', at: null };
    expect(clientLatestMovement({ status: 'return_pending_receipt', lastCarrierEvent: cancel })).toMatchObject({ text: STOP_AR, code: 'return_created' });
    const handedBack = { description: 'تم تسليم الشحنة الى المرسل', normalizedStatus: 'delivered', labelKey: BABEL_RETURNED_TO_WAREHOUSE_LABEL.key, labelAr: RETURNED_AR, at: null };
    expect(clientLatestMovement({ status: 'returned', lastCarrierEvent: handedBack })).toMatchObject({ text: RETURNED_AR, code: 'returned_to_sender' });
  });
});

describe('P-010 review round 4 (Neon)', () => {
  it('a live Sila cancel matched by a stored unconfirmed cancel stays "cancelled"', () => {
    const history = [
      live('out_for_delivery', 'خرجت للتسليم', '2026-12-01T10:00:00Z'),
      live('cancelled', 'تم إلغاء الشحنة', '2026-12-02T10:00:00Z'),
    ].reverse();
    const stored: MovementRow[] = [
      {
        id: 'row-pending',
        createdAt: new Date('2026-12-02T10:00:05Z'),
        eventTimestamp: new Date('2026-12-02T10:00:00Z'),
        eventType: 'cargo.cancelled',
        providerCode: SILA_SY_CODE,
        normalizedStatus: 'cancelled',
        originalCarrierStatus: 'cancelled',
        eventDescription: 'تم إلغاء الشحنة',
        isCarrierEvent: true,
        status: 'processed',
        classificationReason: 'cancel_pending_courier_confirmation',
      },
    ];
    const timeline = mergeStoredRows(labelLiveEvents(SILA_SY_CODE, history), stored);
    const cancel = timeline.find((e) => e.code === 'cancelled')!;
    expect(cancel.labelKey).toBe('generic_cancelled');
    expect(timeline.map((e) => e.labelAr)).not.toContain(STOP_AR);
  });

  describe('the client Orders table and events staff must review', () => {
    const cancel = { description: 'تم إلغاء الشحنة', normalizedStatus: 'cancelled', labelKey: 'generic_cancelled', labelAr: 'تم إلغاء الشحنة', at: null };

    it('a cancel stored for review before this change (384 in production) shows as a stopped return', () => {
      expect(clientLatestMovement({ status: 'out_for_delivery', lastCarrierEvent: { ...cancel, needsReview: true } })).toMatchObject({
        text: STOP_AR,
        code: 'return_created',
      });
    });

    it('a flagged transit event is shown as before', () => {
      const transit = { description: 'الشحنة في الطريق', normalizedStatus: 'in_transit', labelKey: 'generic_in_transit', labelAr: 'في الطريق', at: null, needsReview: true };
      expect(clientLatestMovement({ status: 'shipped', lastCarrierEvent: transit })).toMatchObject({ source: 'carrier', text: 'في الطريق' });
    });

    it('an unconfirmed or lost cancel under review shows the order status, never "stopped" or "cancelled"', () => {
      const out = clientLatestMovement({
        status: 'out_for_delivery',
        statusChangedAt: null,
        lastCarrierEvent: { ...cancel, needsReview: true, cancelKeepsLabel: true },
      });
      expect(out).toEqual({ source: 'status', status: 'out_for_delivery', at: null });
    });
  });
});
