import { Prisma, UserRole, UserStatus } from '@prisma/client';

/**
 * Milestone 6, FIN-0209 (D-023, D-052): the per-order switch that stops carrier updates.
 *
 * While it is off, carrier webhooks and polls are still recorded on the order (staff see what was
 * missed) but never change the order, its outbound, its COD or its returns, and polling skips the
 * order. Missed events are not replayed when the switch is turned back on.
 *
 * Plain functions (no Nest DI) so the COD services can call them inside their own transaction
 * without a module cycle.
 */

type Db = Prisma.TransactionClient;

/** Roles that may stop or restart carrier updates and review flagged carrier events (Q-34). */
export const CARRIER_UPDATES_ROLES: readonly UserRole[] = [UserRole.super_admin, UserRole.wh_manager];

export function canRoleSwitchCarrierUpdates(role: string | null | undefined): boolean {
  return (CARRIER_UPDATES_ROLES as readonly string[]).includes(String(role ?? ''));
}

export const CARRIER_UPDATES_REASON_MIN = 3;
export const CARRIER_UPDATES_REASON_MAX = 500;

/** The system reason written when a COD becomes Available (D-023). */
export const COD_AVAILABLE_DISABLE_REASON = 'The COD became Available, so carrier updates stopped (D-023).';

/** COD statuses that keep carrier updates off: re-enabling is refused while the COD is in one (D-052). */
export const COD_STATUSES_BLOCKING_CARRIER_UPDATES = ['available', 'paid_out', 'settled'] as const;

/**
 * Turns carrier updates off for the order (no-op when already off). Returns true when it changed.
 * `actorId` null = the system did it.
 */
export async function disableCarrierUpdatesInTx(
  tx: Db,
  params: { omsOrderId: string; actorId: string | null; reason: string; automatic: boolean },
): Promise<boolean> {
  const res = await tx.omsOrder.updateMany({
    where: { id: params.omsOrderId, carrierUpdatesDisabledAt: null },
    data: {
      carrierUpdatesDisabledAt: new Date(),
      carrierUpdatesDisabledBy: params.actorId,
      carrierUpdatesDisabledReason: params.reason.slice(0, CARRIER_UPDATES_REASON_MAX),
      carrierUpdatesDisabledAuto: params.automatic,
    },
  });
  if (res.count === 0) return false;
  const order = await tx.omsOrder.findUnique({
    where: { id: params.omsOrderId },
    select: { companyId: true, createdBy: true },
  });
  if (order) {
    await tx.omsOrderEvent.create({
      data: {
        omsOrderId: params.omsOrderId,
        companyId: order.companyId,
        eventType: 'carrier.updates_disabled',
        createdBy: params.actorId ?? order.createdBy,
        payload: { reason: params.reason, automatic: params.automatic, actorId: params.actorId },
      },
    });
  }
  return true;
}

/** Staff who are told about flagged carrier events (same roles as the switch). */
export async function notifyCarrierEventFlag(
  db: Db,
  params: { omsOrderId: string; companyId: string; orderNumber: string; title: string; body: string },
): Promise<number> {
  const staff = await db.user.findMany({
    where: { status: UserStatus.active, role: { in: [...CARRIER_UPDATES_ROLES] } },
    select: { id: true },
  });
  if (staff.length === 0) return 0;
  await db.notification.createMany({
    data: staff.map((u) => ({
      userId: u.id,
      type: 'carrier_event_flagged',
      title: params.title,
      body: `${params.orderNumber}: ${params.body}`.slice(0, 1000),
      referenceType: 'oms_order',
      referenceId: params.omsOrderId,
    })),
  });
  return staff.length;
}
