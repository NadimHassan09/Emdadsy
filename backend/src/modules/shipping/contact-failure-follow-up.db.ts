import { Prisma, UserStatus } from '@prisma/client';

import { OUT_FOR_DELIVERY_STATUSES } from '../oms/oms-failed-attempt-filter';
import { CARRIER_UPDATES_ROLES } from './carrier-updates-switch';
import {
  FOLLOW_UP_THRESHOLD_POLICY_KEY,
  countContactFailures,
  parseFollowUpThreshold,
} from './contact-failure-follow-up';
import { notificationPayload } from '../realtime/realtime-activity.payload';
import { ACTIVE_CARRIER_SHIPMENT_WHERE } from './shipping-lifecycle.util';
import { REMOVED_MOVEMENT_ROW_STATUS } from './movement-entries';

type Db = Prisma.TransactionClient;

/** Notification type of a "needs follow-up" flag (super_admin and wh_manager, the D-051 audience). */
export const FOLLOW_UP_NOTIFICATION_TYPE = 'oms_follow_up_needed';
export const FOLLOW_UP_FLAGGED_EVENT = 'order.follow_up_flagged';
export const FOLLOW_UP_CLEARED_EVENT = 'order.follow_up_cleared';

export type FollowUpEvaluation = {
  flagged: boolean;
  cleared: boolean;
  count: number;
  threshold: number;
};

/** The threshold N (FinancialPolicy key, default 3). */
export async function readFollowUpThreshold(db: Db): Promise<number> {
  const row = await db.financialPolicy.findUnique({
    where: { key: FOLLOW_UP_THRESHOLD_POLICY_KEY },
    select: { value: true },
  });
  return parseFollowUpThreshold(row?.value);
}

/**
 * M1-03 (D-128, D-135): re-counts the contact failures of an Out for delivery order's active shipment.
 * At N it opens one "needs follow-up" flag and notifies staff; a postponement after the flag clears it.
 * It never writes the order (status, COD or anything else). Safe to call after every movement entry.
 */
export async function evaluateContactFailureFollowUp(
  db: Db,
  omsOrderId: string,
  options: { afterRemoval?: boolean } = {},
): Promise<FollowUpEvaluation> {
  const none: FollowUpEvaluation = { flagged: false, cleared: false, count: 0, threshold: 0 };
  const order = await db.omsOrder.findUnique({
    where: { id: omsOrderId },
    select: { id: true, companyId: true, status: true, orderNumber: true, outboundOrderId: true },
  });
  if (!order || !OUT_FOR_DELIVERY_STATUSES.includes(order.status)) return none;

  const shipment = order.outboundOrderId
    ? await db.carrierShipment.findFirst({
        where: { outboundOrderId: order.outboundOrderId, ...ACTIVE_CARRIER_SHIPMENT_WHERE },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      })
    : null;

  const rows = await db.carrierShipmentEvent.findMany({
    // Owner 2026-12-11: an entry staff removed (added by mistake) is not a contact failure.
    where: { omsOrderId: order.id, carrierShipmentId: shipment?.id ?? null, status: { not: REMOVED_MOVEMENT_ROW_STATUS } },
    select: {
      id: true,
      isCarrierEvent: true,
      eventType: true,
      normalizedStatus: true,
      originalCarrierStatus: true,
      eventDescription: true,
      notes: true,
      providerCode: true,
      externalEventId: true,
      payloadHash: true,
      classification: true,
      createdAt: true,
    },
  });

  const open = await db.omsOrderFollowUpFlag.findFirst({ where: { omsOrderId: order.id, clearedAt: null } });
  const lastCleared = await db.omsOrderFollowUpFlag.findFirst({
    where: { omsOrderId: order.id, clearedAt: { not: null } },
    orderBy: { clearedAt: 'desc' },
    select: { clearedAt: true },
  });
  const threshold = await readFollowUpThreshold(db);
  const { count, lastPostponedAt } = countContactFailures(rows, lastCleared?.clearedAt ?? null);

  if (open) {
    // Owner 2026-12-11: removing a mistaken entry can bring the count back under N: the flag goes.
    if (options.afterRemoval && count < threshold) {
      const done = await db.omsOrderFollowUpFlag.updateMany({
        where: { id: open.id, clearedAt: null },
        data: { clearedAt: new Date(), clearReason: 'entry_removed' },
      });
      if (done.count > 0) {
        await db.omsOrderEvent.create({
          data: {
            omsOrderId: order.id,
            companyId: order.companyId,
            eventType: FOLLOW_UP_CLEARED_EVENT,
            payload: { reason: 'entry_removed', flagId: open.id } as Prisma.InputJsonValue,
          },
        });
        return { flagged: false, cleared: true, count, threshold };
      }
    }
    // "Postponed by agreement" after the flag clears it.
    if (lastPostponedAt && lastPostponedAt.getTime() > open.flaggedAt.getTime()) {
      const done = await db.omsOrderFollowUpFlag.updateMany({
        where: { id: open.id, clearedAt: null },
        data: { clearedAt: new Date(), clearReason: 'postponed' },
      });
      if (done.count > 0) {
        await db.omsOrderEvent.create({
          data: {
            omsOrderId: order.id,
            companyId: order.companyId,
            eventType: FOLLOW_UP_CLEARED_EVENT,
            payload: { reason: 'postponed', flagId: open.id } as Prisma.InputJsonValue,
          },
        });
        return { flagged: false, cleared: true, count, threshold };
      }
    }
    return { flagged: false, cleared: false, count, threshold };
  }

  if (count < threshold) return { flagged: false, cleared: false, count, threshold };

  let flag;
  try {
    flag = await db.omsOrderFollowUpFlag.create({
      data: {
        omsOrderId: order.id,
        companyId: order.companyId,
        carrierShipmentId: shipment?.id ?? null,
        failureCount: count,
        threshold,
      },
    });
  } catch (err) {
    // Another evaluation opened the flag first (partial unique index): nothing more to do.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return { flagged: false, cleared: false, count, threshold };
    }
    throw err;
  }

  await db.omsOrderEvent.create({
    data: {
      omsOrderId: order.id,
      companyId: order.companyId,
      eventType: FOLLOW_UP_FLAGGED_EVENT,
      payload: { flagId: flag.id, failureCount: count, threshold } as Prisma.InputJsonValue,
    },
  });

  const staff = await db.user.findMany({
    where: { status: UserStatus.active, role: { in: [...CARRIER_UPDATES_ROLES] } },
    select: { id: true },
  });
  if (staff.length > 0) {
    await db.notification.createMany({
      data: staff.map((u) => ({
        userId: u.id,
        type: FOLLOW_UP_NOTIFICATION_TYPE,
        title: 'Order needs follow-up',
        body: `${order.orderNumber}: ${count} contact failures with the customer (no answer or phone off). The status was not changed. Call the customer, then record the outcome or click "Mark followed up".`.slice(0, 1000),
        referenceType: 'oms_order',
        referenceId: order.id,
      })),
    });
  }
  return { flagged: true, cleared: false, count, threshold };
}

/** Staff clear the open flag ("Mark followed up"). Audited on the flag row and in the order events. */
export async function markOrderFollowedUp(
  db: Db,
  params: { omsOrderId: string; companyId: string; actorId: string; actorEmail?: string | null; note?: string | null },
): Promise<{ cleared: boolean }> {
  const open = await db.omsOrderFollowUpFlag.findFirst({ where: { omsOrderId: params.omsOrderId, clearedAt: null } });
  if (!open) return { cleared: false };
  const note = params.note?.trim().slice(0, 500) || null;
  const done = await db.omsOrderFollowUpFlag.updateMany({
    where: { id: open.id, clearedAt: null },
    data: { clearedAt: new Date(), clearedBy: params.actorId, clearReason: 'followed_up', clearNote: note },
  });
  if (done.count === 0) return { cleared: false };
  await db.omsOrderEvent.create({
    data: {
      omsOrderId: params.omsOrderId,
      companyId: params.companyId,
      eventType: FOLLOW_UP_CLEARED_EVENT,
      createdBy: params.actorId,
      payload: {
        reason: 'followed_up',
        flagId: open.id,
        note,
        actor: { id: params.actorId, email: params.actorEmail ?? null },
      } as Prisma.InputJsonValue,
    },
  });
  return { cleared: true };
}

/**
 * M1-03 (D-135): after the transaction that opened a flag has committed, push its notifications to each
 * recipient's bell (the same realtime "notification.created" event the other notifiers send).
 */
export async function pushFollowUpNotifications(
  db: Db,
  realtime: { emitNotificationCreated(n: Record<string, unknown>, t: { userId?: string | null }): void },
  omsOrderId: string,
): Promise<number> {
  const flag = await db.omsOrderFollowUpFlag.findFirst({
    where: { omsOrderId, clearedAt: null },
    select: { flaggedAt: true },
  });
  if (!flag) return 0;
  const rows = await db.notification.findMany({
    where: {
      type: FOLLOW_UP_NOTIFICATION_TYPE,
      referenceType: 'oms_order',
      referenceId: omsOrderId,
      createdAt: { gte: flag.flaggedAt },
    },
  });
  for (const row of rows) realtime.emitNotificationCreated(notificationPayload(row), { userId: row.userId });
  return rows.length;
}
