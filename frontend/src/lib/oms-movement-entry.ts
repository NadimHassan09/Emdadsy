/**
 * M1-01b (D-127): a staff entry in the shipment-movement log. It never changes the order status.
 * The label list comes from the API (`staffLabels`); the comment is optional, internal, at most 500
 * characters (must match the backend DTO).
 */
import type { OmsShipmentMovementEvent } from '../api/oms';

export const MOVEMENT_ENTRY_COMMENT_MAX = 500;

/** D-137.2: a one-off custom movement text, 3 to 120 characters after trimming (must match the backend). */
export const CUSTOM_MOVEMENT_MIN = 3;
export const CUSTOM_MOVEMENT_MAX = 120;

export function isValidCustomMovement(text: string | null | undefined): boolean {
  const n = (text ?? '').trim().length;
  return n >= CUSTOM_MOVEMENT_MIN && n <= CUSTOM_MOVEMENT_MAX;
}

/** A listed label key, or a one-off custom text. */
export type MovementEntrySelection = string | { customLabel: string };

/**
 * Request body: `{ labelKey }` (a listed movement) or `{ customLabel }` (a one-off typed movement, never
 * both), plus the trimmed comment when one was typed.
 */
export function movementEntryBody(
  selection: MovementEntrySelection,
  comment: string | null | undefined,
  commentForClient?: boolean,
): { labelKey?: string; customLabel?: string; comment?: string; commentForClient?: true } {
  const trimmed = (comment ?? '').trim().slice(0, MOVEMENT_ENTRY_COMMENT_MAX);
  const base = typeof selection === 'string' ? { labelKey: selection } : { customLabel: selection.customLabel.trim() };
  if (!trimmed) return base;
  // D-145: sent only when staff ticked "Show this comment to the client" (off by default).
  return commentForClient === true ? { ...base, comment: trimmed, commentForClient: true } : { ...base, comment: trimmed };
}

/** The EMDAD label of an entry in the page language; falls back to the carrier's own title for old payloads. */
export function movementEventLabel(event: OmsShipmentMovementEvent, isArabic: boolean): string {
  return (isArabic ? event.labelAr : event.labelEn) || event.labelAr || event.labelEn || event.title;
}

/** Where an entry came from, for the small source tag. */
export function movementSourceLabel(event: OmsShipmentMovementEvent, isArabic: boolean): string {
  const kind = event.sourceKind ?? (event.source === 'emdad' ? 'staff' : 'carrier');
  if (kind === 'auto') return isArabic ? 'تلقائي' : 'Automatic';
  if (kind === 'staff') {
    // D-141 (owner 2026-12-16): admins see which account added the step.
    const name = event.actorName?.trim();
    if (name) return isArabic ? `بواسطة ${name}` : `By ${name}`;
    return isArabic ? 'موظف' : 'Staff';
  }
  if (kind === 'catchup') return isArabic ? 'مزامنة تعويضية' : 'Catch-up sync';
  return isArabic ? 'شركة الشحن' : 'Carrier';
}

/** D-137.1: a bare status code is one token of letters, digits, "_" or "-" (shipped, IN_TRANSIT, out-for-delivery). */
const BARE_STATUS_CODE = /^[A-Za-z0-9_-]+$/;

/**
 * The carrier's own text, shown small and muted next to the EMDAD label (staff only). Not shown for
 * staff entries, not when it only repeats the label, and not when it is only a bare status code
 * (D-137.1); a real message (spaces or Arabic text) is kept.
 */
export function movementRawCarrierText(event: OmsShipmentMovementEvent): string | null {
  if (event.source === 'emdad' || event.sourceKind === 'staff') return null;
  // An old payload has no EMDAD label: the title is the only text, so there is no separate raw line.
  if (!event.labelAr && !event.labelEn) return null;
  const raw = (event.originalDescription || event.title || '').trim();
  if (!raw) return null;
  if (raw === event.labelAr || raw === event.labelEn) return null;
  if (BARE_STATUS_CODE.test(raw)) return null;
  return raw;
}

/** Only an entry made by staff has a staff comment. */
export function movementStaffComment(event: OmsShipmentMovementEvent): string | null {
  if (event.source !== 'emdad' && event.sourceKind !== 'staff') return null;
  return event.notes ? event.notes : null;
}
