import { contactSignal } from './contact-failure-follow-up';
import { labelLiveEvents, mergeStoredRows, toClientMovementEvent, type MovementRow } from './movement-events';
import { movementLabel } from './movement-labels';
import { clientMovementReason } from './movement-reason';
import { BABEL_EXPRESS_CODE } from './shipping.constants';

/** D-154: the texts below are real production texts (client report 2026-12-21). */
const contact = (text: string) => movementLabel(BABEL_EXPRESS_CODE, 'DeliveryContact', undefined, text);
const failed = (text: string, notes: string | null = null) => clientMovementReason({ labelKey: 'generic_delivery_failed', text, notes });
const agreed = (tail: string) =>
  clientMovementReason({ labelKey: 'babel_delivery_contact', text: `تم الاتصال بالمستلم والاتفاق على تفاصيل التسليم - ${tail}` });

const AGREED_TITLE = 'تم التواصل مع العميل والاتفاق على موعد التسليم';
const POSTPONED_TITLE = 'تم الاتفاق مع العميل على تأجيل التسليم';
const FAILED_TITLE = 'محاولة تسليم غير ناجحة';

describe('D-154 the reason a client reads', () => {
  it("the client's screenshot: went to the address, the customer refused", () => {
    expect(failed('فشل التسليم بعد الذهاب الى العنوان - تم الاتصال ورفض الاستلام')).toEqual({
      ar: 'ذهب المندوب إلى العنوان، ورفض العميل الاستلام',
      en: 'The courier went to the address: the customer refused the delivery',
    });
  });

  it.each([
    ['تم الاتصال ورفض الاستلام', 'رفض العميل الاستلام'],
    ['تم الاتصال - رفض الاستلام', 'رفض العميل الاستلام'],
    ['لم يطلب / الطلب ليس له', 'العميل يقول إنه لم يطلب'],
    ['الغاء التسليم بسبب طلب فتح الشحنة', 'ألغي التسليم لأن العميل طلب فتح الشحنة'],
    ['تم الاتصال والرقم خطأ', 'رقم العميل غير صحيح'],
    ['العنوان خاطئ / تعديل العنوان', 'العنوان غير صحيح'],
    ['طلب المستلم تغيير العنوان', 'طلب العميل تغيير العنوان'],
    ['تم الاتصال . المستلم غير موجود بالعنوان', 'العميل غير موجود في العنوان'],
    ['المستلم غير موجود في العنوان', 'العميل غير موجود في العنوان'],
    ['تم الاتصال . الرقم خارج التغطية', 'رقم العميل خارج التغطية'],
    ['تم الاتصال ولم يتم الرد', 'تم الاتصال بالعميل ولم يرد'],
  ])('"%s" → %s (from the text, or from the webhook notes)', (carrier, client) => {
    expect(failed(`فشل تسليم الشحنة - ${carrier}`)?.ar).toBe(client);
    expect(failed('فشل تسليم الشحنة', carrier)?.ar).toBe(client);
  });

  it("the courier's own words are never copied, only the standard reason beside them", () => {
    const text = 'فشل الاتصال بالمستلم لتحديد التسليم - تم الاتصال - رفض الاستلام - بسبب اختلاف السعر متفق مع التاجر 20$';
    expect(failed(text)).toEqual({ ar: 'رفض العميل الاستلام', en: 'The customer refused the delivery' });
  });

  it.each([
    'الاتصال بالمستلم لتحديد التسليم - سمع بابل وفصل الاتصال',
    'فشل تسليم الشحنة - طلب تأجيل موعد ودفع رسوم جديدة',
    'فشل تسليم الشحنة - عند وصولي للموقع رفض الاستلام مع السائق',
    'الاتصال بالمستلم لتحديد التسليم - تغير عنوان ساحة الميسات جنب شركة الهرم',
    'فشل تسليم الشحنة - رقم المندوب 0944123456',
    'تم الاتصال بالمستلم والاتفاق على تفاصيل التسليم - جاهز مطعم تلفي',
  ])('free words alone show nothing: %s', (text) => {
    for (const labelKey of ['generic_delivery_failed', 'babel_delivery_contact', 'contacted_no_answer', 'delivery_postponed']) {
      expect(clientMovementReason({ labelKey, text })).toBeNull();
    }
  });

  it('a pick-up at the carrier centre reads as our delivery point', () => {
    for (const p of ['استلام مركز', 'استلام من المركز', 'مركز']) {
      expect(agreed(p)?.ar).toBe('سيستلم العميل من نقطة التسليم');
    }
    // The reason wins over the pick-up.
    expect(failed('فشل تسليم الشحنة - وطلب التحويل للمركز', 'تم الاتصال . المستلم غير موجود بالعنوان')?.ar).toBe('العميل غير موجود في العنوان');
  });

  it.each([
    ['بين 10 و 2', 'الموعد المتفق عليه: بين 10 و2'],
    ['بين الساعة 10 والساعة 2', 'الموعد المتفق عليه: بين 10 و2'],
    ['2 لل 4', 'الموعد المتفق عليه: بين 2 و4'],
    ['٢ لل ٤', 'الموعد المتفق عليه: بين 2 و4'],
    ['السبت', 'الموعد المتفق عليه: السبت'],
    ['الاحد بين 4 و 6', 'الموعد المتفق عليه: الأحد بين 4 و6'],
    ['الصبح', 'الموعد المتفق عليه: صباحاً'],
  ])('a certain agreed time is shown: %s', (tail, ar) => expect(agreed(tail)?.ar).toBe(ar));

  it.each(['10-12', '25/12', 'بين 20 و 30', 'الخميس مسافر', 'جاهز', 'موقع', 'قبل ال12 حصرا'])('an unclear one is not: %s', (tail) =>
    expect(agreed(tail)).toBeNull(),
  );

  it('a time is never shown under a failed step, and other steps never carry a reason', () => {
    expect(failed('فشل تسليم الشحنة - بين 10 و 2')).toBeNull();
    for (const labelKey of ['generic_delivered', 'babel_en_route', 'shipment_stopped_return', 'babel_returned_to_warehouse', null]) {
      expect(clientMovementReason({ labelKey, text: 'x - رفض الاستلام' })).toBeNull();
    }
  });

  it('"no answer" is not said twice', () => {
    expect(clientMovementReason({ labelKey: 'contacted_no_answer', text: 'الاتصال بالمستلم لتحديد التسليم - تم الاتصال ولم يتم الرد' })).toBeNull();
    expect(clientMovementReason({ labelKey: 'contacted_no_answer', text: 'الاتصال بالمستلم لتحديد التسليم - الرقم خارج التغطية' })?.ar).toBe('رقم العميل خارج التغطية');
  });
});

describe('D-154 the title agrees with the text', () => {
  it('a refusal with "تأجيل متكرر" is a failed attempt, never "agreed to postpone" (client screenshot)', () => {
    const text = 'فشل الاتصال بالمستلم لتحديد التسليم - تم الاتصال - رفض الاستلام - تأجيل متكرر';
    expect(contact(text).ar).toBe(FAILED_TITLE);
    const row = { id: 'r', isCarrierEvent: true, eventType: 'DeliveryContact', normalizedStatus: null, originalCarrierStatus: 'DeliveryContact', eventDescription: text, providerCode: BABEL_EXPRESS_CODE, createdAt: new Date() };
    expect(contactSignal(row)).toBe('failure');
  });

  it.each([
    ['ما معو مصاري', 'تم الاتصال - رفض الاستلام', FAILED_TITLE],
    ['واتس مغلق', 'الرقم خارج التغطية', 'تم التواصل مع العميل ولم يتم الرد'],
    ['سمع بابل وفصل الاتصال', 'تم الاتصال ولم يتم الرد', 'تم التواصل مع العميل ولم يتم الرد'],
    ['تأجيل متكرر', 'تم الاتصال - رفض الاستلام', FAILED_TITLE],
    ['بين 10 و 2', null, AGREED_TITLE],
  ])('a webhook keeps the reason in its notes: "%s" + "%s"', (courier, notes, title) => {
    const at = new Date('2026-12-21T12:38:00Z');
    const row = { id: 'w', createdAt: at, eventType: 'DeliveryContact', originalCarrierStatus: 'DeliveryContact', normalizedStatus: 'out_for_delivery', eventDescription: `الاتصال بالمستلم لتحديد التسليم - ${courier}`, notes, providerCode: BABEL_EXPRESS_CODE, isCarrierEvent: true, status: 'processed' };
    expect(mergeStoredRows([], [row])[0].labelAr).toBe(title);
    expect(contactSignal(row)).not.toBe('postponed');
  });

  it('a real postponement keeps its title and still resets the follow-up count', () => {
    const text = 'الاتصال بالمستلم لتحديد التسليم - تأجيل متكرر';
    expect(contact(text).ar).toBe(POSTPONED_TITLE);
  });

  it('"there was no request to postpone" is not a postponement', () => {
    expect(contact('تم الاتصال بالمستلم والاتفاق على تفاصيل التسليم - لم يتواجد طلب التأجيل').ar).toBe(AGREED_TITLE);
  });

  it.each([
    ['الرقم خارج التغطية', 'تم التواصل مع العميل ولم يتم الرد'],
    ['تم الاتصال ولم يتم الرد', 'تم التواصل مع العميل ولم يتم الرد'],
    ['تم الاتصال - رفض الاستلام', FAILED_TITLE],
    ['لم يطلب / الطلب ليس له', FAILED_TITLE],
  ])('a contact "%s" is never "agreed the delivery time"', (reason, title) => {
    expect(contact(`الاتصال بالمستلم لتحديد التسليم - ${reason}`).ar).toBe(title);
  });

  it('a contact with an agreed time keeps its title', () => {
    expect(contact('الاتصال بالمستلم لتحديد التسليم - بين 10 و 2').ar).toBe(AGREED_TITLE);
  });
});

describe('D-154 what leaves the API for a client', () => {
  const at = '2026-12-21T13:16:00.000Z';
  const text = 'فشل التسليم بعد الذهاب الى العنوان - تم الاتصال ورفض الاستلام - قال اتصلوا ببابل';

  it.each(['live', 'stored'])('a %s event gives the reason and nothing of the carrier text, notes or place', (kind) => {
    const row: MovementRow = { id: 'r1', createdAt: new Date(at), eventTimestamp: new Date(at), eventType: 'DeliveryFailed', originalCarrierStatus: 'DeliveryFailed', normalizedStatus: 'delivery_failed', eventDescription: text, notes: 'قال اتصلوا ببابل', locationText: 'مركز حلب', providerCode: BABEL_EXPRESS_CODE, isCarrierEvent: true, status: 'processed' };
    const [event] =
      kind === 'stored'
        ? mergeStoredRows([], [row])
        : labelLiveEvents(BABEL_EXPRESS_CODE, [{ timestamp: at, title: text, originalDescription: text, code: 'DeliveryFailed', location: 'مركز حلب', source: 'carrier', color: 'error' }]);
    const out = toClientMovementEvent(event);
    // Who wrote a step, EMDAD or somebody else, is not told to a client.
    expect(out).not.toHaveProperty('source');
    expect(out.reasonAr).toBe('ذهب المندوب إلى العنوان، ورفض العميل الاستلام');
    expect(JSON.stringify(out)).not.toMatch(/بابل|babel|مركز حلب|اتصلوا|فشل التسليم بعد/i);
  });

  it('a staff entry never gets a reason from its internal comment', () => {
    const out = toClientMovementEvent({ timestamp: at, title: 'x', labelKey: 'contacted_no_answer', labelAr: 'x', labelEn: 'x', notes: 'رفض الاستلام', source: 'emdad' });
    expect(out.reasonAr).toBeNull();
    expect(JSON.stringify(out)).not.toContain('رفض');
  });
});

it('a postponed step never carries a reason that contradicts it (Neon review)', () => {
  expect(clientMovementReason({ labelKey: 'delivery_postponed', text: 'تم الاتصال ورفض الاستلام', notes: null })).toBeNull();
});
