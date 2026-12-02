import { describe, expect, it } from 'vitest';

import { COD_SCAN_STATUSES } from './oms-cod-scan-review';
import {
  STAFF_COD_STATUSES,
  hasFinanceLevel,
  isStaffCodStatus,
  needsAvailableConfirmation,
} from './finance-access';
import { canAccessPath } from './rbac';

const ROLES = ['super_admin', 'wh_manager', 'finance', 'viewer', 'wh_operator', 'inventory_controller'];

describe('FIN-0002 / FIN-0043 admin COD rules', () => {
  it('FIN-0002 COD menu and page roles match the backend rule', () => {
    for (const role of ROLES) {
      expect([role, canAccessPath(role, '/oms/cod')]).toEqual([role, hasFinanceLevel(role, 'cod-read')]);
      expect([role, canAccessPath(role, '/oms/cod/abc')]).toEqual([role, hasFinanceLevel(role, 'cod-read')]);
    }
    expect(canAccessPath('inventory_controller', '/oms/cod')).toBe(false);
    expect(canAccessPath('wh_operator', '/oms/cod')).toBe(true);
  });

  it('FIN-0002 COD status change for writers and operators, not viewers', () => {
    expect(ROLES.filter((r) => hasFinanceLevel(r, 'cod-status'))).toEqual([
      'super_admin',
      'wh_manager',
      'finance',
      'wh_operator',
    ]);
  });

  it('FIN-0043 detail page offers only Pending and Available', () => {
    expect([...STAFF_COD_STATUSES]).toEqual(['pending', 'available']);
    expect(isStaffCodStatus('paid_out')).toBe(false);
    expect(isStaffCodStatus('returned')).toBe(false);
  });

  it('FIN-0043 scan offers only Pending and Available', () => {
    expect([...COD_SCAN_STATUSES]).toEqual(['pending', 'available']);
  });

  it('FIN-0043 pending to available asks for confirmation', () => {
    expect(needsAvailableConfirmation('pending', 'available')).toBe(true);
    expect(needsAvailableConfirmation('available', 'pending')).toBe(false);
  });
});
