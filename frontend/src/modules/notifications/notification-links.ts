import { notificationText } from '../../../../shared/design-system-next/lib/notification-text';
import type { AppNotification } from '../../services/notificationsService';

const GROUPABLE_ADMIN_TYPES = new Set<string>([
  'admin_oms_pending_approval',
  'admin_oms_order_delivered',
  'admin_oms_order_returned',
  'admin_oms_delivery_failed',
  'admin_oms_cancelled_live_shipment',
  'admin_inbound_pending_approval',
  'admin_outbound_pending_approval',
]);

/** Deep-link from an admin notification to the relevant screen. */
export function adminNotificationHref(notification: AppNotification): string | undefined {
  const { referenceType, referenceId } = notification;
  if (!referenceType) return undefined;
  if (referenceType === 'billing_cycle') {
    return `/billing/dashboard`;
  }
  if (referenceType === 'exchange_rate') return '/shipping/companies?tab=rate';
  if (!referenceId) return undefined;

  switch (referenceType) {
    case 'oms_order':
      return `/orders/oms/${referenceId}`;
    case 'oms_return':
      return `/oms/returns/${referenceId}`;
    case 'inbound_order':
      return `/orders/inbound/${referenceId}`;
    case 'outbound_order':
      return `/orders/outbound/${referenceId}`;
    case 'product':
      return `/products/${referenceId}`;
    case 'warehouse_task':
      return `/tasks/${referenceId}`;
    case 'invoice':
      return `/billing/invoices/${referenceId}`;
    case 'cycle_count':
      return `/cycle-count/${referenceId}`;
    default:
      return undefined;
  }
}

export function localizedNotificationTitle(
  notification: Pick<AppNotification, 'type' | 'title'> & { body?: string },
  isArabic: boolean,
): string {
  return notificationText({ body: '', ...notification }, isArabic).title;
}

export function localizedNotificationBody(
  notification: Pick<AppNotification, 'type' | 'title' | 'body'>,
  isArabic: boolean,
): string {
  return notificationText(notification, isArabic).body;
}

export function groupNotificationSummaryTitle(
  type: string,
  count: number,
  isArabic: boolean,
): string {
  if (isArabic) {
    switch (type) {
      case 'admin_oms_pending_approval':
        return `${count} طلبات بحاجة للموافقة`;
      case 'admin_oms_order_delivered':
        return `تم تسليم ${count} طلبات`;
      case 'admin_oms_order_returned':
        return `تم إرجاع ${count} طلبات`;
      case 'admin_oms_delivery_failed':
        return `فشل تسليم ${count} طلبات`;
      case 'admin_oms_cancelled_live_shipment':
        return `${count} طلبات ملغاة ما زالت شحنتها قائمة`;
      case 'admin_inbound_pending_approval':
        return `${count} طلبات واردة جديدة بحاجة للموافقة`;
      case 'admin_outbound_pending_approval':
        return `${count} طلبات صادرة بحاجة للموافقة`;
      default:
        return `${count} إشعارات`;
    }
  }
  switch (type) {
    case 'admin_oms_pending_approval':
      return `${count} OMS orders need approval`;
    case 'admin_oms_order_delivered':
      return `${count} orders delivered`;
    case 'admin_oms_order_returned':
      return `${count} orders returned`;
    case 'admin_oms_delivery_failed':
      return `${count} failed delivery attempts`;
    case 'admin_oms_cancelled_live_shipment':
      return `${count} cancelled orders still shipping`;
    case 'admin_inbound_pending_approval':
      return `${count} new inbound orders need approval`;
    case 'admin_outbound_pending_approval':
      return `${count} outbound orders need approval`;
    default:
      return `${count} notifications`;
  }
}

export type GroupedNotificationEntry =
  | { kind: 'single'; key: string; item: AppNotification }
  | {
      kind: 'group';
      key: string;
      type: string;
      isRead: boolean;
      latestCreatedAt: string;
      items: AppNotification[];
    };

/**
 * Display-only grouping for consecutive same-type, same-read-state operational alerts.
 * Underlying records stay 1-per-order so each order clears and deep-links independently.
 */
export function groupAdminNotifications(items: AppNotification[]): GroupedNotificationEntry[] {
  const entries: GroupedNotificationEntry[] = [];
  let i = 0;

  while (i < items.length) {
    const current = items[i];
    if (!GROUPABLE_ADMIN_TYPES.has(current.type)) {
      entries.push({ kind: 'single', key: current.id, item: current });
      i += 1;
      continue;
    }

    let j = i + 1;
    while (
      j < items.length &&
      items[j].type === current.type &&
      items[j].isRead === current.isRead
    ) {
      j += 1;
    }

    const slice = items.slice(i, j);
    if (slice.length >= 2) {
      entries.push({
        kind: 'group',
        key: `group:${current.type}:${current.isRead ? 'read' : 'unread'}:${current.id}`,
        type: current.type,
        isRead: current.isRead,
        latestCreatedAt: current.createdAt,
        items: slice,
      });
    } else {
      entries.push({ kind: 'single', key: current.id, item: current });
    }
    i = j;
  }

  return entries;
}

export function formatAdminNotificationTime(iso: string, isArabic: boolean): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return isArabic ? 'الآن' : 'Just now';
  if (mins < 60) return isArabic ? `منذ ${mins} د` : `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return isArabic ? `منذ ${hours} س` : `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return isArabic ? `منذ ${days} ي` : `${days}d ago`;
  return new Date(iso).toLocaleString();
}

export type NotificationReadFilter = 'all' | 'unread' | 'read';

export function readFilterToQuery(filter: NotificationReadFilter): boolean | undefined {
  if (filter === 'unread') return false;
  if (filter === 'read') return true;
  return undefined;
}
