import { ForbiddenException } from '@nestjs/common';

/**
 * Who may do what in finance. Money-changing actions (settlements, carrier-cost corrections,
 * order shipping-fee changes) are Super Admin and Finance only, as the owner decided.
 */
const MANAGE = new Set(['super_admin', 'finance']);
const READ = new Set(['super_admin', 'finance', 'wh_manager', 'viewer']);
/** Staff who mark COD as collected today (managers and warehouse operators), plus Finance. */
const COD_STATUS = new Set(['super_admin', 'wh_manager', 'wh_operator', 'finance']);

export function canManageSettlements(role: string): boolean {
  return MANAGE.has(role);
}

export function canReadSettlements(role: string): boolean {
  return READ.has(role);
}

export function canCorrectCarrierCost(role: string): boolean {
  return MANAGE.has(role);
}

export function canAdjustOrderShippingFee(role: string): boolean {
  return MANAGE.has(role);
}

export function canChangeCodStatus(role: string): boolean {
  return COD_STATUS.has(role);
}

export function assertAllowed(allowed: boolean, action: string): void {
  if (!allowed) {
    throw new ForbiddenException(`You do not have permission to ${action}. Only Super Admin and Finance can.`);
  }
}
