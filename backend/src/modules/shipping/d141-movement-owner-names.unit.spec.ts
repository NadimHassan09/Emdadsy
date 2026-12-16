import {
  BABEL_ARRIVED_DELIVERY_CITY_LABEL,
  BABEL_ARRIVED_DEPARTURE_LABEL,
  STAFF_MOVEMENT_LABELS,
  movementLabel,
  resolveArrivalLabels,
} from './movement-labels';
import { withArrivalStages } from './movement-events';
import { BABEL_EXPRESS_CODE } from './shipping.constants';

const babel = (code: string, text = '') => movementLabel(BABEL_EXPRESS_CODE, code, undefined, text);

describe('D-141 shipment movement uses the owner names (2026-12-16)', () => {
  it('maps every row of the owner Babel table to the EMDAD name', () => {
    expect(babel('ArrivedToHub', 'وصلت الشحنة الى نقطة التحويل').ar).toBe('وصلت إلى مركز الانطلاق');
    expect(babel('EnRoute', 'الشحنة ضمن النقل').ar).toBe('الشحنة في طريقها إلى مدينة التسليم');
    expect(babel('OutForDelivery', 'خرجت الشحنة للتسليم').ar).toBe('خرجت للتسليم مع المندوب');
    expect(babel('DeliveryContact', 'تم الاتصال بالمستلم والاتفاق على تفاصيل التسليم').ar).toBe(
      'تم التواصل مع العميل والاتفاق على موعد التسليم',
    );
    expect(babel('Delivered', 'تم تسليم الشحنة').ar).toBe('تم التسليم بنجاح');
  });

  it('an arrival after "on its way" is the delivery city; before it, the departure centre', () => {
    const seq = ['Created', 'ArrivedToHub', 'ArrivedToHub', 'EnRoute', 'ArrivedToHub', 'OutForDelivery'].map((c) => babel(c));
    expect(resolveArrivalLabels(seq).map((l) => l.ar)).toEqual([
      'تحديث على الشحنة',
      'وصلت إلى مركز الانطلاق',
      'وصلت إلى مركز الانطلاق',
      'الشحنة في طريقها إلى مدينة التسليم',
      'وصلت إلى مدينة التسليم',
      'خرجت للتسليم مع المندوب',
    ]);
  });

  it('a staff "on its way" or "arrived at the delivery city" step also moves the stage', () => {
    const staff = (key: string) => {
      const l = STAFF_MOVEMENT_LABELS.find((x) => x.key === key)!;
      return { key: l.key, ar: l.ar, en: l.en, generic: false };
    };
    expect(resolveArrivalLabels([staff('in_transit_between_governorates'), BABEL_ARRIVED_DEPARTURE_LABEL])[1]).toEqual(
      BABEL_ARRIVED_DELIVERY_CITY_LABEL,
    );
    expect(resolveArrivalLabels([staff('arrived_delivery_city'), BABEL_ARRIVED_DEPARTURE_LABEL])[1]).toEqual(
      BABEL_ARRIVED_DELIVERY_CITY_LABEL,
    );
  });

  it('the timeline (newest first) renames the later arrival and leaves recorded-only events out of the stage', () => {
    const ev = (key: string, ar: string, t: number, recordedOnly = false) => ({
      timestamp: new Date(2026, 11, 12, t).toISOString(),
      title: 'carrier text',
      labelKey: key,
      labelAr: ar,
      labelEn: ar,
      labelGeneric: false,
      recordedOnly,
      source: 'carrier' as const,
    });
    const events = [
      ev('babel_arrived_departure_centre', 'وصلت إلى مركز الانطلاق', 9),
      ev('babel_en_route', 'الشحنة في طريقها إلى مدينة التسليم', 8),
      ev('babel_arrived_departure_centre', 'وصلت إلى مركز الانطلاق', 7),
    ];
    const out = withArrivalStages(events as never);
    expect(out[0].labelKey).toBe('babel_arrived_delivery_city');
    expect(out[0].labelAr).toBe('وصلت إلى مدينة التسليم');
    expect(out[0].title).toBe('carrier text');
    expect(out[2].labelKey).toBe('babel_arrived_departure_centre');

    const notApplied = withArrivalStages([events[0], { ...events[1], recordedOnly: true }, events[2]] as never);
    expect(notApplied[0].labelKey).toBe('babel_arrived_departure_centre');
  });

  it('other carriers: "not moving yet" codes are a shipment update, "postponed" is the owner postponed name', () => {
    for (const [carrier, code] of [
      ['SILA_SY', 'pending'],
      ['SILA_SY', 'new'],
      ['SILA_SY', 'processing'],
      ['FATIH_CARGO', 'pending'],
    ]) {
      expect(movementLabel(carrier, code, 'in_transit').ar).toBe('تحديث على الشحنة');
    }
    expect(movementLabel('SILA_SY', 'postponed', 'unknown').ar).toBe('تم الاتفاق مع العميل على تأجيل التسليم');
    expect(movementLabel('SILA_SY', 'shipped', 'in_transit').ar).toBe('الشحنة في طريقها إلى مدينة التسليم');
    expect(movementLabel('FATIH_CARGO', 'in_transit', 'in_transit').ar).toBe('الشحنة في طريقها إلى مدينة التسليم');
    expect(movementLabel('SILA_SY', 'out_for_delivery', 'out_for_delivery').ar).toBe('خرجت للتسليم مع المندوب');
    expect(movementLabel('SILA_SY', 'delivered', 'delivered').ar).toBe('تم التسليم بنجاح');
  });

  it('the extra manual statuses use the owner wording', () => {
    const ar = STAFF_MOVEMENT_LABELS.map((l) => l.ar);
    for (const name of [
      'خرجت من المستودع الرئيسي إلى مركز الانطلاق',
      'وصلت إلى مدينة التسليم',
      'تم التواصل مع العميل ولم يتم الرد',
      'هاتف العميل مغلق - تم إرسال رسالة للمتابعة',
      'تم الاتفاق مع العميل على تأجيل التسليم',
      'تعذر التسليم - العميل أغلق هاتفه بعد التواصل',
      'مرتجعة - العميل رفض الاستلام',
    ]) {
      expect(ar).toContain(name);
    }
    expect(ar).not.toContain('جاري النقل بين المحافظات');
  });
});

import { journeyAcceptance, checkStaffMovementEntry } from './movement-sequence';
import { mergeStoredRows, toClientMovementEvent } from './movement-events';

describe('D-141 carrier movements follow the journey order (owner 2026-12-16)', () => {
  const c = (key: string) => ({ key, carrier: true });
  const s = (key: string) => ({ key, carrier: false });

  it('a carrier step after a later step, a repeated step, or anything ordered after closing is not applied', () => {
    expect(
      journeyAcceptance([
        s('arrived_delivery_city'),
        c('babel_arrived_departure_centre'), // back to the departure centre: out of order
        c('babel_out_for_delivery'),
        c('babel_out_for_delivery'), // the same step twice
        s('delivered_successfully'),
        c('babel_delivered'), // after the shipment was closed
      ]),
    ).toEqual([true, false, true, false, true, false]);
  });

  it('contact attempts and postponements repeat freely until closed; free events never block', () => {
    expect(
      journeyAcceptance([
        c('babel_out_for_delivery'),
        c('delivery_postponed'),
        s('contacted_no_answer'),
        c('delivery_postponed'),
        c('generic_delivery_failed'),
        c('shipment_update'),
        c('babel_delivered'),
        c('delivery_postponed'),
        c('shipment_update'),
      ]),
    ).toEqual([true, true, true, true, true, true, true, false, true]);
  });

  it('a Babel postponed contact is the postponed step', () => {
    expect(babel('DeliveryContact', 'تم الاتصال بالمستلم وتم تاجيل التسليم').key).toBe('delivery_postponed');
  });

  it('"Delivered successfully" closes the journey: nothing ordered may follow it', () => {
    expect(checkStaffMovementEntry(['delivered_successfully'], 'arrived_delivery_city')).toMatchObject({ ok: false, reason: 'closed' });
    expect(checkStaffMovementEntry(['babel_delivered'], 'delivered_successfully').ok).toBe(false);
    expect(checkStaffMovementEntry(['babel_out_for_delivery'], 'delivered_successfully').ok).toBe(true);
  });

  it('the timeline marks an out-of-order carrier event "not applied" and clients never get it', () => {
    const row = (id: string, over: Record<string, unknown>) => ({
      id,
      providerCode: 'BABEL_EXPRESS',
      eventType: 'webhook',
      isCarrierEvent: true,
      status: 'processed',
      createdAt: new Date('2026-12-12T10:00:00Z'),
      ...over,
    });
    const events = mergeStoredRows(
      [],
      [
        row('a', { originalCarrierStatus: 'OutForDelivery', eventTimestamp: new Date('2026-12-12T09:00:00Z') }),
        row('b', { originalCarrierStatus: 'EnRoute', normalizedStatus: 'in_transit', eventTimestamp: new Date('2026-12-12T10:00:00Z') }),
      ] as never,
    );
    const late = events.find((e) => e.labelKey === 'babel_en_route')!;
    expect(late.recordedOnly).toBe(true);
    expect(late.notAppliedReason).toBe('out_of_order');
    expect(events.find((e) => e.labelKey === 'babel_out_for_delivery')!.recordedOnly).toBeFalsy();
  });
});

describe('D-141 the admin sees who added a staff movement; clients never do', () => {
  const staffRow = (sourceType: string) =>
    ({
      id: 'r1',
      providerCode: 'MANUAL',
      eventType: 'staff_entry',
      isCarrierEvent: false,
      sourceType,
      normalizedStatus: 'contacted_no_answer',
      status: 'processed',
      eventTimestamp: new Date('2026-12-12T10:00:00Z'),
      createdAt: new Date('2026-12-12T10:00:00Z'),
      actorName: 'Nadim Hassan',
    }) as never;

  it('a staff entry carries the account name; a system entry and the client copy do not', () => {
    const [staff] = mergeStoredRows([], [staffRow('staff')], { staff: true } as never);
    expect(staff.actorName).toBe('Nadim Hassan');
    const [auto] = mergeStoredRows([], [staffRow('system')], { staff: true } as never);
    expect(auto.actorName).toBeNull();
    const client = toClientMovementEvent(staff) as unknown as Record<string, unknown>;
    expect(client.actorName).toBeUndefined();
    expect(client.sourceKind).toBeUndefined();
    // No carrier name anywhere in the client copy of a carrier event (the internal key is not sent).
    const [carrier] = mergeStoredRows(
      [],
      [{ id: 'c1', providerCode: 'BABEL_EXPRESS', eventType: 'webhook', isCarrierEvent: true, status: 'processed',
         originalCarrierStatus: 'EnRoute', normalizedStatus: 'in_transit', locationText: 'Babel hub',
         eventTimestamp: new Date('2026-12-12T10:00:00Z'), createdAt: new Date('2026-12-12T10:00:00Z') }] as never,
    );
    expect(carrier.labelKey).toBe('babel_en_route');
    expect(JSON.stringify(toClientMovementEvent(carrier))).not.toMatch(/babel/i);
  });
});

describe('Owner 2026-12-16: no "Shipment update" in the movement log', () => {
  const row = (id: string, code: string, status: string | null, hour: number) => ({
    id,
    providerCode: 'SILA_SY',
    eventType: 'webhook',
    isCarrierEvent: true,
    status: 'processed',
    originalCarrierStatus: code,
    normalizedStatus: status,
    eventTimestamp: new Date(Date.UTC(2026, 11, 12, hour)),
    createdAt: new Date(Date.UTC(2026, 11, 12, hour)),
  });

  it('a carrier event without an EMDAD meaning is left out; the real steps stay', () => {
    const events = mergeStoredRows(
      [],
      [row('a', 'processing', 'in_transit', 8), row('b', 'shipped', 'in_transit', 9), row('c', 'something_odd', 'unknown', 10)] as never,
    );
    expect(events.map((e) => e.labelKey)).toEqual(['generic_in_transit']);
  });

  it('a failed Babel contact is a named step, not a "Shipment update"', () => {
    expect(babel('DeliveryContact', 'تم الاتصال بالمستلم - لم يتم الرد').key).toBe('contacted_no_answer');
    expect(babel('DeliveryContact', 'تم الاتصال بالمستلم - هاتف مغلق').key).toBe('contacted_no_answer');
    expect(babel('DeliveryContact', 'تم الاتصال بالمستلم - فشل التسليم').key).toBe('generic_delivery_failed');
  });
});

describe('Owner 2026-12-16: the client gets a step key without the carrier name (for its icons)', () => {
  it('strips the carrier prefix and never sends a carrier name', () => {
    const { clientStyleKey } = jest.requireActual('./movement-events');
    expect(clientStyleKey('babel_en_route')).toBe('en_route');
    expect(clientStyleKey('generic_in_transit')).toBe('in_transit');
    expect(clientStyleKey('contacted_no_answer')).toBe('contacted_no_answer');
    expect(clientStyleKey(undefined)).toBeNull();
  });
});
