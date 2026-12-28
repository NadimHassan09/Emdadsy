import { Injectable, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { NotificationChannel, Prisma, UserRole, UserStatus } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { notificationPayload } from '../realtime/realtime-activity.payload';
import { RealtimeService } from '../realtime/realtime.service';
import { visibleNotificationWhere } from './notification-scope';

const IN_APP_CHANNELS: NotificationChannel[] = [
  NotificationChannel.in_app,
  NotificationChannel.both,
];

const ADMIN_NOTIFY_ROLES: UserRole[] = [
  UserRole.super_admin,
  UserRole.wh_manager,
  UserRole.wh_operator,
];

export const ADMIN_NOTIFICATION_TYPES = {
  inboundPendingApproval: 'admin_inbound_pending_approval',
  outboundPendingApproval: 'admin_outbound_pending_approval',
  omsPendingApproval: 'admin_oms_pending_approval',
  omsOrderDelivered: 'admin_oms_order_delivered',
  omsOrderReturned: 'admin_oms_order_returned',
  omsDeliveryFailed: 'admin_oms_delivery_failed',
  omsCancelledLiveShipment: 'admin_oms_cancelled_live_shipment',
} as const;

const SLA_MANAGER_NOTIFY_ROLES: UserRole[] = [UserRole.super_admin, UserRole.wh_manager];

const CYCLE_COUNT_NOTIFY_ROLES: UserRole[] = [
  UserRole.super_admin,
  UserRole.wh_manager,
  UserRole.wh_operator,
  UserRole.inventory_controller,
];

export type OrderNotificationTarget = {
  companyId: string;
  orderId: string;
  orderNumber: string;
};

export type NotificationDto = {
  id: string;
  type: string;
  title: string;
  body: string;
  referenceType: string | null;
  referenceId: string | null;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
};

function toDto(row: {
  id: string;
  type: string;
  title: string;
  body: string;
  referenceType: string | null;
  referenceId: string | null;
  isRead: boolean;
  readAt: Date | null;
  createdAt: Date;
}): NotificationDto {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    referenceType: row.referenceType,
    referenceId: row.referenceId,
    isRead: row.isRead,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export type ClientOmsNotificationKind = 'out_for_delivery' | 'delivered' | 'delivery_failed' | 'returned';

/** The stored English text (the portals translate it by type, notification-text.ts). */
export const CLIENT_OMS_NOTIFICATION_TEXT: Record<ClientOmsNotificationKind, { title: string; tail: string }> = {
  out_for_delivery: { title: 'Order out for delivery', tail: ' is out for delivery.' },
  delivered: { title: 'Order delivered', tail: ' has been delivered.' },
  delivery_failed: { title: 'Delivery attempt failed', tail: ' had a failed delivery attempt.' },
  returned: { title: 'Order returned', tail: ' has been returned to the warehouse.' },
};

@Injectable()
export class NotificationsService implements OnApplicationBootstrap {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  /** Cancelled orders with a live shipment from before this notification existed get one too. */
  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test') return;
    void this.notifyAdminsCancelledLiveShipments().catch(() => undefined);
  }

  private scopeWhere(user: AuthPrincipal): Prisma.NotificationWhereInput {
    return {
      channel: { in: IN_APP_CHANNELS },
      userId: user.id,
    };
  }

  async list(
    user: AuthPrincipal,
    params: { limit?: number; offset?: number; isRead?: boolean } = {},
  ): Promise<{
    items: NotificationDto[];
    unreadCount: number;
    total: number;
    limit: number;
    offset: number;
  }> {
    const baseWhere = { ...this.scopeWhere(user), ...visibleNotificationWhere() };
    const where: Prisma.NotificationWhereInput = { ...baseWhere };
    if (params.isRead === true) where.isRead = true;
    if (params.isRead === false) where.isRead = false;

    const limit = Math.min(Math.max(params.limit ?? 50, 1), 100);
    const offset = Math.max(params.offset ?? 0, 0);

    const [items, total, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: offset,
        take: limit,
      }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({
        where: { ...baseWhere, isRead: false },
      }),
    ]);
    return {
      items: items.map(toDto),
      unreadCount,
      total,
      limit,
      offset,
    };
  }

  async markRead(user: AuthPrincipal, id: string): Promise<NotificationDto> {
    const row = await this.prisma.notification.findFirst({
      where: { id, ...this.scopeWhere(user) },
    });
    if (!row) throw new NotFoundException('Notification not found.');
    const updated = await this.prisma.notification.update({
      where: { id },
      data: { isRead: true, readAt: new Date() },
    });
    const dto = toDto(updated);
    this.realtime.emitNotificationRead(user.id, { notification: dto });
    return dto;
  }

  async markAllRead(user: AuthPrincipal): Promise<{ updated: number }> {
    const result = await this.prisma.notification.updateMany({
      where: { ...this.scopeWhere(user), isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    if (result.count > 0) {
      this.realtime.emitNotificationRead(user.id, { markAllRead: true });
    }
    return { updated: result.count };
  }

  /** Notify warehouse managers when a task SLA is breached (one notification set per escalation level). */
  async notifyManagersSlaBreach(input: {
    taskId: string;
    taskTypeLabel: string;
    escalationLevel: number;
    slaMinutes: number;
    overdueMinutes: number;
    companyName: string;
    warehouseName: string;
  }): Promise<number> {
    const type = `admin_sla_breach_l${input.escalationLevel}`;
    const existing = await this.prisma.notification.findFirst({
      where: {
        type,
        referenceType: 'warehouse_task',
        referenceId: input.taskId,
      },
      select: { id: true },
    });
    if (existing) return 0;

    const managers = await this.prisma.user.findMany({
      where: {
        status: UserStatus.active,
        role: { in: SLA_MANAGER_NOTIFY_ROLES },
      },
      select: { id: true },
    });
    if (managers.length === 0) return 0;

    const taskRef = input.taskId.slice(0, 8);
    const title =
      input.escalationLevel === 1
        ? 'Task SLA breached'
        : `Task SLA breach — escalation ${input.escalationLevel}`;
    const body =
      `${input.taskTypeLabel} task ${taskRef} at ${input.warehouseName} (${input.companyName}) ` +
      `is ${input.overdueMinutes} min past its ${input.slaMinutes} min SLA.`;

    await this.prisma.notification.createMany({
      data: managers.map((manager) => ({
        userId: manager.id,
        type,
        title,
        body,
        referenceType: 'warehouse_task',
        referenceId: input.taskId,
        channel: NotificationChannel.in_app,
      })),
    });

    const rows = await this.prisma.notification.findMany({
      where: {
        type,
        referenceType: 'warehouse_task',
        referenceId: input.taskId,
        userId: { not: null },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    for (const row of rows) {
      if (!row.userId) continue;
      this.realtime.emitNotificationCreated(notificationPayload(row), { userId: row.userId });
    }

    return managers.length;
  }

  /** Notify warehouse staff when a client adds a product to their catalog. */
  async notifyAdminsClientProductAdded(input: {
    companyId: string;
    companyName: string;
    productId: string;
    productSku: string;
    productName: string;
  }): Promise<void> {
    const admins = await this.prisma.user.findMany({
      where: {
        status: UserStatus.active,
        role: { in: ADMIN_NOTIFY_ROLES },
      },
      select: { id: true },
    });
    if (admins.length === 0) return;

    const skuRef = input.productSku || input.productId.slice(0, 8);

    await this.prisma.notification.createMany({
      data: admins.map((admin) => ({
        userId: admin.id,
        type: 'admin_client_product_added',
        title: 'New client product',
        body: `${input.companyName} added product ${skuRef} — ${input.productName}.`,
        referenceType: 'product',
        referenceId: input.productId,
        channel: NotificationChannel.in_app,
      })),
    });

    await this.emitRecentAdminNotifications({
      type: 'admin_client_product_added',
      referenceType: 'product',
      referenceId: input.productId,
    });
  }

  /** Notify warehouse staff when a scheduled cycle count is due / generated (idempotent per count). */
  async notifyCycleCountDue(input: {
    cycleCountId: string;
    companyId: string;
    companyName: string;
    warehouseId: string;
    warehouseCode: string;
    warehouseName: string;
    lineCount: number;
    productLabel?: string;
  }): Promise<number> {
    const type = 'cycle_count_due';
    const existing = await this.prisma.notification.findFirst({
      where: {
        type,
        referenceType: 'cycle_count',
        referenceId: input.cycleCountId,
      },
      select: { id: true },
    });
    if (existing) return 0;

    const recipients = await this.prisma.user.findMany({
      where: {
        status: UserStatus.active,
        role: { in: CYCLE_COUNT_NOTIFY_ROLES },
      },
      select: { id: true },
    });
    if (recipients.length === 0) return 0;

    const title = input.productLabel
      ? `Cycle count due — ${input.productLabel}`
      : `Cycle count due — ${input.warehouseCode}`;
    const scopeText = input.productLabel
      ? `${input.productLabel} (${input.lineCount} location(s))`
      : `${input.lineCount} location(s)`;
    const body = `Scheduled cycle count ready at ${input.warehouseName} (${input.warehouseCode}) for ${input.companyName}: ${scopeText}. Verify physical quantities and record any discrepancies.`;

    await this.prisma.notification.createMany({
      data: recipients.map((recipient) => ({
        userId: recipient.id,
        type,
        title,
        body,
        referenceType: 'cycle_count',
        referenceId: input.cycleCountId,
        channel: NotificationChannel.in_app,
      })),
    });

    await this.emitRecentAdminNotifications({
      type,
      referenceType: 'cycle_count',
      referenceId: input.cycleCountId,
    });

    return recipients.length;
  }

  /** Notify an assigned warehouse employee when they are assigned a cycle count task. */
  async notifyCycleCountAssigned(input: {
    cycleCountId: string;
    userId: string;
    companyName: string;
    warehouseCode: string;
    warehouseName: string;
    lineCount: number;
  }): Promise<number> {
    const type = 'cycle_count_assigned';
    const existing = await this.prisma.notification.findFirst({
      where: {
        userId: input.userId,
        type,
        referenceType: 'cycle_count',
        referenceId: input.cycleCountId,
      },
      select: { id: true },
    });
    if (existing) return 0;

    const created = await this.prisma.notification.create({
      data: {
        userId: input.userId,
        type,
        title: `Cycle count task assigned — ${input.warehouseCode}`,
        body: `You have been assigned to count ${input.lineCount} location(s) at ${input.warehouseName} (${input.warehouseCode}) for ${input.companyName}. Enter actual quantities per lot and shelf, then confirm to update stock.`,
        referenceType: 'cycle_count',
        referenceId: input.cycleCountId,
        channel: NotificationChannel.in_app,
      },
    });
    this.realtime.emitNotificationCreated(notificationPayload(created), {
      userId: input.userId,
    });
    return 1;
  }

  /**
   * Concurrency-safe, idempotent admin notification helper.
   * Ensures at most one notification batch per (type, referenceType, referenceId)
   * across manual, scan, bulk, and carrier paths.
   */
  private async notifyAdminsOnce(input: {
    type: string;
    title: string;
    body: string;
    referenceType: string;
    referenceId: string;
    allowRenotifyIfAllRead?: boolean;
  }): Promise<number> {
    const run = async (db: Pick<PrismaService, 'user' | 'notification'> & Partial<Pick<PrismaService, '$executeRaw'>>) => {
      if (typeof db.$executeRaw === 'function') {
        const lockKey = `notif:${input.type}:${input.referenceType}:${input.referenceId}`;
        await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      }

      const existing = await db.notification.findFirst({
        where: {
          type: input.type,
          referenceType: input.referenceType,
          referenceId: input.referenceId,
          ...(input.allowRenotifyIfAllRead ? { isRead: false } : {}),
        },
        select: { id: true },
      });
      if (existing) return 0;

      const admins = await db.user.findMany({
        where: {
          status: UserStatus.active,
          role: { in: ADMIN_NOTIFY_ROLES },
        },
        select: { id: true },
      });
      if (admins.length === 0) return 0;

      await db.notification.createMany({
        data: admins.map((admin) => ({
          userId: admin.id,
          type: input.type,
          title: input.title,
          body: input.body,
          referenceType: input.referenceType,
          referenceId: input.referenceId,
          channel: NotificationChannel.in_app,
        })),
      });
      return admins.length;
    };

    const createdCount =
      typeof this.prisma.$transaction === 'function'
        ? await this.prisma.$transaction((tx) => run(tx as never))
        : await run(this.prisma);

    if (createdCount > 0) {
      await this.emitRecentAdminNotifications({
        type: input.type,
        referenceType: input.referenceType,
        referenceId: input.referenceId,
      });
    }
    return createdCount;
  }

  /**
   * D-161: something about the exchange rate that only a super admin can decide. Once per record; with `onceSince`,
   * once after that moment (a record can go silent, recover, and go silent again).
   */
  async notifySuperAdmins(input: {
    type: 'admin_rate_waiting' | 'admin_rate_silent';
    title: string;
    body: string;
    referenceType: 'exchange_rate';
    referenceId: string;
    onceSince?: Date;
  }): Promise<number> {
    const { onceSince, ...notice } = input;
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`notif:${input.type}`}))`;
      const already = await tx.notification.findFirst({
        where: {
          type: input.type,
          ...(onceSince ? { createdAt: { gt: onceSince } } : { referenceId: input.referenceId }),
        },
        select: { id: true },
      });
      if (already) return 0;
      const people = await tx.user.findMany({
        where: { status: UserStatus.active, role: UserRole.super_admin },
        select: { id: true },
      });
      await tx.notification.createMany({
        data: people.map((p) => ({ userId: p.id, channel: NotificationChannel.in_app, ...notice })),
      });
      return people.length;
    });
    if (created > 0) await this.emitRecentAdminNotifications(notice);
    return created;
  }

  /** Notify warehouse staff when a client order awaits approval. */
  async notifyAdminsPendingApproval(input: {
    companyId: string;
    companyName: string;
    orderType: 'inbound' | 'outbound';
    orderId: string;
    orderNumber: string;
  }): Promise<number> {
    const type =
      input.orderType === 'inbound'
        ? ADMIN_NOTIFICATION_TYPES.inboundPendingApproval
        : ADMIN_NOTIFICATION_TYPES.outboundPendingApproval;
    const referenceType = input.orderType === 'inbound' ? 'inbound_order' : 'outbound_order';
    const label = input.orderType === 'inbound' ? 'Inbound' : 'Outbound';
    const orderRef = input.orderNumber || input.orderId.slice(0, 8);

    return this.notifyAdminsOnce({
      type,
      title: `${label} order needs approval`,
      body: `${input.companyName}: ${label.toLowerCase()} order ${orderRef} is waiting for your approval.`,
      referenceType,
      referenceId: input.orderId,
    });
  }

  /** Notify active operational admins when an OMS order enters Waiting for Admin Approval. */
  async notifyAdminsOmsPendingApproval(
    input: {
      companyName?: string | null;
      orderId: string;
      orderNumber: string;
    },
    opts?: { allowRenotifyIfAllRead?: boolean },
  ): Promise<number> {
    const orderRef = input.orderNumber || input.orderId.slice(0, 8);
    const prefix = input.companyName?.trim() ? `${input.companyName.trim()}: ` : '';
    return this.notifyAdminsOnce({
      type: ADMIN_NOTIFICATION_TYPES.omsPendingApproval,
      title: 'OMS order needs approval',
      body: `${prefix}order ${orderRef} is waiting for admin approval.`,
      referenceType: 'oms_order',
      referenceId: input.orderId,
      allowRenotifyIfAllRead: opts?.allowRenotifyIfAllRead,
    });
  }

  /** Notify active operational admins when an OMS order is delivered. */
  async notifyAdminsOmsDelivered(input: {
    companyName?: string | null;
    orderId: string;
    orderNumber: string;
  }): Promise<number> {
    const orderRef = input.orderNumber || input.orderId.slice(0, 8);
    const prefix = input.companyName?.trim() ? `${input.companyName.trim()}: ` : '';
    await this.notifyClientOmsStatus(input.orderId, 'delivered').catch(() => undefined);
    return this.notifyAdminsOnce({
      type: ADMIN_NOTIFICATION_TYPES.omsOrderDelivered,
      title: 'Order delivered',
      body: `${prefix}order ${orderRef} has been delivered.`,
      referenceType: 'oms_order',
      referenceId: input.orderId,
    });
  }

  /** Notify active operational admins when an OMS order physically reaches Returned. */
  async notifyAdminsOmsReturned(input: {
    companyName?: string | null;
    orderId: string;
    orderNumber: string;
  }): Promise<number> {
    const orderRef = input.orderNumber || input.orderId.slice(0, 8);
    const prefix = input.companyName?.trim() ? `${input.companyName.trim()}: ` : '';
    await this.notifyClientOmsStatus(input.orderId, 'returned').catch(() => undefined);
    return this.notifyAdminsOnce({
      type: ADMIN_NOTIFICATION_TYPES.omsOrderReturned,
      title: 'Order returned',
      body: `${prefix}order ${orderRef} has been returned to the warehouse.`,
      referenceType: 'oms_order',
      referenceId: input.orderId,
    });
  }

  /**
   * Notify active operational admins when a delivery attempt fails (once per order). The order status
   * does not change. Call it after the transaction, without waiting for it.
   */
  async notifyAdminsOmsDeliveryFailed(orderId: string): Promise<number> {
    const order = await this.prisma.omsOrder.findUnique({
      where: { id: orderId },
      select: { orderNumber: true, company: { select: { name: true } } },
    });
    if (!order) return 0;
    await this.notifyClientOmsStatus(orderId, 'delivery_failed').catch(() => undefined);
    const orderRef = order.orderNumber || orderId.slice(0, 8);
    const prefix = order.company?.name?.trim() ? `${order.company.name.trim()}: ` : '';
    return this.notifyAdminsOnce({
      type: ADMIN_NOTIFICATION_TYPES.omsDeliveryFailed,
      title: 'Delivery attempt failed',
      body: `${prefix}order ${orderRef} had a failed delivery attempt and needs follow-up.`,
      referenceType: 'oms_order',
      referenceId: orderId,
    });
  }

  /**
   * Owner 2026-12-12: a cancelled order whose carrier shipment is still live goes to the notification
   * bell (it was a big banner on the OMS orders page). One notification per order; every open case is
   * checked, so it is safe to call after any cancel path and at start-up (catches older cases).
   */
  async notifyAdminsCancelledLiveShipments(): Promise<number> {
    const open = await this.prisma.omsOrderCancellation.findMany({
      where: { liveShipment: true, shipmentReviewedAt: null, revertedAt: null },
      select: { omsOrderId: true, omsOrder: { select: { orderNumber: true, company: { select: { name: true } } } } },
      take: 500,
    });
    let created = 0;
    for (const row of open) {
      const orderRef = row.omsOrder?.orderNumber || row.omsOrderId.slice(0, 8);
      const name = row.omsOrder?.company?.name?.trim();
      created += await this.notifyAdminsOnce({
        type: ADMIN_NOTIFICATION_TYPES.omsCancelledLiveShipment,
        title: 'Cancelled order still shipping',
        body: `${name ? `${name}: ` : ''}order ${orderRef} was cancelled but its carrier shipment is still live.`,
        referenceType: 'oms_order',
        referenceId: row.omsOrderId,
      });
    }
    return created;
  }

  /** The live-shipment follow-up is done (handled at the carrier, or the cancel was undone). */
  async dismissCancelledLiveShipment(omsOrderId: string): Promise<void> {
    await this.dismissAdminOrderEventNotification('oms_order', omsOrderId, ADMIN_NOTIFICATION_TYPES.omsCancelledLiveShipment);
  }

  async dismissPendingAdminNotifications(
    referenceType: 'inbound_order' | 'outbound_order' | 'oms_order',
    referenceId: string,
  ): Promise<void> {
    const type =
      referenceType === 'inbound_order'
        ? ADMIN_NOTIFICATION_TYPES.inboundPendingApproval
        : referenceType === 'outbound_order'
          ? ADMIN_NOTIFICATION_TYPES.outboundPendingApproval
          : ADMIN_NOTIFICATION_TYPES.omsPendingApproval;
    await this.dismissAdminOrderEventNotification(referenceType, referenceId, type);
  }

  /** Dismiss unread admin notifications for a specific order and event type (approve/cancel/revert). */
  async dismissAdminOrderEventNotification(
    referenceType: 'inbound_order' | 'outbound_order' | 'oms_order',
    referenceId: string,
    type: string,
  ): Promise<void> {
    const rows = await this.prisma.notification.findMany({
      where: { referenceType, referenceId, type, isRead: false },
      select: { id: true, userId: true },
    });
    if (rows.length === 0) return;

    await this.prisma.notification.updateMany({
      where: { referenceType, referenceId, type, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });

    for (const row of rows) {
      if (row.userId) {
        this.realtime.emitNotificationDeleted(row.userId, row.id);
      }
    }
  }

  /**
   * Owner 2026-12-16: the client bell is about OMS orders and settlements. One notification per order and
   * step (out for delivery, delivered, failed attempt, returned), to the client company. Never throws
   * into the caller's flow (callers add .catch).
   */
  async notifyClientOmsStatus(orderId: string, kind: ClientOmsNotificationKind): Promise<void> {
    const order = await this.prisma.omsOrder.findUnique({
      where: { id: orderId },
      select: { companyId: true, orderNumber: true },
    });
    if (!order?.companyId) return;
    const ref = order.orderNumber || orderId.slice(0, 8);
    const text = CLIENT_OMS_NOTIFICATION_TEXT[kind];
    await this.createClientNotificationOnce({
      companyId: order.companyId,
      type: `client_oms_order_${kind}`,
      title: text.title,
      body: `Your order ${ref}${text.tail}`,
      referenceType: 'oms_order',
      referenceId: orderId,
    });
  }

  /** Notify client company users when the warehouse confirms their order. */
  async notifyClientOrderConfirmed(input: {
    companyId: string;
    orderType: 'inbound' | 'outbound';
    orderId: string;
    orderNumber: string;
  }): Promise<void> {
    const referenceType = input.orderType === 'inbound' ? 'inbound_order' : 'outbound_order';
    const type =
      input.orderType === 'inbound' ? 'inbound_order_confirmed' : 'outbound_order_confirmed';
    const label = input.orderType === 'inbound' ? 'Inbound' : 'Outbound';
    const ref = input.orderNumber || input.orderId.slice(0, 8);

    await this.createClientNotificationOnce({
      companyId: input.companyId,
      type,
      title: `${label} order confirmed`,
      body: `Your ${label.toLowerCase()} order ${ref} was confirmed by the warehouse.`,
      referenceType,
      referenceId: input.orderId,
    });
  }

  /** Notify client company when an inbound order is completed or outbound order is shipped. */
  async notifyClientOrderCompleted(input: {
    companyId: string;
    orderType: 'inbound' | 'outbound';
    orderId: string;
    orderNumber: string;
  }): Promise<void> {
    const referenceType = input.orderType === 'inbound' ? 'inbound_order' : 'outbound_order';
    const type =
      input.orderType === 'inbound' ? 'inbound_order_completed' : 'outbound_order_completed';
    const label = input.orderType === 'inbound' ? 'Inbound' : 'Outbound';
    const ref = input.orderNumber || input.orderId.slice(0, 8);
    const title =
      input.orderType === 'inbound' ? `${label} order completed` : `${label} order shipped`;
    const body =
      input.orderType === 'inbound'
        ? `Your inbound order ${ref} has been received and completed.`
        : `Your outbound order ${ref} has been shipped.`;

    await this.createClientNotificationOnce({
      companyId: input.companyId,
      type,
      title,
      body,
      referenceType,
      referenceId: input.orderId,
    });
  }

  private async createClientNotificationOnce(input: {
    companyId: string;
    type: string;
    title: string;
    body: string;
    referenceType: string;
    referenceId: string;
  }): Promise<void> {
    const existing = await this.prisma.notification.findFirst({
      where: {
        companyId: input.companyId,
        type: input.type,
        referenceType: input.referenceType,
        referenceId: input.referenceId,
      },
      select: { id: true },
    });
    if (existing) return;

    const created = await this.prisma.notification.create({
      data: {
        companyId: input.companyId,
        type: input.type,
        title: input.title,
        body: input.body,
        referenceType: input.referenceType,
        referenceId: input.referenceId,
        channel: NotificationChannel.in_app,
      },
    });
    this.realtime.emitNotificationCreated(notificationPayload(created), {
      companyId: input.companyId,
    });
  }

  private async emitRecentAdminNotifications(filter: {
    type: string;
    referenceType: string;
    referenceId: string;
  }): Promise<void> {
    const rows = await this.prisma.notification.findMany({
      where: {
        type: filter.type,
        referenceType: filter.referenceType,
        referenceId: filter.referenceId,
        userId: { not: null },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    for (const row of rows) {
      if (!row.userId) continue;
      this.realtime.emitNotificationCreated(notificationPayload(row), { userId: row.userId });
    }
  }
}
