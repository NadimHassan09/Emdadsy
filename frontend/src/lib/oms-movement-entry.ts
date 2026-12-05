/**
 * M1-01b (D-127): a staff entry in the shipment-movement log. It never changes the order status.
 * The label list comes from the API (`staffLabels`); the comment is optional, internal, at most 500
 * characters (must match the backend DTO).
 */
import type { OmsShipmentMovementEvent } from '../api/oms';

export const MOVEMENT_ENTRY_COMMENT_MAX = 500;

/** Request body: `{ labelKey }` plus the trimmed comment when one was typed. */
export function movementEntryBody(
  labelKey: string,
  comment: string | null | undefined,
): { labelKey: string; comment?: string } {
  const trimmed = (comment ?? '').trim().slice(0, MOVEMENT_ENTRY_COMMENT_MAX);
  return trimmed ? { labelKey, comment: trimmed } : { labelKey };
}

/** The EMDAD label of an entry in the page language; falls back to the carrier's own title for old payloads. */
export function movementEventLabel(event: OmsShipmentMovementEvent, isArabic: boolean): string {
  return (isArabic ? event.labelAr : event.labelEn) || event.labelAr || event.labelEn || event.title;
}

/** Where an entry came from, for the small source tag. */
export function movementSourceLabel(event: OmsShipmentMovementEvent, isArabic: boolean): string {
  const kind = event.sourceKind ?? (event.source === 'emdad' ? 'staff' : 'carrier');
  if (kind === 'staff') return isArabic ? 'موظف' : 'Staff';
  if (kind === 'catchup') return isArabic ? 'مزامنة تعويضية' : 'Catch-up sync';
  return isArabic ? 'شركة الشحن' : 'Carrier';
}

/**
 * The carrier's own text, shown small and muted next to the EMDAD label (staff only). Not shown for
 * staff entries, and not when it only repeats the label.
 */
export function movementRawCarrierText(event: OmsShipmentMovementEvent): string | null {
  if (event.source === 'emdad' || event.sourceKind === 'staff') return null;
  // An old payload has no EMDAD label: the title is the only text, so there is no separate raw line.
  if (!event.labelAr && !event.labelEn) return null;
  const raw = (event.originalDescription || event.title || '').trim();
  if (!raw) return null;
  if (raw === event.labelAr || raw === event.labelEn) return null;
  return raw;
}

/** Only an entry made by staff has a staff comment. */
export function movementStaffComment(event: OmsShipmentMovementEvent): string | null {
  if (event.source !== 'emdad' && event.sourceKind !== 'staff') return null;
  return event.notes ? event.notes : null;
}
