import { describe, expect, it } from 'vitest';

import { clientNotificationText } from '../../../shared/design-system-next/lib/notification-text-client';

describe('client notifications follow the screen language (owner 2026-12-08)', () => {
  const stored = {
    type: 'settlement_issued',
    title: 'Settlement STL-2026-0004 issued',
    body: 'Settlement STL-2026-0004 is ready to review: nothing is owed.',
  };

  it('Arabic screen', () => {
    expect(clientNotificationText(stored, true)).toEqual({
      title: 'صدرت التسوية STL-2026-0004',
      body: 'التسوية STL-2026-0004 جاهزة للمراجعة: لا توجد مبالغ مستحقة.',
    });
  });

  it('English screen', () => {
    expect(clientNotificationText(stored, false)).toEqual({ title: stored.title, body: stored.body });
  });
});

describe('every other notification a client can receive is in the screen language', () => {
  it.each([
    ['settlement_settled', 'Settlement STL-2026-0004 settled', 'Settlement STL-2026-0004 is settled (payment reference TX9): Emdad owes you $5.00.', 'تمت تسوية STL-2026-0004', 'اكتملت التسوية STL-2026-0004 (مرجع الدفع TX9): المبلغ المستحق لك على إمداد $5.00.'],
    ['inbound_order_confirmed', 'Inbound order confirmed', 'Your inbound order INB-1 was confirmed by the warehouse.', 'تم تأكيد الطلب الوارد', 'طلبك الوارد INB-1 أكده المستودع.'],
    ['outbound_order_confirmed', 'Outbound order confirmed', 'Your outbound order OUT-1 was confirmed by the warehouse.', 'تم تأكيد الطلب الصادر', 'طلبك الصادر OUT-1 أكده المستودع.'],
    ['inbound_order_completed', 'Inbound order completed', 'Your inbound order INB-1 has been received and completed.', 'اكتمل الطلب الوارد', 'طلبك الوارد INB-1 تم استلامه وإكماله.'],
    ['outbound_order_completed', 'Outbound order shipped', 'Your outbound order OUT-1 has been shipped.', 'تم شحن الطلب الصادر', 'طلبك الصادر OUT-1 تم شحنه.'],
    ['client_billing_invoice_generated', 'Invoice generated', 'Your invoice INV-1 has been generated and is ready for review.', 'صدرت فاتورة', 'صدرت فاتورتك INV-1 وهي جاهزة للمراجعة.'],
    ['client_billing_invoice_overdue', 'Invoice overdue', 'Your invoice INV-1 is overdue. Please contact finance.', 'فاتورة متأخرة', 'فاتورتك INV-1 متأخرة. يرجى التواصل مع قسم المالية.'],
    ['client_billing_account_suspended', 'Account suspended', 'Your account has been restricted because your billing cycle expired. Please renew to restore access.', 'تم تعليق الحساب', 'تم تقييد حسابك لانتهاء دورة الفوترة. يرجى التجديد لاستعادة الوصول.'],
    ['client_billing_account_renewed', 'Account renewed', 'Your billing cycle has been renewed. Your account remains active.', 'تم تجديد الحساب', 'تم تجديد دورة الفوترة. حسابك ما زال فعالاً.'],
    ['client_billing_cycle_expiring_1d', 'Billing cycle expiring in 1 day', 'Your billing cycle ends on 1 Jan 2027. Contact your account manager to renew.', 'دورة الفوترة تنتهي خلال 1 يوم', 'تنتهي دورة الفوترة في 1 Jan 2027. تواصل مع مدير حسابك للتجديد.'],
  ])('%s', (type, title, body, titleAr, bodyAr) => {
    expect(clientNotificationText({ type, title, body }, true)).toEqual({ title: titleAr, body: bodyAr });
    expect(clientNotificationText({ type, title, body }, false)).toEqual({ title, body });
  });
});

describe('owner 2026-12-16: OMS order notifications in the screen language', () => {
  it.each([
    ['client_oms_order_out_for_delivery', 'Order out for delivery', 'Your order OMS-2026-00006 is out for delivery.', 'طلبك خرج للتسليم', 'طلبك OMS-2026-00006 خرج للتسليم.'],
    ['client_oms_order_delivered', 'Order delivered', 'Your order OMS-2026-00006 has been delivered.', 'تم تسليم طلبك', 'طلبك OMS-2026-00006 تم تسليمه بنجاح.'],
    ['client_oms_order_delivery_failed', 'Delivery attempt failed', 'Your order OMS-2026-00006 had a failed delivery attempt.', 'تعذّر تسليم طلبك', 'طلبك OMS-2026-00006 لم تنجح محاولة تسليمه.'],
    ['client_oms_order_returned', 'Order returned', 'Your order OMS-2026-00006 has been returned to the warehouse.', 'تم إرجاع طلبك', 'طلبك OMS-2026-00006 أُعيد إلى المستودع.'],
  ])('%s', (type, title, body, titleAr, bodyAr) => {
    expect(clientNotificationText({ type, title, body }, true)).toEqual({ title: titleAr, body: bodyAr });
    expect(clientNotificationText({ type, title, body }, false)).toEqual({ title, body });
  });
});

describe('D-180: a settlement with SYP', () => {
  const issued = (result: string) => ({ type: 'settlement_issued', title: 'Settlement STL-2026-0004 issued', body: `Settlement STL-2026-0004 is ready to review: ${result}.` });
  const arabic = (result: string) => clientNotificationText(issued(result), true).body.replace('التسوية STL-2026-0004 جاهزة للمراجعة: ', '');
  it.each([
    ['Emdad owes you 2,480 SYP', 'إمداد تدين لك بـ \u20662,480 SYP\u2069.'],
    ['Emdad owes you 2,480 SYP and $85.00', 'إمداد تدين لك بـ \u20662,480 SYP\u2069 و $85.00.'],
    ['you owe Emdad 490 SYP', 'أنت تدين لإمداد بـ \u2066490 SYP\u2069.'],
    ['Emdad owes you 2,480 SYP. You owe Emdad $3.50', 'إمداد تدين لك بـ \u20662,480 SYP\u2069. أنت تدين لإمداد بـ $3.50.'],
    ['you owe Emdad 490 SYP. Emdad owes you $85.00', 'أنت تدين لإمداد بـ \u2066490 SYP\u2069. إمداد تدين لك بـ $85.00.'],
  ])('%s', (result, ar) => {
    expect(arabic(result)).toBe(ar);
    expect(clientNotificationText(issued(result), false)).toEqual({ title: issued(result).title, body: issued(result).body });
  });

  it('an old message in dollars reads as it did', () => {
    expect(arabic('Emdad owes you $85.00')).toBe('المبلغ المستحق لك على إمداد $85.00.');
  });

  it.each([
    ['SYP', 'SYP', 'Emdad paid you 2,480 SYP', 'التسوية STL-2026-0004: دُفع قسم الليرة السورية', 'دُفع قسم الليرة السورية من التسوية STL-2026-0004 (مرجع الدفع R-1): دفعت لك إمداد \u20662,480 SYP\u2069.'],
    ['dollars', 'dollar', 'you paid Emdad $3.50', 'التسوية STL-2026-0004: دُفع قسم الدولار', 'دُفع قسم الدولار من التسوية STL-2026-0004 (مرجع الدفع R-1): دفعت أنت لإمداد $3.50.'],
    ['SYP', 'SYP', 'nothing was owed', 'التسوية STL-2026-0004: دُفع قسم الليرة السورية', 'دُفع قسم الليرة السورية من التسوية STL-2026-0004 (مرجع الدفع R-1): لم تكن هناك مبالغ مستحقة.'],
  ])('one currency is paid (%s): only that one is named, and the settlement is not called settled', (name, part, result, titleAr, bodyAr) => {
    const n = { type: 'settlement_settled', title: `Settlement STL-2026-0004: ${name} paid`, body: `The ${part} part of settlement STL-2026-0004 is paid (payment reference R-1): ${result}.` };
    expect(clientNotificationText(n, true)).toEqual({ title: titleAr, body: bodyAr });
    expect(clientNotificationText(n, false)).toEqual({ title: n.title, body: n.body });
  });
});
