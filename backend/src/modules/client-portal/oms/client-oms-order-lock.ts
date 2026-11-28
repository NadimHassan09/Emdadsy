/**
 * Statuses where the client may still edit an order: only BEFORE the client confirms it (E2E-CLI-005).
 * After confirmation (and later admin approval) only the warehouse/admin may change it; the client may still cancel.
 */
export const CLIENT_EDITABLE_OMS_STATUSES: ReadonlySet<string> = new Set(['draft', 'waiting_for_confirmation']);

/** Statuses where a client may delete the order outright (not yet confirmed by the client). */
export const CLIENT_DELETABLE_OMS_STATUSES: ReadonlySet<string> = new Set(['draft', 'waiting_for_confirmation']);

export function clientLockMessage(status: string): string {
  return `This order is already confirmed (${status.replace(/_/g, ' ')}) and can no longer be edited. Cancel it or ask the warehouse to change it.`;
}
