/**
 * M1-01b (D-127.5): the client sees the EMDAD movement label only: never the carrier's own wording, a
 * staff comment, a location, a carrier code or name. The API already reduces each entry to its label;
 * these helpers pick the language and keep older payloads safe.
 */
export type ClientMovementLabelFields = {
  title?: string | null;
  labelAr?: string | null;
  labelEn?: string | null;
};

/** The label in the portal language; falls back to the API's `title` (which holds the Arabic label). */
export function clientMovementTitle(event: ClientMovementLabelFields, isArabic: boolean): string {
  const picked = isArabic ? event.labelAr : event.labelEn;
  return picked || event.labelAr || event.labelEn || event.title || '';
}

/** True for an entry the API reduced to a label (nothing else of it may be shown). */
export function isLabelOnlyMovement(event: ClientMovementLabelFields): boolean {
  return Boolean(event.labelAr || event.labelEn);
}

/**
 * Text of a movement-related order event in the client timeline, or null to use the default text.
 * A staff movement entry shows its label; a carrier tracking event shows a neutral "Shipment update".
 */
export function clientTimelineMovementText(
  ev: { eventType: string; payload?: Record<string, unknown> | null },
  isArabic: boolean,
): string | null {
  if (ev.eventType === 'order.movement_entry') {
    const p = ev.payload ?? {};
    const picked = isArabic ? p.labelAr : p.labelEn;
    const text = picked ?? p.labelAr ?? p.labelEn;
    return typeof text === 'string' && text ? text : isArabic ? 'تحديث على الشحنة' : 'Shipment update';
  }
  if (ev.eventType.startsWith('carrier.')) return isArabic ? 'تحديث على الشحنة' : 'Shipment update';
  return null;
}
