/**
 * OMS order soft-delete / archive rules.
 * Only cancelled orders may be deleted; completed and active statuses stay for audit.
 */

export function isOmsOrderDeletable(status: string | null | undefined): boolean {
  return status === 'cancelled';
}

export function omsOrderDeleteBlockedMessage(status: string | null | undefined): string {
  if (status === 'completed') {
    return (
      'Completed OMS orders cannot be deleted. ' +
      'They must remain available for audit and traceability.'
    );
  }
  const label = status?.trim() ? status : 'unknown';
  return (
    `Only cancelled OMS orders can be deleted. ` +
    `This order is "${label}" and must stay available for operational history.`
  );
}

/** FIN-0191 / D-014: only these roles see "Delete permanently" (the backend enforces it too). */
export const OMS_ORDER_DELETE_ROLES: readonly string[] = ['super_admin', 'wh_manager'];

export function canRoleDeleteOmsOrder(role: string | null | undefined): boolean {
  return !!role && OMS_ORDER_DELETE_ROLES.includes(role);
}

/** Same minimum as the backend (OMS_ORDER_DELETE_REASON_MIN). */
export const OMS_ORDER_DELETE_REASON_MIN = 3;

/** The admin shows "Delete permanently" only on a cancelled order and only to the delete roles. */
export function showPermanentDelete(status: string | null | undefined, role: string | null | undefined): boolean {
  return isOmsOrderDeletable(status) && canRoleDeleteOmsOrder(role);
}
