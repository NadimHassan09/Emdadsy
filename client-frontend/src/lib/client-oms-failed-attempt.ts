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
 * D-127: the staff comment on a failed attempt is internal. The API sends no notes and does not say who made an
 * entry (D-185); an entry with our label shows the label only.
 */
export function clientVisibleMovementNotes(event: {
  notes?: string | null;
  labelAr?: string | null;
  labelEn?: string | null;
}): string | null {
  if (event.labelAr || event.labelEn) return null;
  return event.notes ? event.notes : null;
}
