import { describe, expect, it } from 'vitest';

import {
  adminNotificationHref,
  groupAdminNotifications,
  localizedNotificationTitle,
} from './notification-links';
import { notificationHref, type AppNotification } from '../../services/notificationsService';

function makeNotification(overrides: Partial<AppNotification> = {}): AppNotification {
  return {
    id: overrides.id ?? 'n-1',
    type: overrides.type ?? 'admin_oms_pending_approval',
    title: overrides.title ?? 'OMS order needs approval',
    body: overrides.body ?? 'Acme: order OMS-2026-0001 is waiting for admin approval.',
    referenceType: overrides.referenceType === undefined ? 'oms_order' : overrides.referenceType,
    referenceId: overrides.referenceId === undefined ? 'ord-1' : overrides.referenceId,
    isRead: overrides.isRead ?? false,
    readAt: overrides.readAt ?? null,
    createdAt: overrides.createdAt ?? '2026-12-04T12:00:00.000Z',
  };
}

describe('M1-10 Admin notification deep-links (unified topbar + page)', () => {
  const cases: Array<[string, Partial<AppNotification>, string | undefined]> = [
    ['oms_order', { referenceType: 'oms_order', referenceId: 'ord-123' }, '/orders/oms/ord-123'],
    ['oms_return', { referenceType: 'oms_return', referenceId: 'ret-456' }, '/oms/returns/ret-456'],
    ['inbound_order', { referenceType: 'inbound_order', referenceId: 'inb-789' }, '/orders/inbound/inb-789'],
    ['outbound_order', { referenceType: 'outbound_order', referenceId: 'out-1' }, '/orders/outbound/out-1'],
    ['exchange_rate', { referenceType: 'exchange_rate', referenceId: 'fx-1' }, '/shipping/companies?tab=rate'],
    ['product', { referenceType: 'product', referenceId: 'SKU-1' }, '/products/SKU-1'],
    ['warehouse_task', { referenceType: 'warehouse_task', referenceId: 'tsk-1' }, '/tasks/tsk-1'],
    ['invoice', { referenceType: 'invoice', referenceId: 'inv-1' }, '/billing/invoices/inv-1'],
    ['billing_cycle', { referenceType: 'billing_cycle', referenceId: null }, '/billing/dashboard'],
    ['cycle_count', { referenceType: 'cycle_count', referenceId: 'cc-1' }, '/cycle-count/cc-1'],
    ['missing oms_order id', { referenceType: 'oms_order', referenceId: null }, undefined],
    ['unknown reference type', { referenceType: 'unknown_entity', referenceId: 'x-1' }, undefined],
  ];

  it.each(cases)('resolves %s identically in adminNotificationHref and notificationHref', (_label, patch, expected) => {
    const n = makeNotification(patch);
    expect(adminNotificationHref(n)).toBe(expected);
    expect(notificationHref(n)).toBe(expected);
  });
});

describe('M1-10 Visual notification grouping (display-only over 1-per-order records)', () => {
  it('keeps single notifications ungrouped and groups consecutive same-type same-read-state operational alerts', () => {
    const items: AppNotification[] = [
      makeNotification({ id: '1', type: 'admin_oms_pending_approval', referenceId: 'o1', isRead: false }),
      makeNotification({ id: '2', type: 'admin_oms_pending_approval', referenceId: 'o2', isRead: false }),
      makeNotification({ id: '3', type: 'admin_oms_pending_approval', referenceId: 'o3', isRead: false }),
      makeNotification({ id: '4', type: 'admin_oms_order_delivered', referenceId: 'o4', isRead: false }),
      makeNotification({ id: '5', type: 'admin_oms_pending_approval', referenceId: 'o5', isRead: true }),
      makeNotification({ id: '6', type: 'admin_oms_pending_approval', referenceId: 'o6', isRead: true }),
    ];

    const grouped = groupAdminNotifications(items);
    expect(grouped).toHaveLength(3);

    expect(grouped[0]).toMatchObject({
      kind: 'group',
      type: 'admin_oms_pending_approval',
      isRead: false,
    });
    if (grouped[0].kind === 'group') {
      expect(grouped[0].items.map((i) => i.id)).toEqual(['1', '2', '3']);
    }

    expect(grouped[1]).toMatchObject({ kind: 'single' });
    if (grouped[1].kind === 'single') {
      expect(grouped[1].item.id).toBe('4');
    }

    expect(grouped[2]).toMatchObject({
      kind: 'group',
      type: 'admin_oms_pending_approval',
      isRead: true,
    });
    if (grouped[2].kind === 'group') {
      expect(grouped[2].items.map((i) => i.id)).toEqual(['5', '6']);
    }
  });

  it('does not merge read and unread items of the same type', () => {
    const items: AppNotification[] = [
      makeNotification({ id: '1', type: 'admin_oms_order_returned', isRead: false }),
      makeNotification({ id: '2', type: 'admin_oms_order_returned', isRead: true }),
    ];
    const grouped = groupAdminNotifications(items);
    expect(grouped).toHaveLength(2);
    expect(grouped.every((g) => g.kind === 'single')).toBe(true);
  });
});

describe('M1-10 Localized notification titles (EN / AR)', () => {
  it('returns Arabic titles for the 4 M1-10 notification types when Arabic is active', () => {
    expect(
      localizedNotificationTitle(
        makeNotification({ type: 'admin_oms_pending_approval', title: 'OMS order needs approval' }),
        true,
      ),
    ).toBe('طلب بحاجة للموافقة');
    expect(
      localizedNotificationTitle(
        makeNotification({ type: 'admin_oms_order_delivered', title: 'Order delivered' }),
        true,
      ),
    ).toBe('تم تسليم الطلب');
    expect(
      localizedNotificationTitle(
        makeNotification({ type: 'admin_oms_order_returned', title: 'Order returned' }),
        true,
      ),
    ).toBe('تم إرجاع الطلب');
    expect(
      localizedNotificationTitle(
        makeNotification({ type: 'admin_inbound_pending_approval', title: 'Inbound order needs approval' }),
        true,
      ),
    ).toBe('طلب وارد جديد بحاجة للموافقة');
  });

  it('keeps the original title in English', () => {
    expect(
      localizedNotificationTitle(
        makeNotification({ type: 'admin_oms_order_delivered', title: 'Order delivered' }),
        false,
      ),
    ).toBe('Order delivered');
  });
});
