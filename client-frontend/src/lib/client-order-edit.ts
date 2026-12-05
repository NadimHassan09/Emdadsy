/**
 * M1-07 (D-131.1): when the client may still edit an online order. Mirrors the server rule
 * (`CLIENT_EDITABLE_OMS_STATUSES`): every status before the admin approves the order, including
 * "Confirmed, waiting for admin approval". After approval only the warehouse may change it.
 * The server is the authority; this only decides whether to offer the Edit button.
 */
export const CLIENT_EDITABLE_ORDER_STATUSES: ReadonlySet<string> = new Set([
  'draft',
  'waiting_for_confirmation',
  'confirmed_waiting_for_admin_approval',
]);

export function canClientEditOrder(status: string | null | undefined): boolean {
  return CLIENT_EDITABLE_ORDER_STATUSES.has(String(status ?? ''));
}

/** A client edit in this status keeps it: the admin sees an "Edited by client" mark. */
export function clientEditKeepsStatus(status: string | null | undefined): boolean {
  return status === 'confirmed_waiting_for_admin_approval';
}
