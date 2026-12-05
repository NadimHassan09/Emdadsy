/**
 * Statuses where the client may still edit an order: every status BEFORE the admin approves it (E2E-CLI-005).
 * M1-07 (D-131.1): this now includes `confirmed_waiting_for_admin_approval`. Nothing is reserved or charged
 * yet, and the edit keeps that status (the admin sees an "Edited by client" mark). Once approved, only the
 * warehouse/admin may change the order; the client may still cancel.
 */
export const CLIENT_EDITABLE_OMS_STATUSES: ReadonlySet<string> = new Set([
  'draft',
  'waiting_for_confirmation',
  'confirmed_waiting_for_admin_approval',
]);

/** M1-07 (D-131.1): a client edit in this status keeps it and is logged as `order.client_edited`. */
export const CLIENT_EDIT_LOGGED_STATUS = 'confirmed_waiting_for_admin_approval';

/**
 * FIN-0191 / D-014: the client portal never deletes an order (clients cancel; staff delete a
 * cancelled order permanently). Kept as an empty set so nothing can re-enable it by accident.
 */
export const CLIENT_DELETABLE_OMS_STATUSES: ReadonlySet<string> = new Set<string>();

export function clientLockMessage(status: string): string {
  return `This order is already approved (${status.replace(/_/g, ' ')}) and can no longer be edited. Cancel it or ask the warehouse to change it.`;
}
