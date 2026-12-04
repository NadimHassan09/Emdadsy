import { api } from '../api/client';
import { adminNotificationHref } from '../modules/notifications/notification-links';

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  referenceType: string | null;
  referenceId: string | null;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationsResponse {
  items: AppNotification[];
  unreadCount: number;
  total: number;
  limit: number;
  offset: number;
}

export async function fetchNotifications(limit = 50): Promise<NotificationsResponse> {
  const { data } = await api.get<NotificationsResponse>('/notifications', { params: { limit } });
  return data;
}

export async function fetchNotificationsPage(params: {
  limit?: number;
  offset?: number;
  isRead?: boolean;
}): Promise<NotificationsResponse> {
  const { data } = await api.get<NotificationsResponse>('/notifications', {
    params: {
      limit: params.limit,
      offset: params.offset,
      ...(params.isRead === undefined ? {} : { isRead: String(params.isRead) }),
    },
  });
  return data;
}

export async function markNotificationRead(id: string): Promise<AppNotification> {
  const { data } = await api.patch<AppNotification>(`/notifications/${id}/read`);
  return data;
}

export async function markAllNotificationsRead(): Promise<{ updated: number }> {
  const { data } = await api.post<{ updated: number }>('/notifications/read-all');
  return data;
}

export function notificationHref(notification: AppNotification): string | undefined {
  return adminNotificationHref(notification);
}
