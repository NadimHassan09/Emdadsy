/**
 * Milestone 6, FIN-0206 (D-054): Babel `POST /deleteShipment` ("Cancels a shipment created by the
 * authenticated reseller"). Babel documents no cancel webhook and does not say when a delete is
 * allowed; we only call it from the pre-dispatch cancel (the order has not left the warehouse).
 * After a delete, tracking answers "Shipment not found": with this marker that answer is classified
 * pre-handover (we deleted it), without it the answer is ambiguous and flagged.
 */

export type BabelDeleteResponse = { status?: string; errorMessage?: string } | null | undefined;

/** True when Babel confirmed the delete. */
export function babelDeleteSucceeded(res: BabelDeleteResponse): boolean {
  return String(res?.status ?? '').toLowerCase() === 'success';
}

/** The shipment's stored meta says we deleted it at the carrier ourselves. */
export function isDeletedByUsMeta(meta: unknown): boolean {
  if (!meta || typeof meta !== 'object') return false;
  const cancelResult = (meta as Record<string, unknown>).cancelResult;
  return !!cancelResult && typeof cancelResult === 'object' && (cancelResult as Record<string, unknown>).deletedAtCarrier === true;
}
