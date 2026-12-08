import { Prisma } from '@prisma/client';

/**
 * Owner 2026-12-08: notifications are about orders and money only.
 *
 * Deny-list: these types are left out of the bell, the notifications page and the unread count of
 * both portals. Stored rows are not deleted; remove an entry to show it again. Anything not listed
 * (including system-critical alerts such as backup failures, and any new type) stays visible.
 */
export const HIDDEN_NOTIFICATION_TYPES: readonly string[] = [
  'admin_client_product_added',
  'cycle_count_due',
  'cycle_count_assigned',
  'product_needs_measuring',
  'admin_billing_account_suspended',
  'admin_billing_account_renewed',
  'client_billing_account_suspended',
  'client_billing_account_renewed',
];

/** Families with a number in the name (SLA level, days left). */
export const HIDDEN_NOTIFICATION_TYPE_PREFIXES: readonly string[] = [
  'admin_sla_breach_',
  'admin_billing_cycle_expiring_',
  'client_billing_cycle_expiring_',
];

export function isHiddenNotificationType(type: string): boolean {
  return (
    HIDDEN_NOTIFICATION_TYPES.includes(type) ||
    HIDDEN_NOTIFICATION_TYPE_PREFIXES.some((prefix) => type.startsWith(prefix))
  );
}

export function visibleNotificationWhere(): Prisma.NotificationWhereInput {
  return {
    NOT: {
      OR: [
        { type: { in: [...HIDDEN_NOTIFICATION_TYPES] } },
        ...HIDDEN_NOTIFICATION_TYPE_PREFIXES.map((prefix) => ({ type: { startsWith: prefix } })),
      ],
    },
  };
}
