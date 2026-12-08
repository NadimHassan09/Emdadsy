/**
 * Owner request (2026-12-07): one "Edit" button on the admin order page replaces the big
 * "Edit shipping fee" button. It must stay inside the agreed rules:
 *
 *   - Before the order leaves the warehouse: the full order edit (M1-07, D-131).
 *   - After it left: only what is safe, through the existing audited paths:
 *       shipping fee  -> the audited shipping-fee adjustment (reason required);
 *       COD amount    -> the audited COD correction on the COD record (D-133 a). The record exists
 *                        from delivery; it is refused once Paid out or Settled (D-010);
 *       products, quantities, prices -> never (D-004, D-133 c);
 *       address, phone, recipient -> locked (M1-07): the carrier already has the parcel and never
 *                        sees our edit. New contact details go in a Shipment movement note.
 *
 * Pure function, so the page and the tests use the same rule.
 */

export type AdminEditCod =
  | { state: 'open'; codRecordId: string }
  | { state: 'no_record' }
  | { state: 'locked'; codRecordId: string }
  | { state: 'no_right' };

export type AdminEditPlan =
  | { mode: 'none' }
  | { mode: 'full' }
  | { mode: 'limited'; fee: boolean; cod: AdminEditCod; lockedReasons: string[]; contact?: boolean };

/** COD record statuses that are locked (D-010, D-094, D-095). */
const COD_LOCKED = new Set(['paid_out', 'settled']);

export const MSG_CONTACT_AFTER_DISPATCH =
  'Address, phone and recipient stay as sent to the carrier: the carrier already has the parcel and does not see changes made here. Add the new details as a note in Shipment movement.';
export const MSG_ADDRESS_AFTER_DISPATCH =
  'The address stays as sent to the carrier: the carrier already has the parcel and does not see changes made here. Add the new details as a note in Shipment movement.';
export const MSG_COD_NO_RECORD =
  'The COD amount can be corrected once the order is delivered (audited COD correction).';
export const MSG_COD_LOCKED =
  'The COD record is paid out or settled, so its amount is locked. Corrections go through the settlement.';

export function adminEditPlan(input: {
  canEditCommercial: boolean;
  canEditShippingFee: boolean;
  /** Finance write level (D-007): who may correct a COD amount. */
  canCorrectCod: boolean;
  codRecord?: { id: string; status: string } | null;
  linesLockedReason?: string | null;
  /** D-133: recipient name and phone stay editable at any status except cancelled and rejected. */
  canEditContact?: boolean;
}): AdminEditPlan {
  if (input.canEditCommercial) return { mode: 'full' };
  if (!input.canEditShippingFee && !input.canCorrectCod && !input.canEditContact) return { mode: 'none' };

  let cod: AdminEditCod;
  if (!input.canCorrectCod) cod = { state: 'no_right' };
  else if (!input.codRecord) cod = { state: 'no_record' };
  else if (COD_LOCKED.has(input.codRecord.status)) cod = { state: 'locked', codRecordId: input.codRecord.id };
  else cod = { state: 'open', codRecordId: input.codRecord.id };

  const lockedReasons = [input.linesLockedReason, input.canEditContact ? MSG_ADDRESS_AFTER_DISPATCH : MSG_CONTACT_AFTER_DISPATCH].filter(
    (r): r is string => Boolean(r && r.trim()),
  );
  return { mode: 'limited', fee: input.canEditShippingFee, cod, lockedReasons, ...(input.canEditContact ? { contact: true } : {}) };
}
