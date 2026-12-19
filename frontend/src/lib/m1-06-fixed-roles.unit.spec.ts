/** M1-06 (D-132, D-136): menus and screens follow the fixed roles. The API is the protection. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { resolveSectionSubNav } from './section-sub-nav';
import {
  canAccessPath,
  canSeeMoney,
  creatableFixedRoles,
  creatableSystemRoles,
  isReadOnlyRole,
  isViewerRole,
  navItemsForRole,
} from './rbac';

const labels = (role: string) => navItemsForRole(role, { settlementsEnabled: true }).map((i) => i.labelKey);
const MONEY_MENUS = ['Finance', 'Carrier Costs', 'Settlements', 'Needs attention', 'Billing', 'COD'];

describe('M1-06 menus of the fixed roles', () => {
  it('M1-06 OMS read-only sees the OMS menus and notifications only', () => {
    // owner 2026-12-08: single dashboard
    // Owner 2026-12-19 (D-150): the Batches page was removed.
    expect(labels('oms_readonly')).toEqual(['Dashboard', 'OMS Orders', 'OMS Returns', 'Notifications']);
  });

  it('M1-06 WMS read-only sees the WMS menus and notifications only', () => {
    expect(labels('wms_readonly')).toEqual([
      'Dashboard', 'Inbound', 'Outbound', 'Inventory', 'Tasks', 'Cycle count', 'Outbound Order Returns',
      'Products', 'Locations', 'Warehouses', 'Notifications',
    ]);
  });

  it('M1-06 no money menu and no user or custom-role page for the three money-hidden roles', () => {
    for (const r of ['oms_readonly', 'wms_readonly', 'inventory_controller']) {
      for (const m of MONEY_MENUS) expect([r, m, labels(r).includes(m)]).toEqual([r, m, false]);
      expect(canAccessPath(r, '/users/custom-roles')).toBe(false);
      expect(canAccessPath(r, '/finance/settlements')).toBe(false);
      expect(canAccessPath(r, '/oms/cod')).toBe(false);
    }
    expect(canAccessPath('oms_readonly', '/orders/oms')).toBe(true);
    expect(canAccessPath('oms_readonly', '/inventory/stock')).toBe(false);
    expect(canAccessPath('wms_readonly', '/inventory/stock')).toBe(true);
    expect(canAccessPath('wms_readonly', '/orders/oms')).toBe(false);
  });

  it('M1-06 the other roles keep their menus (viewer keeps finance read, wh_operator keeps COD)', () => {
    expect(labels('viewer')).toEqual(expect.arrayContaining(['Settlements', 'COD']));
    expect(labels('wh_operator')).toContain('COD');
    expect(labels('super_admin')).toEqual(expect.arrayContaining(['Settlements', 'Users']));
  });

  it('M1-06 the custom roles page is gone from the users sub-menu', () => {
    const items = resolveSectionSubNav('/users/warehouse_users')?.items.map((i) => i.labelKey) ?? [];
    expect(items).toEqual(['Warehouse users', 'Client users']);
  });
});

describe('M1-06 read-only and money helpers', () => {
  it('M1-06 the two new roles and viewer are read only', () => {
    for (const r of ['viewer', 'oms_readonly', 'wms_readonly']) {
      expect(isReadOnlyRole(r)).toBe(true);
      expect(isViewerRole(r)).toBe(true);
    }
    expect(isReadOnlyRole('inventory_controller')).toBe(false);
  });

  it('M1-06 money columns show for every role except the three money-hidden ones', () => {
    for (const r of ['super_admin', 'wh_manager', 'finance', 'viewer', 'wh_operator']) expect(canSeeMoney(r)).toBe(true);
    for (const r of ['oms_readonly', 'wms_readonly', 'inventory_controller']) expect(canSeeMoney(r)).toBe(false);
  });

  it('M1-06 a manager can create the two new roles', () => {
    expect(creatableFixedRoles('wh_manager')).toEqual(['oms_readonly', 'wms_readonly']);
    expect(creatableFixedRoles('wh_operator')).toEqual([]);
    // The system role list itself is unchanged.
    expect(creatableSystemRoles('wh_manager')).toEqual(['worker', 'accountant', 'inventory', 'viewer']);
  });
});

const source = (p: string) => readFileSync(resolve(process.cwd(), 'src', p), 'utf8');

describe('M1-06 write and export controls are hidden for the fixed read-only roles (browser walk)', () => {
  it('M1-06 OMS list hides Export CSV and the QR status actions', () => {
    const s = source('pages/OmsOrdersListPage.tsx');
    expect(s).toMatch(/\{!isFixedReadOnly && \(\s*<Button[\s\S]{0,200}setExportOpen\(true\)/);
    expect(s).toMatch(/\{!isFixedReadOnly && \(\s*<div data-testid="oms-qr-status-actions"/);
  });
  it('M1-06 OMS returns hides export, scan, create and the selection column', () => {
    const s = source('pages/OmsCodReturnsPages.tsx');
    expect(s).toContain('isFixedReadOnly ? undefined : (');
    expect(s).toContain('columns={visibleColumns}');
  });
  it('M1-06 OMS dashboard hides New OMS Order; product and outbound exports follow canSeeMoney', () => {
    expect(source('pages/OmsDashboardPage.tsx')).toMatch(/!isFixedReadOnlyRole\(user\?\.role\) && \(\s*<Link\s+to="\/orders\/oms\/new"/);
    expect(source('pages/ProductsPage.tsx')).toContain('canSeeMoney(user?.role) && (');
    expect(source('pages/OutboundListPage.tsx')).toContain('canSeeMoney(user?.role) && (');
  });
  it('M1-06 links into the other area become plain text; documents are not created', () => {
    expect(source('pages/OmsOrderDetailPage.tsx')).toContain("canAccessPath(user.role, '/orders/outbound')");
    expect(source('components/orders/AdminOutboundOrderSummary.tsx')).toContain("canAccessPath(user.role, '/orders/oms')");
    expect(source('components/documents/OrderDocumentsCard.tsx')).toContain('if (!existing && !canCreate) return null;');
  });
  it('M1-06 the M1-03 "Mark followed up" button follows the read-only roles (viewer and both new roles)', () => {
    expect(source('pages/OmsOrderDetailPage.tsx')).toContain('canAct={!isReadOnlyRole(user?.role)}');
  });
});
