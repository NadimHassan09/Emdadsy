import { describe, expect, it } from 'vitest';

import {
  canAccessInternalTransfer,
  canAccessPath,
  canEditExistingUsers,
  canManageTargetRole,
  canSetOtherUserPassword,
  creatableSystemRoles,
  defaultHomePath,
  INTERNAL_TRANSFER_ROLES,
  navItemsForRole,
} from './rbac';
import { filterSectionSubNavItems, SECTION_SUB_NAV_CONFIGS } from './section-sub-nav';

const tasksSection = SECTION_SUB_NAV_CONFIGS.find((c) => c.ariaLabelKey === 'Tasks navigation')!;

describe('internal transfer RBAC', () => {
  it('allows only manager roles for /internal route group', () => {
    expect(INTERNAL_TRANSFER_ROLES).toEqual(['super_admin', 'wh_manager']);
    expect(canAccessInternalTransfer('wh_manager')).toBe(true);
    expect(canAccessInternalTransfer('super_admin')).toBe(true);
    expect(canAccessInternalTransfer('wh_operator')).toBe(false);
    expect(canAccessInternalTransfer('finance')).toBe(false);
  });

  it('blocks wh_operator from /internal path', () => {
    expect(canAccessPath('wh_operator', '/internal')).toBe(false);
    expect(canAccessPath('wh_manager', '/internal')).toBe(true);
  });

  it('redirects wh_operator home to tasks', () => {
    expect(defaultHomePath('wh_operator')).toBe('/tasks');
  });
});

describe('tasks sub-nav', () => {
  it('hides Internal transfer tab for wh_operator', () => {
    const items = filterSectionSubNavItems(tasksSection.items, {
      role: 'wh_operator',
      workerId: 'worker-1',
    });
    expect(items.some((item) => item.to === '/internal')).toBe(false);
    expect(items.some((item) => item.labelKey === 'Tasks')).toBe(true);
  });

  it('shows Internal transfer tab for wh_manager', () => {
    const items = filterSectionSubNavItems(tasksSection.items, {
      role: 'wh_manager',
      workerId: null,
    });
    expect(items.some((item) => item.to === '/internal')).toBe(true);
  });
});

describe('OMS sub-nav', () => {
  const omsSection = SECTION_SUB_NAV_CONFIGS.find((c) => c.ariaLabelKey === 'OMS navigation')!;

  it('includes COD and OMS Returns tabs, without an OMS Dashboard tab, for super_admin', () => {
    const items = filterSectionSubNavItems(omsSection.items, { role: 'super_admin' });
    expect(items.some((item) => item.to === '/oms/cod')).toBe(true);
    expect(items.some((item) => item.to === '/oms/returns')).toBe(true);
    expect(items.some((item) => item.to === '/oms/dashboard')).toBe(false); // owner 2026-12-08: single dashboard
  });
});

describe('sidebar nav', () => {
  it('gives wh_operator operational pages but not admin surfaces', () => {
    const labels = navItemsForRole('wh_operator').map((item) => item.labelKey);
    expect(labels).toContain('Tasks');
    expect(labels).toContain('Inventory');
    expect(labels).toContain('Dashboard');
    expect(labels).toContain('Products');
    expect(labels).not.toContain('OMS Dashboard'); // owner 2026-12-08: single dashboard
    expect(labels).toContain('Reports');
    expect(labels).not.toContain('Users');
    expect(labels).not.toContain('Clients');
    expect(labels).not.toContain('Forms');
    expect(labels).not.toContain('Backups');
    expect(labels).not.toContain('Shipping Companies');
    expect(labels).not.toContain('Audit logs');
  });

  it('shows OMS COD and OMS Returns for super_admin', () => {
    const labels = navItemsForRole('super_admin').map((item) => item.labelKey);
    expect(labels).toContain('COD');
    expect(labels).toContain('OMS Returns');
    expect(labels).not.toContain('OMS Dashboard'); // owner 2026-12-08: single dashboard
  });
});

describe('user hierarchy helpers', () => {
  it('blocks lower roles from managing higher roles', () => {
    expect(canManageTargetRole('wh_operator', 'wh_manager')).toBe(false);
    expect(canManageTargetRole('wh_manager', 'super_admin')).toBe(false);
    expect(canManageTargetRole('super_admin', 'wh_manager')).toBe(true);
    expect(canManageTargetRole('wh_manager', 'wh_operator')).toBe(true);
  });

  it('allows only super_admin to edit existing users / reset passwords', () => {
    expect(canEditExistingUsers('super_admin')).toBe(true);
    expect(canEditExistingUsers('wh_manager')).toBe(false);
    expect(canSetOtherUserPassword('super_admin')).toBe(true);
    expect(canSetOtherUserPassword('wh_manager')).toBe(false);
  });

  it('limits creatable system roles by actor rank', () => {
    expect(creatableSystemRoles('super_admin')).toEqual([
      'super_admin',
      'admin',
      'worker',
      'accountant',
      'inventory',
      'viewer',
    ]);
    expect(creatableSystemRoles('wh_manager')).toEqual(['worker', 'accountant', 'inventory', 'viewer']);
    expect(creatableSystemRoles('wh_operator')).toEqual([]);
  });

  it('gives a viewer the read pages but not user, backup or shipping settings', () => {
    expect(canAccessPath('viewer', '/finance/overview')).toBe(true);
    expect(canAccessPath('viewer', '/orders/outbound')).toBe(true);
    expect(canAccessPath('viewer', '/users')).toBe(false);
    expect(canAccessPath('viewer', '/backups')).toBe(false);
    expect(canAccessPath('viewer', '/shipping/companies')).toBe(false);
  });

  it('keeps an inventory controller out of finance and billing', () => {
    expect(canAccessPath('inventory_controller', '/inventory/stock')).toBe(true);
    expect(canAccessPath('inventory_controller', '/cycle-count')).toBe(true);
    expect(canAccessPath('inventory_controller', '/billing/invoices')).toBe(false);
    expect(canAccessPath('inventory_controller', '/users')).toBe(false);
  });
});
