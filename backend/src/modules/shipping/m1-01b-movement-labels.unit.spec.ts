/** M1-01b (D-127): the one label mapping layer (U1, U2, U3) and how its labels reach the two portals. */
import { BabelExpressAdapter, BABEL_EVENT_DESCRIPTIONS } from './providers/babel-express/babel-express.adapter';
import { BabelExpressHttpClient } from './providers/babel-express/babel-express.http-client';
import {
  BABEL_CODE_LABELS,
  STAFF_MOVEMENT_LABELS,
  STAFF_MOVEMENT_LABEL_KEYS,
  UNKNOWN_MOVEMENT_LABEL,
  labelForStoredRow,
  movementLabel,
  staffMovementLabel,
} from './movement-labels';
import { labelLiveEvents, mergeStoredRows, toClientMovementEvent } from './movement-events';
import {
  BABEL_EXPRESS_CODE,
  DELIVERY_JOUD_CODE,
  FATIH_CARGO_CODE,
  MOCK_CARRIER_CODE,
  SENA_EXPRESS_CODE,
  SILA_SY_CODE,
} from './shipping.constants';

const ARABIC = /[؀-ۿ]/;
const adapter = new BabelExpressAdapter({ post: jest.fn() } as unknown as BabelExpressHttpClient);

/** The approved table of the M1-01 issue file: Babel text -> approved EMDAD label. */
const APPROVED = [
  { code: 'EnRoute', text: 'الشحنة ضمن النقل', ar: 'الشحنة في طريقها إلى مدينة التسليم' },
  { code: 'OutForDelivery', text: 'خرجت الشحنة للتسليم', ar: 'خرجت للتسليم مع المندوب' },
  {
    code: 'DeliveryContact',
    text: 'تم الاتصال بالمستلم والاتفاق على تفاصيل التسليم',
    ar: 'تم التواصل مع العميل والاتفاق على موعد التسليم',
  },
  { code: 'Delivered', text: 'تم تسليم الشحنة', ar: 'تم التسليم بنجاح' },
] as const;

function webhookLabel(type: string, extra: Record<string, unknown> = {}) {
  const event = adapter.normalizeWebhook({}, { awb: 'AWB-1', type, time: 1790000000, ...extra })!;
  return movementLabel(
    event.providerCode,
    event.originalCarrierStatus,
    event.normalizedStatus,
    event.eventDescription,
  );
}

describe('M1-01b U1 Babel table maps to the approved Arabic labels', () => {
  it.each(APPROVED)('M1-01b U1 $code: by code (a real webhook) -> approved label + English', ({ code, ar }) => {
    const label = webhookLabel(code);
    expect(label.ar).toBe(ar);
    expect(label.en).toBeTruthy();
    expect(label.en).not.toMatch(ARABIC);
    expect(label.generic).toBe(false);
  });

  it.each(APPROVED)('M1-01b U1 $code: by the table text alone (free text) -> approved label', ({ text, ar }) => {
    const label = movementLabel(BABEL_EXPRESS_CODE, text, undefined, text);
    expect(label.ar).toBe(ar);
    expect(label.generic).toBe(false);
  });

  it.each(APPROVED)('M1-01b U1 $code: by the adapter\'s own description text -> approved label', ({ code, ar }) => {
    const description = BABEL_EVENT_DESCRIPTIONS[code];
    expect(movementLabel(BABEL_EXPRESS_CODE, undefined, undefined, description).ar).toBe(ar);
  });

  it('M1-01b U1 the poll path text variants (alef, ya and spacing) map the same way', () => {
    expect(movementLabel(BABEL_EXPRESS_CODE, 'x', 'out_for_delivery', ' خرجت  الشحنة للتسليم ').ar).toBe(
      'خرجت للتسليم مع المندوب',
    );
    expect(movementLabel(BABEL_EXPRESS_CODE, 'x', 'delivered', 'تم تسليم الشحنة').ar).toBe('تم التسليم بنجاح');
  });

  it('D-141 ArrivedToHub alone is the departure centre (owner name, not a generic label)', () => {
    for (const label of [
      webhookLabel('ArrivedToHub'),
      movementLabel(BABEL_EXPRESS_CODE, undefined, undefined, 'وصلت الشحنة الى نقطة التحويل'),
      movementLabel(BABEL_EXPRESS_CODE, 'ArrivedToHub', 'in_transit', 'وصلت الشحنة إلى نقطة التحويل'),
    ]) {
      expect(label.ar).toBe('وصلت إلى مركز الانطلاق');
      expect(label.en).toBe('Arrived at the departure centre');
      expect(label.generic).toBe(false);
    }
  });

  it('M1-01b U1 every code of the adapter\'s table is covered by BABEL_CODE_LABELS', () => {
    expect(Object.keys(BABEL_CODE_LABELS).sort()).toEqual(
      ['ArrivedToHub', 'DeliveryContact', 'Delivered', 'EnRoute', 'OutForDelivery'].sort(),
    );
    for (const label of Object.values(BABEL_CODE_LABELS)) {
      expect(label.ar).toMatch(ARABIC);
      expect(label.en).not.toMatch(ARABIC);
    }
  });

  it('M1-01b U1 a contact that failed or was postponed is not the approved "agreed on a time" label', () => {
    const label = movementLabel(BABEL_EXPRESS_CODE, 'DeliveryContact', 'unknown', 'الاتصال بالمستلم - لم يتم الرد');
    expect(label.ar).not.toBe('تم التواصل مع العميل والاتفاق على موعد التسليم');
    // Owner 2026-12-16: no "Shipment update" any more; a contact with no answer is the matching EMDAD step.
    expect(label.key).toBe('contacted_no_answer');
  });

  it('M1-01b U1 a Babel code that is not in the approved table uses the generic label of its status', () => {
    expect(webhookLabel('DeliveryFailed').ar).toBe('محاولة تسليم غير ناجحة');
    // P-010 (client 2026-12-20): Babel's hand-back has its own label, never "delivered".
    expect(webhookLabel('ReturnedToSender').ar).toBe('تم استلام المرتجع في المستودع');
    expect(webhookLabel('ShipmentLost')).toEqual(UNKNOWN_MOVEMENT_LABEL);
  });
});

describe('M1-01b U2 other carriers: one generic label per normalized status', () => {
  const carriers = [SILA_SY_CODE, FATIH_CARGO_CODE, SENA_EXPRESS_CODE, DELIVERY_JOUD_CODE, MOCK_CARRIER_CODE];
  const statuses = [
    ['in_transit', 'الشحنة في طريقها إلى مدينة التسليم'],
    ['out_for_delivery', 'خرجت للتسليم مع المندوب'],
    ['delivered', 'تم التسليم بنجاح'],
    ['delivery_failed', 'محاولة تسليم غير ناجحة'],
    ['return_created', 'تم إنشاء طلب إرجاع'],
    ['returning_to_sender', 'الشحنة في طريق العودة'],
    ['returned_to_sender', 'عادت الشحنة إلى المرسل'],
    ['returned', 'عادت الشحنة إلى المرسل'],
    ['cancelled', 'تم إلغاء الشحنة'],
  ] as const;

  it.each(carriers.flatMap((c) => statuses.map(([s, ar]) => [c, s, ar] as const)))(
    'M1-01b U2 %s %s -> generic label',
    (carrier, status, ar) => {
      const label = movementLabel(carrier, 'whatever the carrier wrote', status, 'raw carrier text');
      expect(label.ar).toBe(ar);
      expect(label.en).toBeTruthy();
      expect(label.en).not.toMatch(ARABIC);
      expect(label.generic).toBe(true);
    },
  );

  it.each(carriers)('M1-01b U2 %s: an unknown status -> "Shipment update" / "تحديث على الشحنة"', (carrier) => {
    const label = movementLabel(carrier, 'some_new_status', 'unknown', 'raw text');
    expect(label.en).toBe('Shipment update');
    expect(label.ar).toBe('تحديث على الشحنة');
    expect(label.generic).toBe(true);
  });

  it('M1-01b U2 the raw carrier text never appears in a label, and the client event carries the label only', () => {
    const raw = 'تم التسليم لدى فرع ترابط - ملاحظة المندوب: لا تتصل';
    const label = movementLabel(SILA_SY_CODE, 'weird_code', 'delivered', raw);
    expect(JSON.stringify(label)).not.toContain('ترابط');
    expect(JSON.stringify(label)).not.toContain('ملاحظة');

    const [event] = labelLiveEvents(SILA_SY_CODE, [
      {
        timestamp: '2026-12-01T10:00:00.000Z',
        title: raw,
        originalDescription: raw,
        notes: 'staff or carrier note',
        location: 'فرع حمص',
        code: 'weird_code',
        source: 'carrier',
      },
    ]);
    const client = toClientMovementEvent(event);
    const text = JSON.stringify(client);
    expect(client.title).toBe(label.ar);
    expect(client.labelEn).toBe(label.en);
    for (const leaked of ['ترابط', 'ملاحظة', 'staff or carrier note', 'حمص', 'weird_code']) {
      expect(text).not.toContain(leaked);
    }
    expect(client.notes).toBeNull();
    expect(client.originalDescription).toBeNull();
    expect(client.location).toBeNull();
    expect(client.code).toBeNull();
  });
});

describe('M1-01b U3 staff built-in labels', () => {
  it('M1-01b U3 the keys are stable and every key has Arabic and English', () => {
    expect([...STAFF_MOVEMENT_LABEL_KEYS]).toEqual([
      'left_main_warehouse',
      'arrived_departure_centre',
      'in_transit_between_governorates',
      'arrived_delivery_city',
      'contacted_delivery_agreed',
      'contacted_no_answer',
      'phone_off_message_sent',
      'delivery_postponed',
      'undeliverable_phone_closed',
      // D-141 (owner 2026-12-16): closes the journey; added automatically when the order is delivered.
      'delivered_successfully',
      'returned_customer_refused',
      'failed_attempt',
    ]);
    for (const l of STAFF_MOVEMENT_LABELS) {
      expect(l.ar).toMatch(ARABIC);
      expect(l.en).toBeTruthy();
      expect(l.en).not.toMatch(ARABIC);
    }
    expect(new Set(STAFF_MOVEMENT_LABEL_KEYS).size).toBe(STAFF_MOVEMENT_LABEL_KEYS.length);
  });

  it('M1-01b U3 includes failed_attempt and the 7 extra manual statuses of the M1-01 issue file, verbatim', () => {
    expect(STAFF_MOVEMENT_LABEL_KEYS).toContain('failed_attempt');
    expect(STAFF_MOVEMENT_LABELS.filter((l) => l.key !== 'failed_attempt').map((l) => l.ar)).toEqual([
      'خرجت من المستودع الرئيسي إلى مركز الانطلاق',
      // Owner 2026-12-12: three more built-in steps.
      'وصلت إلى مركز الانطلاق',
      'الشحنة في طريقها إلى مدينة التسليم',
      'وصلت إلى مدينة التسليم',
      'تم التواصل مع العميل والاتفاق على موعد التسليم',
      'تم التواصل مع العميل ولم يتم الرد',
      'هاتف العميل مغلق - تم إرسال رسالة للمتابعة',
      'تم الاتفاق مع العميل على تأجيل التسليم',
      'تعذر التسليم - العميل أغلق هاتفه بعد التواصل',
      'تم التسليم بنجاح',
      'مرتجعة - العميل رفض الاستلام',
    ]);
  });

  it('M1-01b U3 a stored staff row renders its chosen label; failed attempts (also migrated ones) use failed_attempt', () => {
    const base = { providerCode: 'manual', isCarrierEvent: false } as const;
    expect(labelForStoredRow({ ...base, eventType: 'staff_entry', normalizedStatus: 'delivery_postponed' })).toEqual(
      staffMovementLabel('delivery_postponed'),
    );
    expect(labelForStoredRow({ ...base, eventType: 'failed_attempt', normalizedStatus: 'delivery_failed' }).key).toBe(
      'failed_attempt',
    );
  });
});

describe('M1-01b merge: stored rows, staff comments and "Not applied"', () => {
  const at = new Date('2026-12-01T10:00:00Z');
  const row = (over: Record<string, unknown>) => ({
    id: 'r1',
    createdAt: at,
    eventTimestamp: at,
    eventType: 'Delivered',
    providerCode: BABEL_EXPRESS_CODE,
    normalizedStatus: 'delivered',
    originalCarrierStatus: 'Delivered',
    eventDescription: 'تم تسليم الشحنة',
    isCarrierEvent: true,
    sourceType: 'webhook',
    status: 'processed',
    ...over,
  });

  it('M1-01b a staff entry keeps its comment for staff, titled with its label', () => {
    const [e] = mergeStoredRows(
      [],
      [row({ id: 's1', eventType: 'staff_entry', normalizedStatus: 'contacted_no_answer', isCarrierEvent: false, sourceType: 'staff', notes: 'rang twice', originalCarrierStatus: null, eventDescription: null, providerCode: 'manual' })],
    );
    expect(e.sourceKind).toBe('staff');
    expect(e.title).toBe('تم التواصل مع العميل ولم يتم الرد');
    expect(e.notes).toBe('rang twice');
    expect(e.recordedOnly).toBe(false);
  });

  it('M1-01b a catch-up row is marked as such and "not applied"; a normal row is applied', () => {
    const [stored, applied] = mergeStoredRows(
      [],
      [
        row({ id: 'p1', sourceType: 'poll', status: 'recorded_store_only', eventTimestamp: new Date('2026-12-02T10:00:00Z') }),
        row({ id: 'w1' }),
      ],
    );
    expect([stored.sourceKind, stored.recordedOnly]).toEqual(['catchup', true]);
    expect([applied.sourceKind, applied.recordedOnly]).toEqual(['carrier', false]);
  });

  it('M1-01b a live carrier event repeated only by a not-applied row is marked not applied (hidden from the client)', () => {
    const live = labelLiveEvents(BABEL_EXPRESS_CODE, [
      { timestamp: at.toISOString(), title: 'تم تسليم الشحنة', code: 'Delivered', source: 'carrier' },
    ]);
    const merged = mergeStoredRows(live, [row({ id: 'x', status: 'ignored_carrier_disabled' })]);
    expect(merged).toHaveLength(1);
    expect(merged[0].recordedOnly).toBe(true);
    // The same event also stored as applied wins.
    const both = mergeStoredRows(live, [row({ id: 'x', status: 'ignored_carrier_disabled' }), row({ id: 'y' })]);
    expect(both[0].recordedOnly).toBeFalsy();
  });

  it('M1-01b merging twice is stable (a row already merged is not added again)', () => {
    const once = mergeStoredRows([], [row({ id: 'a' })]);
    const twice = mergeStoredRows(once, [row({ id: 'a' })]);
    expect(twice).toHaveLength(1);
  });
});
