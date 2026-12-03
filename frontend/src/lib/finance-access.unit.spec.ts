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

describe('FIN-0009 needs attention page', () => {
  it('FIN-0009 needs attention page and menu are for finance writers only', async () => {
    const { canAccessPath } = await import('./rbac');
    for (const role of ['super_admin', 'wh_manager', 'finance']) {
      expect(canAccessPath(role, '/finance/needs-attention')).toBe(true);
    }
    for (const role of ['viewer', 'wh_operator', 'inventory_controller']) {
      expect(canAccessPath(role, '/finance/needs-attention')).toBe(false);
    }
  });
  it('FIN-0009 only open, correctable rows can be ticked; a correction needs a value and a reason', async () => {
    const { bulkCorrectionProblem, isSelectableMissingValue } = await import('./missing-values');
    expect(isSelectableMissingValue({ status: 'open', correctable: true })).toBe(true);
    expect(isSelectableMissingValue({ status: 'open', correctable: false })).toBe(false);
    expect(isSelectableMissingValue({ status: 'resolved', correctable: true })).toBe(false);
    expect(bulkCorrectionProblem(0, '1', 'why', false)).toMatch(/Select/);
    expect(bulkCorrectionProblem(2, ' ', 'why', false)).toMatch(/value/);
    expect(bulkCorrectionProblem(2, '1.00', 'x', false)).toMatch(/reason/);
    expect(bulkCorrectionProblem(2, '1.00', 'carrier invoice', false)).toBeNull();
  });
});

describe('FIN-0011 products to measure', () => {
  it('FIN-0011 an open product measurement row links to the product edit form, others do not', async () => {
    const { editLinkForMissingValue } = await import('./missing-values');
    const row = { status: 'open', entityType: 'product', entityId: 'p-1', field: 'measurements' };
    expect(editLinkForMissingValue(row)).toBe('/products?edit=p-1');
    expect(editLinkForMissingValue({ ...row, status: 'resolved' })).toBeNull();
    expect(editLinkForMissingValue({ ...row, entityType: 'oms_order', field: 'shipping_fee' })).toBeNull();
  });
});
