import { BadRequestException } from '@nestjs/common';

/**
 * Which COD status changes are allowed, and from where.
 * - COD page (and scan): pending <-> available only; available needs a delivered order.
 * - Paid out is set and undone only by settling / reversing a settlement.
 * - Returned is set only by the return flow.
 * - A COD held by a settlement cannot change from the COD page; the error names the settlement.
 */
export type CodChangeInput = {
  from: string;
  to: string;
  orderStatus: string | null;
  heldBySettlement: string | null;
  via: 'cod_page' | 'settlement';
};

export function assertCodStatusChange(input: CodChangeInput): void {
  if (input.via === 'settlement') return;
  if (input.heldBySettlement) {
    throw new BadRequestException(
      `This COD is in settlement ${input.heldBySettlement}. Change it there: remove the order from the draft, or cancel or reverse the settlement.`,
    );
  }
  if (input.from === 'paid_out') {
    throw new BadRequestException('Paid out is set only by a settlement. To undo it, reverse that settlement.');
  }
  if (input.to === 'paid_out') {
    throw new BadRequestException('COD is paid out only by settling a settlement, not from the COD page.');
  }
  if (input.to === 'returned' || input.from === 'returned') {
    throw new BadRequestException('Returned COD is set by the return flow, not from the COD page.');
  }
  if (input.to === 'available' && input.orderStatus !== 'delivered') {
    throw new BadRequestException(
      `COD can be marked available only for a delivered order (this order is ${input.orderStatus ?? 'unknown'}).`,
    );
  }
}
