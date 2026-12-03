/**
 * Statuses where the client may still edit an order: only BEFORE the client confirms it (E2E-CLI-005).
 * After confirmation (and later admin approval) only the warehouse/admin may change it; the client may still cancel.
 */
export const CLIENT_EDITABLE_OMS_STATUSES: ReadonlySet<string> = new Set(['draft', 'waiting_for_confirmation']);

/**
 * FIN-0191 / D-014: the client portal never deletes an order (clients cancel; staff delete a
 * cancelled order permanently). Kept as an empty set so nothing can re-enable it by accident.
 */
export const CLIENT_DELETABLE_OMS_STATUSES: ReadonlySet<string> = new Set<string>();

export function clientLockMessage(status: string): string {
  return `This order is already confirmed (${status.replace(/_/g, ' ')}) and can no longer be edited. Cancel it or ask the warehouse to change it.`;
}
