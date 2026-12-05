/**
 * M1-01 (D-127): a failed attempt is recorded on an Out for delivery order; it never changes the
 * status. Raw OMS statuses that count as Out for delivery (the legacy values are shown the same).
 */
const OUT_FOR_DELIVERY_RAW_STATUSES = new Set(['out_for_delivery', 'shipped', 'failed_delivery']);

/** The optional staff comment, at most this many characters (must match the backend DTO). */
export const FAILED_ATTEMPT_COMMENT_MAX = 500;

/** Record failed attempt is offered only while the order is Out for delivery. */
export function canRecordFailedAttempt(status: string | null | undefined): boolean {
  return !!status && OUT_FOR_DELIVERY_RAW_STATUSES.has(status);
}

/** Request body: `{ comment }` (trimmed) when typed, `{}` when empty. */
export function failedAttemptBody(comment: string | null | undefined): { comment?: string } {
  const trimmed = (comment ?? '').trim().slice(0, FAILED_ATTEMPT_COMMENT_MAX);
  return trimmed ? { comment: trimmed } : {};
}
