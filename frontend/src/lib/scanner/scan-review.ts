/**
 * M2-09 "scan first, confirm once": a scanned code is first only looked up. Each order found becomes
 * one entry of the review list (kept apart by order id, so the order QR and the tracking QR of the
 * same waybill are one entry). Nothing changes until the employee presses Apply.
 */
export type ReviewEntry<P> = {
  /** The order's id: the same order scanned twice, by any of its codes, is one entry. */
  id: string;
  /** What the employee reads on the waybill (the order number). */
  title: string;
  /** Current status, as shown to the employee. */
  from?: string;
  /** Already in the target status: listed, but not sent. */
  noChange?: boolean;
  payload: P;
};

/** `message`: the scan-list row (names the code). `detail`: the result screen's reason, which shows the
 *  code in its own chip, so it need not repeat it. */
export type LookupOutcome<P> = { ok: true; entry: ReviewEntry<P> } | { ok: false; message: string; detail?: string };

export type ApplyOutcome = { state: 'ok' } | { state: 'unchanged' } | { state: 'error'; message: string };

export function addToReview<P>(list: ReviewEntry<P>[], entry: ReviewEntry<P>): { list: ReviewEntry<P>[]; added: boolean } {
  if (list.some((e) => e.id === entry.id)) return { list, added: false };
  return { list: [...list, entry], added: true };
}

export function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message && error.message !== 'undefined' ? error.message : fallback;
}
