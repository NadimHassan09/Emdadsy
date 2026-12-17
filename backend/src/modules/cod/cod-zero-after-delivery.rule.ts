import { CodRecordStatus, UserRole } from '@prisma/client';
import { Prisma } from '@prisma/client';

/**
 * D-142 (owner 2026-12-17): a delivered order whose product turned out broken is not returned (a return
 * puts stock back and, by a future policy, halves the shipping fee). Staff set its COD to 0 instead: the
 * buyer gets the money back, the client still pays the shipping fee. Only this action reaches 0; every
 * other COD correction stays above 0 (D-027), and clients never create or type a COD of 0.
 */

/** Owner, admins, warehouse staff and finance. Never client or read-only roles. */
export const COD_ZERO_ROLES: readonly UserRole[] = [
  UserRole.super_admin,
  UserRole.wh_manager,
  UserRole.wh_operator,
  UserRole.finance,
];

export function canZeroCodAfterDelivery(role: string | null | undefined): boolean {
  return !!role && (COD_ZERO_ROLES as readonly string[]).includes(role);
}

export const COD_ZERO_REASON_MESSAGE =
  'A reason is required to set the COD to 0. / يجب ذكر سبب تصفير مبلغ الدفع عند الاستلام.';

export type CodZeroFacts = {
  orderStatus: string;
  paymentMethod: string | null | undefined;
  codStatus: CodRecordStatus | string | null | undefined;
  currentAmount: Prisma.Decimal | string | number | null | undefined;
};

/** Why the COD cannot be set to 0 now, or null when it can. */
export function codZeroAfterDeliveryBlock(f: CodZeroFacts): string | null {
  if (f.paymentMethod !== 'COD') return 'Only a COD order has a COD to set to 0.';
  if (f.orderStatus !== 'delivered') {
    return 'The COD can be set to 0 only on a delivered order. Use the return flow for an order that was not delivered.';
  }
  if (!f.codStatus) return 'This order has no COD record yet.';
  if (f.codStatus === CodRecordStatus.settled || f.codStatus === CodRecordStatus.paid_out) {
    return 'The COD was already paid to the client. Correct it on the next settlement instead.';
  }
  if (f.codStatus === CodRecordStatus.returned || f.codStatus === CodRecordStatus.invalidated) {
    return 'This COD record is closed (returned or delivery reverted).';
  }
  if (f.codStatus !== CodRecordStatus.pending && f.codStatus !== CodRecordStatus.available) {
    return 'The COD cannot be set to 0 in its current state.';
  }
  if (f.currentAmount == null || new Prisma.Decimal(f.currentAmount).lte(0)) return 'The COD is already 0.';
  return null;
}
