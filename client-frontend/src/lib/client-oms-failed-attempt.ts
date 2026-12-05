/**
 * M1-01 (D-127): "With a failed attempt" is a sub-filter of Out for delivery, not a status.
 * The Out for delivery card uses the `shipped` key; the legacy `failed_delivery` value (an old link
 * or cached filter) opens Out for delivery with the sub-filter on.
 */
export function resolveOutForDeliveryFilter(
  status: string | null | undefined,
  failedAttempt: boolean | null | undefined,
): { status: string; failedAttempt: true | undefined } {
  const raw = (status ?? '').trim();
  if (raw === 'failed_delivery') return { status: 'shipped', failedAttempt: true };
  const isOutForDelivery = raw === 'shipped' || raw === 'out_for_delivery';
  return { status: raw, failedAttempt: isOutForDelivery && failedAttempt === true ? true : undefined };
}

/**
 * D-127: the staff comment on a failed attempt is internal. A movement entry made by staff
 * (`source: 'emdad'`) shows its label only; its notes are never rendered for a client.
 */
export function clientVisibleMovementNotes(event: {
  source?: 'carrier' | 'emdad';
  notes?: string | null;
  labelAr?: string | null;
  labelEn?: string | null;
}): string | null {
  if (event.source === 'emdad') return null;
  // M1-01b (D-127): an entry the API reduced to its EMDAD label shows the label only.
  if (event.labelAr || event.labelEn) return null;
  return event.notes ? event.notes : null;
}
