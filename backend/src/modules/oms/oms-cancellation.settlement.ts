/**
 * FIN-0216 / D-094: an order whose COD or fees are on a Draft or Issued settlement cannot be
 * cancelled until the admin removes its lines (D-011 by analogy); on a Settled settlement never
 * (a settled COD is also locked, D-010, so `invalidateCodInTx` refuses it).
 *
 * Milestone 10 owns settlements and their lines. Until its tables exist this check allows the cancel;
 * Milestone 10 fills in the body (for example with `openSettlementForCod` and a settlement line
 * lookup by `sourceType: 'oms_order', sourceId`), keeping this name and signature.
 */
import { Prisma } from '@prisma/client';

export async function assertOrderMayBeCancelledForSettlement(
  _tx: Prisma.TransactionClient,
  _omsOrderId: string,
): Promise<void> {
  // Milestone 10 hook: no settlement tables yet.
}
