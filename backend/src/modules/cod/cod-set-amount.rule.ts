import { BadRequestException } from '@nestjs/common';
import { CodRecordStatus, Prisma } from '@prisma/client';

import { canZeroCodAfterDelivery, COD_ZERO_ROLES } from './cod-zero-after-delivery.rule';

/**
 * D-146 (owner 2026-12-18): admins and warehouse staff change an order's COD at any time, down to 0,
 * until the COD is locked by a settlement (Issued or paid). Typical case: the buyer finds some units
 * broken; the order stays Delivered, its fees stay, and the COD drops by the broken units' price (0 when
 * everything is broken). Clients never type a COD of 0 (FIN-0013).
 */

/** Same people as D-142: owner, admins, warehouse staff, finance. */
export const COD_EDIT_ROLES = COD_ZERO_ROLES;

export function canEditCodAmount(role: string | null | undefined): boolean {
  return canZeroCodAfterDelivery(role);
}

export const COD_EDIT_FORBIDDEN_MESSAGE =
  'Only the owner, admins and warehouse staff can change the COD amount. / فقط المالك والمشرفون وموظفو المستودع يمكنهم تعديل مبلغ الدفع عند الاستلام.';

export const COD_SET_REASON_MESSAGE =
  'A reason is required to change the COD. / يجب ذكر سبب تعديل مبلغ الدفع عند الاستلام.';

/** Why a COD record's amount cannot be changed now (Issued settlement is checked in the transaction). */
export function codRecordAmountBlock(status: CodRecordStatus | string | null | undefined): string | null {
  if (status === CodRecordStatus.settled || status === CodRecordStatus.paid_out) {
    return 'The COD was already paid to the client in a settlement, so it cannot be changed. Correct it on the next settlement instead. / تم دفع هذا التحصيل للعميل في تسوية، لذا لا يمكن تعديله.';
  }
  if (status === CodRecordStatus.returned || status === CodRecordStatus.invalidated) {
    return 'This COD record is closed (returned or delivery reverted). / سجل التحصيل هذا مغلق (مرتجع أو أُلغي التسليم).';
  }
  return null;
}

/** Order statuses where the COD can no longer be changed (the order is dead or fully returned). */
export const COD_EDIT_CLOSED_ORDER_STATUSES: readonly string[] = ['cancelled', 'rejected', 'returned'];

export type BrokenUnitInput = { productId: string; quantity: number };
export type OrderLineFacts = {
  productId: string;
  requestedQuantity: Prisma.Decimal.Value;
  unitPrice?: Prisma.Decimal.Value | null;
  sku?: string | null;
};

/**
 * The COD to remove for broken units: each unit at its order-line price. Refuses unknown products,
 * quantities above what was ordered, lines without a price, and a list with nothing broken.
 */
export function brokenUnitsDeduction(lines: OrderLineFacts[], broken: BrokenUnitInput[]): Prisma.Decimal {
  const wanted = broken.filter((b) => Number(b.quantity) > 0);
  if (wanted.length === 0) {
    throw new BadRequestException('Enter how many units are broken. / أدخل عدد الوحدات التالفة.');
  }
  const seen = new Set<string>();
  let total = new Prisma.Decimal(0);
  for (const b of wanted) {
    if (seen.has(b.productId)) throw new BadRequestException('A product was given more than once.');
    seen.add(b.productId);
    const rows = lines.filter((l) => l.productId === b.productId);
    if (rows.length === 0) throw new BadRequestException('A broken product is not part of this order.');
    const ordered = rows.reduce((t, l) => t.add(l.requestedQuantity), new Prisma.Decimal(0));
    const qty = new Prisma.Decimal(b.quantity);
    if (qty.gt(ordered)) {
      throw new BadRequestException(
        `Broken units (${qty.toString()}) are more than the ordered quantity (${ordered.toString()}). / عدد الوحدات التالفة أكبر من الكمية المطلوبة.`,
      );
    }
    const priced = rows.find((l) => l.unitPrice != null);
    if (!priced) {
      throw new BadRequestException('This product has no price on the order, so its COD share is unknown. Type the new COD instead.');
    }
    total = total.add(new Prisma.Decimal(priced.unitPrice!).mul(qty));
  }
  return total;
}

/**
 * The new COD: the typed amount, or the current amount minus the broken units (never below 0).
 * Refused when it is negative or does not change anything.
 */
export function resolveNewCodAmount(input: {
  current: Prisma.Decimal;
  typed?: number | null;
  brokenDeduction?: Prisma.Decimal | null;
}): Prisma.Decimal {
  let next: Prisma.Decimal;
  if (input.brokenDeduction) {
    next = input.current.sub(input.brokenDeduction);
    if (next.lt(0)) next = new Prisma.Decimal(0);
  } else if (input.typed != null && Number.isFinite(Number(input.typed))) {
    next = new Prisma.Decimal(input.typed);
  } else {
    throw new BadRequestException('Enter the new COD amount. / أدخل مبلغ الدفع عند الاستلام الجديد.');
  }
  if (next.lt(0)) throw new BadRequestException('The COD cannot be below 0. / لا يمكن أن يكون المبلغ أقل من 0.');
  if (next.eq(input.current)) {
    throw new BadRequestException('The new COD is the same as the current one. / المبلغ الجديد مطابق للمبلغ الحالي.');
  }
  return next;
}
