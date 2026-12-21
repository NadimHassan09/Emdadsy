/**
 * P-009 (client 2026-12-19): an order marked "Return pending receipt" goes back to Out for delivery
 * when the customer changes their mind while the parcel is still with the carrier. Offered only before
 * the return is received in our warehouse (a received return uses the rollback instead).
 */
export function canResumeDelivery(status: string | null | undefined): boolean {
  return status === 'return_pending_receipt';
}
