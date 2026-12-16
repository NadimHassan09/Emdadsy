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
