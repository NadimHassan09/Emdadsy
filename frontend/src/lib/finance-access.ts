import type { CodRecordStatus } from '../api/oms';

/**
 * FIN-0002 (D-007, D-019): the same finance role rule as the backend
 * (`backend/src/common/auth/finance-level.guard.ts`). The backend enforces it; the UI only hides what
 * would be refused.
 */
export type FinanceLevel = 'read' | 'write' | 'cod-read' | 'cod-status';

const WRITE = ['super_admin', 'wh_manager', 'finance'];
const READ = [...WRITE, 'viewer'];

export const FINANCE_LEVEL_ROLES: Record<FinanceLevel, readonly string[]> = {
  write: WRITE,
  read: READ,
  'cod-read': [...READ, 'wh_operator'],
  'cod-status': [...WRITE, 'wh_operator'],
};

export function hasFinanceLevel(role: string | undefined | null, level: FinanceLevel): boolean {
  return !!role && FINANCE_LEVEL_ROLES[level].includes(role);
}

/** FIN-0043: the only statuses staff can choose. Paid out and Returned are shown, never offered. */
export const STAFF_COD_STATUSES = ['pending', 'available'] as const satisfies readonly CodRecordStatus[];

export function isStaffCodStatus(status: string): boolean {
  return (STAFF_COD_STATUSES as readonly string[]).includes(status);
}

/** FIN-0043: Pending -> Available asks first, because Available means the cash was received. */
export function needsAvailableConfirmation(from: string, to: string): boolean {
  return to === 'available' && from !== 'available';
}

export function availableConfirmationText(count: number, isArabic: boolean): string {
  if (isArabic) {
    return count === 1
      ? 'هل أنت متأكد؟ "متاح" يعني أن مبلغ التحصيل استُلم فعلاً من شركة الشحن.'
      : `هل أنت متأكد؟ سيتم تعيين ${count} سجلات إلى "متاح"، أي أن المبالغ استُلمت فعلاً من شركة الشحن.`;
  }
  return count === 1
    ? 'Are you sure? Available means the COD cash was actually received from the carrier.'
    : `Are you sure? ${count} records will be set to Available, meaning the cash was actually received from the carrier.`;
}

/** FIN-0210: counts per COD status from `GET /cod/records/status-counts`. */
export type CodStatusCounts = Record<CodRecordStatus, number> & { all: number };
