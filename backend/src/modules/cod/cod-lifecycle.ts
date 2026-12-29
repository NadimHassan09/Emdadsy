import { legacyLedgerLive } from '../../common/finance/go-live-switch';
import { CodRecordStatus, OmsCodStatus, Prisma, UserStatus } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { FINANCE_LEVEL_ROLES } from '../../common/auth/finance-level.guard';
import { FINANCE_AUDIT_ACTIONS, recordFinanceAudit } from '../../common/finance/finance-audit';
import { isSyrianPound } from '../../common/money/currency';

/**
 * Milestone 4: one place for every COD lifecycle change, written inside the caller's transaction so
 * the order change and the COD change are saved together or not at all (FIN-0046).
 *
 * - FIN-0044 / D-002: a COD record is never deleted. A delivery revert (or a return rolled back to
 *   before delivery) marks it `invalidated`; a later delivery reactivates the same record as Pending.
 * - FIN-0048: a reverted return adjustment is kept and cancelled by a linked counter-entry.
 * - FIN-0051 / D-001: `CodRecord.status` is the one COD status; the order's legacy `codStatus` is
 *   always derived from it by `legacyOrderCodStatus`.
 * - Every status change writes a `cod.status_changed` history event (FIN-0054).
 */
export type CodActor = Pick<AuthPrincipal, 'id' | 'email' | 'role'>;

/** FIN-0051: the order's legacy COD field, derived from the COD record (never set on its own). */
export function legacyOrderCodStatus(status: CodRecordStatus | null | undefined): OmsCodStatus | null {
  switch (status) {
    case CodRecordStatus.pending:
      return OmsCodStatus.pending;
    case CodRecordStatus.available:
      return OmsCodStatus.collected;
    case CodRecordStatus.paid_out:
      return OmsCodStatus.remitted;
    case CodRecordStatus.settled:
      return OmsCodStatus.settled;
    default:
      // returned, invalidated, or no record: the order has no active COD.
      return null;
  }
}

/** FIN-0054: statuses that count in COD totals (an invalidated or returned COD never does). */
export const COD_ACTIVE_STATUSES: CodRecordStatus[] = [
  CodRecordStatus.pending,
  CodRecordStatus.available,
  CodRecordStatus.paid_out,
  CodRecordStatus.settled,
];

/** Statuses no lifecycle step may change (legacy paid out, and settled under D-010). */
const LOCKED: CodRecordStatus[] = [CodRecordStatus.paid_out, CodRecordStatus.settled];

export class CodLockedError extends Error {
  constructor(status: CodRecordStatus) {
    super(
      status === CodRecordStatus.settled
        ? 'This COD is settled and cannot change.'
        : 'This COD was paid out before settlements and cannot change.',
    );
  }
}

/**
 * M1-02 / D-126 (same pattern as D-011): an Available COD means the cash was received, so "Revert
 * delivery" is refused until staff move the COD back to Pending. No override, for any role.
 */
export const DELIVERY_REVERT_COD_AVAILABLE_MESSAGE =
  'The COD of this order is Available (cash received). Move the COD back to Pending first, then revert the delivery.';

/** M1-02: why a delivery revert is refused because of the order's COD, or null when it may go ahead. */
export function deliveryRevertCodBlock(status: CodRecordStatus | null | undefined): string | null {
  if (status === CodRecordStatus.available) return DELIVERY_REVERT_COD_AVAILABLE_MESSAGE;
  if (status && LOCKED.includes(status)) return new CodLockedError(status).message;
  return null;
}

type Tx = Prisma.TransactionClient;

async function statusEvent(
  tx: Tx,
  rec: { id: string; omsOrderId: string; companyId: string },
  from: CodRecordStatus,
  to: CodRecordStatus,
  actor: CodActor,
  reason: string,
) {
  await tx.omsOrderEvent.create({
    data: {
      omsOrderId: rec.omsOrderId,
      companyId: rec.companyId,
      eventType: 'cod.status_changed',
      createdBy: actor.id,
      payload: { from, to, codRecordId: rec.id, reason },
    },
  });
}

/** Part of a weighed line can come out uneven; a lira COD stays whole. */
const wholeInLira = (amount: Prisma.Decimal, currency: string) =>
  currency === 'SYP_NEW' ? amount.toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP) : amount;

/** The old client ledger still mirrors pending COD until it is retired (D-001, Milestone 13). */
function ledgerAmount(rec: { accountAmount: Prisma.Decimal | null; currency: string; originalAmount: Prisma.Decimal }) {
  return rec.accountAmount ?? (isSyrianPound(rec.currency) ? new Prisma.Decimal(0) : rec.originalAmount);
}

/**
 * FIN-0044: invalidates the order's COD (no-op when there is none or it is already invalidated).
 * Refuses a paid out or settled COD.
 */
export async function invalidateCodInTx(
  tx: Tx,
  params: { omsOrderId: string; actor: CodActor; reason: string },
): Promise<{ codRecordId: string; from: CodRecordStatus } | null> {
  const rec = await tx.codRecord.findUnique({ where: { omsOrderId: params.omsOrderId } });
  if (!rec || rec.status === CodRecordStatus.invalidated) return null;
  if (LOCKED.includes(rec.status)) throw new CodLockedError(rec.status);
  const now = new Date();
  await tx.codRecord.update({
    where: { id: rec.id },
    data: {
      status: CodRecordStatus.invalidated,
      invalidatedAt: now,
      invalidatedBy: params.actor.id,
      invalidationReason: params.reason,
      availableAt: null,
    },
  });
  if (rec.status === CodRecordStatus.pending && legacyLedgerLive()) {
    await tx.clientFinancialAccount.updateMany({
      where: { companyId: rec.companyId },
      data: { pendingBalance: { decrement: ledgerAmount(rec) } },
    });
  }
  await tx.omsOrder.update({
    where: { id: rec.omsOrderId },
    data: { codStatus: legacyOrderCodStatus(CodRecordStatus.invalidated), codCollectedAt: null, codRemittedAt: null },
  });
  await statusEvent(tx, rec, rec.status, CodRecordStatus.invalidated, params.actor, params.reason);
  await recordFinanceAudit(tx, params.actor, {
    action: FINANCE_AUDIT_ACTIONS.COD_STATUS_CHANGED,
    resourceType: 'cod_record',
    resourceId: rec.id,
    companyId: rec.companyId,
    reason: params.reason,
    before: { status: rec.status },
    after: { status: CodRecordStatus.invalidated },
  });
  return { codRecordId: rec.id, from: rec.status };
}

/** FIN-0044: a later delivery reactivates the same record as Pending, keeping its history. */
export async function reactivateCodInTx(
  tx: Tx,
  params: { omsOrderId: string; actor: CodActor; reason: string },
): Promise<{ codRecordId: string } | null> {
  const rec = await tx.codRecord.findUnique({ where: { omsOrderId: params.omsOrderId } });
  if (!rec || rec.status !== CodRecordStatus.invalidated) return null;
  await tx.codRecord.update({
    where: { id: rec.id },
    data: { status: CodRecordStatus.pending, availableAt: null },
  });
  if (legacyLedgerLive()) {
    await tx.clientFinancialAccount.updateMany({
      where: { companyId: rec.companyId },
      data: { pendingBalance: { increment: ledgerAmount(rec) } },
    });
  }
  await tx.omsOrder.update({
    where: { id: rec.omsOrderId },
    data: { codStatus: legacyOrderCodStatus(CodRecordStatus.pending), codGenerationStatus: 'ok', codGenerationError: null },
  });
  await statusEvent(tx, rec, CodRecordStatus.invalidated, CodRecordStatus.pending, params.actor, params.reason);
  await recordFinanceAudit(tx, params.actor, {
    action: FINANCE_AUDIT_ACTIONS.COD_STATUS_CHANGED,
    resourceType: 'cod_record',
    resourceId: rec.id,
    companyId: rec.companyId,
    reason: params.reason,
    before: { status: CodRecordStatus.invalidated },
    after: { status: CodRecordStatus.pending },
  });
  return { codRecordId: rec.id };
}

/** FIN-0046: the order is fully returned, so its COD is `returned` (excluded from totals). */
export async function markCodReturnedInTx(
  tx: Tx,
  params: { omsOrderId: string; actor: CodActor; reason: string },
): Promise<{ codRecordId: string } | null> {
  const rec = await tx.codRecord.findUnique({ where: { omsOrderId: params.omsOrderId } });
  if (!rec || rec.status === CodRecordStatus.returned || rec.status === CodRecordStatus.invalidated) return null;
  if (LOCKED.includes(rec.status)) throw new CodLockedError(rec.status);
  await tx.codRecord.update({
    where: { id: rec.id },
    data: { status: CodRecordStatus.returned, availableAt: null, paidOutAt: null },
  });
  await tx.omsOrder.update({
    where: { id: rec.omsOrderId },
    data: { codStatus: legacyOrderCodStatus(CodRecordStatus.returned), codCollectedAt: null, codRemittedAt: null },
  });
  await statusEvent(tx, rec, rec.status, CodRecordStatus.returned, params.actor, params.reason);
  return { codRecordId: rec.id };
}

/**
 * FIN-0046 / FIN-0050: a completed return lowers the COD by the value of the returned lines
 * (idempotent per return). A COD order without a COD record is an error, never ignored.
 */
export async function applyReturnAdjustmentInTx(
  tx: Tx,
  params: { omsReturnId: string; omsOrderId: string; amount: Prisma.Decimal; reason?: string | null; actor: CodActor },
): Promise<{ codRecordId: string; created: boolean } | null> {
  const existing = await tx.codAdjustment.findUnique({ where: { omsReturnId: params.omsReturnId } });
  if (existing) return { codRecordId: existing.codRecordId, created: false };
  if (params.amount.isZero()) return null;
  const rec = await tx.codRecord.findUnique({ where: { omsOrderId: params.omsOrderId } });
  if (!rec) {
    const order = await tx.omsOrder.findUnique({ where: { id: params.omsOrderId }, select: { paymentMethod: true } });
    if (order?.paymentMethod !== 'COD') return null;
    throw new Error('This COD order has no COD record, so the return cannot lower it. Generate the COD first.');
  }
  if (LOCKED.includes(rec.status)) throw new CodLockedError(rec.status);
  const signed = wholeInLira(params.amount.isPositive() ? params.amount.negated() : params.amount, rec.currency);
  await tx.codAdjustment.create({
    data: {
      codRecordId: rec.id,
      omsReturnId: params.omsReturnId,
      amount: signed,
      reason: params.reason?.trim() || 'OMS return completed',
      createdBy: params.actor.id,
    },
  });
  await tx.omsOrderEvent.create({
    data: {
      omsOrderId: rec.omsOrderId,
      companyId: rec.companyId,
      eventType: 'cod.adjustment_created',
      createdBy: params.actor.id,
      payload: { omsReturnId: params.omsReturnId, amount: signed.toString() },
    },
  });
  return { codRecordId: rec.id, created: true };
}

/**
 * FIN-0048: a return is rolled back. Its COD adjustment stays and is cancelled by a linked
 * counter-entry; the order goes back before delivery, so the COD is invalidated (a later delivery
 * reactivates it).
 */
export async function rollBackReturnCodInTx(
  tx: Tx,
  params: { omsReturnId: string; omsOrderId: string; actor: CodActor; reason: string },
): Promise<void> {
  const adj = await tx.codAdjustment.findUnique({
    where: { omsReturnId: params.omsReturnId },
    include: { reversedBy: true },
  });
  if (adj && !adj.reversedBy) {
    const rec = await tx.codRecord.findUniqueOrThrow({ where: { id: adj.codRecordId } });
    if (LOCKED.includes(rec.status)) throw new CodLockedError(rec.status);
    await tx.codAdjustment.create({
      data: {
        codRecordId: adj.codRecordId,
        amount: adj.amount.negated(),
        reason: params.reason,
        createdBy: params.actor.id,
        reversesAdjustmentId: adj.id,
      },
    });
    await tx.omsOrderEvent.create({
      data: {
        omsOrderId: params.omsOrderId,
        companyId: rec.companyId,
        eventType: 'cod.adjustment_reversed',
        createdBy: params.actor.id,
        payload: { omsReturnId: params.omsReturnId, adjustmentId: adj.id, amount: adj.amount.negated().toString() },
      },
    });
  }
  const rec = await tx.codRecord.findUnique({ where: { omsOrderId: params.omsOrderId } });
  if (rec?.status === CodRecordStatus.returned) {
    // A returned COD left the ledger already; record the move to invalidated without a ledger change.
    await tx.codRecord.update({
      where: { id: rec.id },
      data: { status: CodRecordStatus.invalidated, invalidatedAt: new Date(), invalidatedBy: params.actor.id, invalidationReason: params.reason },
    });
    await tx.omsOrder.update({ where: { id: rec.omsOrderId }, data: { codStatus: null } });
    await statusEvent(tx, rec, CodRecordStatus.returned, CodRecordStatus.invalidated, params.actor, params.reason);
    return;
  }
  await invalidateCodInTx(tx, params);
}

/**
 * FIN-0050: does this return (with the earlier completed ones) bring back every ordered unit?
 * Only then is the order fully returned; otherwise it stays delivered and the COD is lowered.
 */
export function returnCoversWholeOrder(
  orderLines: ReadonlyArray<{ productId: string; requestedQuantity: Prisma.Decimal | number | string }>,
  returnedLines: ReadonlyArray<{ productId: string; quantity: Prisma.Decimal | number | string }>,
): boolean {
  const returned = new Map<string, Prisma.Decimal>();
  for (const l of returnedLines) {
    returned.set(l.productId, (returned.get(l.productId) ?? new Prisma.Decimal(0)).add(l.quantity));
  }
  return orderLines.every((ol) =>
    (returned.get(ol.productId) ?? new Prisma.Decimal(0)).greaterThanOrEqualTo(ol.requestedQuantity),
  );
}

/** FIN-0050: value of the returned lines (line total, else unit price x quantity). */
export function returnLinesValue(
  lines: ReadonlyArray<{ quantity: Prisma.Decimal; unitPrice: Prisma.Decimal | null; lineTotal: Prisma.Decimal | null }>,
): Prisma.Decimal {
  return lines.reduce((sum, l) => {
    if (l.lineTotal != null) return sum.add(l.lineTotal);
    if (l.unitPrice != null) return sum.add(l.unitPrice.mul(l.quantity));
    return sum;
  }, new Prisma.Decimal(0));
}

/** FIN-0042: COD generation failed: the reason is stored and finance writers are notified. */
export async function recordCodGenerationFailure(
  db: Tx,
  order: { id: string; companyId: string; orderNumber: string },
  reason: string,
): Promise<void> {
  await db.omsOrder.update({
    where: { id: order.id },
    data: { codGenerationStatus: 'failed', codGenerationError: reason.slice(0, 500) },
  });
  const staff = await db.user.findMany({
    where: { status: UserStatus.active, role: { in: [...FINANCE_LEVEL_ROLES.write] } },
    select: { id: true },
  });
  if (staff.length) {
    await db.notification.createMany({
      data: staff.map((u) => ({
        userId: u.id,
        type: 'cod_generation_failed',
        title: 'COD not created',
        body: `${order.orderNumber}: ${reason} Fix it, then use Retry COD on the order.`,
        referenceType: 'oms_order',
        referenceId: order.id,
      })),
    });
  }
}
