import { describe, expect, it } from 'vitest';

import { notificationText } from '../../../shared/design-system-next/lib/notification-text';

describe('client notifications follow the screen language (owner 2026-12-08)', () => {
  const stored = {
    type: 'settlement_issued',
    title: 'Settlement STL-2026-0004 issued',
    body: 'Settlement STL-2026-0004 is ready to review: nothing is owed.',
  };

  it('Arabic screen', () => {
    expect(notificationText(stored, true)).toEqual({
      title: 'صدرت التسوية STL-2026-0004',
      body: 'التسوية STL-2026-0004 جاهزة للمراجعة: لا توجد مبالغ مستحقة.',
    });
  });

  it('English screen', () => {
    expect(notificationText(stored, false)).toEqual({ title: stored.title, body: stored.body });
  });
});

describe('owner 2026-12-16: OMS order notifications in the screen language', () => {
  it.each([
    ['client_oms_order_out_for_delivery', 'Order out for delivery', 'Your order OMS-2026-00006 is out for delivery.', 'طلبك خرج للتسليم', 'طلبك OMS-2026-00006 خرج للتسليم مع المندوب.'],
    ['client_oms_order_delivered', 'Order delivered', 'Your order OMS-2026-00006 has been delivered.', 'تم تسليم طلبك', 'طلبك OMS-2026-00006 تم تسليمه بنجاح.'],
    ['client_oms_order_delivery_failed', 'Delivery attempt failed', 'Your order OMS-2026-00006 had a failed delivery attempt.', 'تعذّر تسليم طلبك', 'طلبك OMS-2026-00006 لم تنجح محاولة تسليمه.'],
    ['client_oms_order_returned', 'Order returned', 'Your order OMS-2026-00006 has been returned to the warehouse.', 'تم إرجاع طلبك', 'طلبك OMS-2026-00006 أُعيد إلى المستودع.'],
  ])('%s', (type, title, body, titleAr, bodyAr) => {
    expect(notificationText({ type, title, body }, true)).toEqual({ title: titleAr, body: bodyAr });
    expect(notificationText({ type, title, body }, false)).toEqual({ title, body });
  });
});
