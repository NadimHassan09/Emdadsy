/**
 * M1-06 (D-132, D-136): fixed read-only roles and hidden money fields, enforced centrally.
 * Rules: fixed-roles.ts. Guards: read-only-role.guard.ts, fixed-role-area.guard.ts.
 * Response filter: money-fields.interceptor.ts.
 */
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import { lastValueFrom, of } from 'rxjs';

import { FINANCE_LEVEL_ROLES } from './finance-level.guard';
import {
  FIXED_AREA_ROLES,
  MONEY_HIDDEN_ROLES,
  READ_ONLY_ROLES,
  hidesMoney,
  isFixedRolePathAllowed,
  isMoneyAreaRefused,
  isMoneyExportRefused,
  isReadOnlyRole,
  stripMoneyFields,
} from './fixed-roles';
import { FixedRoleAreaGuard } from './fixed-role-area.guard';
import { assertCanCreateTargetRole } from './internal-rbac';
import { ReadOnlyRoleGuard } from './read-only-role.guard';
import { ROLE_RANK, canCreateTargetRole } from './rbac-policy';
import { MoneyFieldsInterceptor } from '../interceptors/money-fields.interceptor';

const ctx = (role: string, method: string, path: string): ExecutionContext =>
  ({
    getType: () => 'http',
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ user: { role }, method, path, url: path }) }),
  }) as unknown as ExecutionContext;

const reflector = { getAllAndOverride: () => false } as unknown as Reflector;

describe('M1-06 role lists (D-136 a, c, d)', () => {
  it('M1-06 the two new roles exist and are read only; viewer stays read only', () => {
    expect(UserRole.oms_readonly).toBe('oms_readonly');
    expect(UserRole.wms_readonly).toBe('wms_readonly');
    expect([...READ_ONLY_ROLES].sort()).toEqual(['oms_readonly', 'viewer', 'wms_readonly']);
    expect([...FIXED_AREA_ROLES].sort()).toEqual(['oms_readonly', 'wms_readonly']);
  });

  it('M1-06 money is hidden from the new roles and inventory_controller only (owner Q2 A)', () => {
    expect([...MONEY_HIDDEN_ROLES].sort()).toEqual(['inventory_controller', 'oms_readonly', 'wms_readonly']);
    for (const r of ['super_admin', 'wh_manager', 'finance', 'viewer', 'wh_operator']) expect(hidesMoney(r)).toBe(false);
    for (const r of ['oms_readonly', 'wms_readonly', 'inventory_controller']) expect(hidesMoney(r)).toBe(true);
    expect(isReadOnlyRole('wh_operator')).toBe(false);
  });

  it('M1-06 finance levels are unchanged: viewer keeps read, the new roles are in no level (D-007)', () => {
    expect(FINANCE_LEVEL_ROLES.write).toEqual(['super_admin', 'wh_manager', 'finance']);
    expect(FINANCE_LEVEL_ROLES.read).toContain('viewer');
    expect(FINANCE_LEVEL_ROLES['cod-read']).toContain('wh_operator');
    for (const level of Object.values(FINANCE_LEVEL_ROLES)) {
      expect(level).not.toContain('oms_readonly');
      expect(level).not.toContain('wms_readonly');
      expect(level).not.toContain('inventory_controller');
    }
  });

  it('M1-06 managers can create the new roles; the new roles manage no one', () => {
    expect(ROLE_RANK.oms_readonly).toBeLessThan(ROLE_RANK.inventory_controller);
    expect(ROLE_RANK.wms_readonly).toBeGreaterThan(ROLE_RANK.wh_operator);
    expect(canCreateTargetRole('wh_manager', 'oms_readonly')).toBe(true);
    expect(canCreateTargetRole('wh_manager', 'wms_readonly')).toBe(true);
    // Creating users needs an internal admin first: the new roles create no one.
    expect(() => assertCanCreateTargetRole({ role: 'oms_readonly' } as never, 'wh_operator')).toThrow(ForbiddenException);
    expect(() => assertCanCreateTargetRole({ role: 'wms_readonly' } as never, 'wh_operator')).toThrow(ForbiddenException);
  });
});

describe('M1-06 areas each fixed role may read (D-136 b)', () => {
  it('M1-06 OMS read-only reads OMS and the shared pages, nothing of WMS or money', () => {
    for (const p of ['/api/oms/orders', '/api/oms/orders/abc', '/api/oms/returns', '/api/oms/batches/x', '/api/oms/dashboard',
      '/api/auth/me', '/api/notifications', '/api/dashboard/overview', '/api/companies', '/api/warehouses']) {
      expect([p, isFixedRolePathAllowed('oms_readonly', p)]).toEqual([p, true]);
    }
    for (const p of ['/api/inventory/stock', '/api/inbound-orders', '/api/products', '/api/finance/overview', '/api/cod/records',
      '/api/finance/settlements', '/api/billing/plans', '/api/users', '/api/reports/runs', '/api/audit-logs',
      '/api/shipping/fee-rates', '/api/settings/google-oauth', '/api/omsx']) {
      expect([p, isFixedRolePathAllowed('oms_readonly', p)]).toEqual([p, false]);
    }
  });

  it('M1-06 WMS read-only reads WMS and the shared pages, nothing of OMS or money', () => {
    for (const p of ['/api/inventory/stock', '/api/inbound-orders/1', '/api/outbound-orders', '/api/products', '/api/locations',
      '/api/tasks', '/api/cycle-count/counts', '/api/return-orders', '/api/adjustments', '/api/notifications']) {
      expect([p, isFixedRolePathAllowed('wms_readonly', p)]).toEqual([p, true]);
    }
    for (const p of ['/api/oms/orders', '/api/cod/records', '/api/finance/overview', '/api/billing/invoices', '/api/reports/schema']) {
      expect([p, isFixedRolePathAllowed('wms_readonly', p)]).toEqual([p, false]);
    }
  });

  it('M1-06 exports are refused for the three money-hidden roles, except stock and ledger', () => {
    for (const r of ['oms_readonly', 'wms_readonly', 'inventory_controller']) {
      expect(isMoneyExportRefused(r, '/api/products/export')).toBe(true);
      expect(isMoneyExportRefused(r, '/api/oms/orders/export')).toBe(true);
      expect(isMoneyExportRefused(r, '/api/oms/returns/export')).toBe(true);
      expect(isMoneyExportRefused(r, '/api/outbound-orders/export/columns')).toBe(true);
      expect(isMoneyExportRefused(r, '/api/cod/records/export.pdf')).toBe(true);
      expect(isMoneyExportRefused(r, '/api/inventory/ledger/export')).toBe(false);
      expect(isMoneyExportRefused(r, '/api/inventory/stock/by-product/export')).toBe(false);
    }
    expect(isMoneyExportRefused('wh_operator', '/api/products/export')).toBe(false);
    expect(isMoneyExportRefused('viewer', '/api/oms/orders/export')).toBe(false);
  });
});

describe('M1-06 guards (D-136 b, c)', () => {
  const area = new FixedRoleAreaGuard(reflector);
  const readOnly = new ReadOnlyRoleGuard(reflector);

  it('M1-06 the area guard refuses a fixed role outside its area and lets every other role through', () => {
    expect(area.canActivate(ctx('oms_readonly', 'GET', '/api/oms/orders'))).toBe(true);
    expect(() => area.canActivate(ctx('oms_readonly', 'GET', '/api/inventory/stock'))).toThrow(ForbiddenException);
    expect(() => area.canActivate(ctx('wms_readonly', 'GET', '/api/oms/orders'))).toThrow(ForbiddenException);
    expect(() => area.canActivate(ctx('inventory_controller', 'GET', '/api/products/export'))).toThrow(ForbiddenException);
    expect(area.canActivate(ctx('inventory_controller', 'GET', '/api/products'))).toBe(true);
    expect(area.canActivate(ctx('wh_operator', 'GET', '/api/products/export'))).toBe(true);
    expect(area.canActivate(ctx('super_admin', 'GET', '/api/finance/overview'))).toBe(true);
  });

  it('M1-06 writes are refused for both new roles (and viewer, as before); sign-out stays allowed', () => {
    for (const r of ['oms_readonly', 'wms_readonly', 'viewer']) {
      expect(() => readOnly.canActivate(ctx(r, 'POST', '/api/oms/orders'))).toThrow(ForbiddenException);
      expect(() => readOnly.canActivate(ctx(r, 'PATCH', '/api/products/1'))).toThrow(ForbiddenException);
      expect(readOnly.canActivate(ctx(r, 'GET', '/api/oms/orders'))).toBe(true);
      expect(readOnly.canActivate(ctx(r, 'POST', '/api/auth/logout'))).toBe(true);
    }
    expect(readOnly.canActivate(ctx('inventory_controller', 'POST', '/api/cycle-count/counts'))).toBe(true);
  });
});

describe('M1-06 money fields removed from responses (D-136 d)', () => {
  const order = {
    id: 'o1',
    orderNumber: 'OMS-1',
    status: 'out_for_delivery',
    recipientName: 'R',
    recipientPhone: '+963900000000',
    city: 'C',
    company: { id: 'c1', name: 'Client' },
    subtotal: '10.00',
    shippingFee: '3.00',
    total: 13,
    codAmount: '10.00',
    codStatus: 'pending',
    codAmountManual: false,
    shippingMargin: { feeUsd: '3.00', costUsd: null, margin: null, loss: false },
    clientShippingRateBreakdown: { amount: 5 },
    lines: [{ sku: 'S', quantity: '2', unitPrice: '5.00', lineTotal: '10.00', product: { code: 'P1', name: 'N' } }],
    events: [{ eventType: 'shipping_fee_adjusted', payload: { previousFee: '5', newFee: '3', reason: 'r' } }],
  };

  it('M1-06 an order keeps names, phones, addresses and quantities; every money field is gone', () => {
    const out = stripMoneyFields(order) as Record<string, any>;
    expect(out).toMatchObject({ id: 'o1', orderNumber: 'OMS-1', recipientPhone: '+963900000000', city: 'C', company: { name: 'Client' } });
    for (const k of ['subtotal', 'shippingFee', 'total', 'codAmount', 'codStatus', 'codAmountManual', 'shippingMargin', 'clientShippingRateBreakdown']) {
      expect([k, k in out]).toEqual([k, false]);
    }
    expect(out.lines[0]).toEqual({ sku: 'S', quantity: '2', product: { code: 'P1', name: 'N' } });
    expect(out.events[0].payload).toEqual({ reason: 'r' });
  });

  it('M1-06 the page total, counts and stock totals stay', () => {
    const page = { items: [order], total: 1, limit: 20, offset: 0 };
    const out = stripMoneyFields(page) as Record<string, any>;
    expect(out.total).toBe(1);
    expect(out.items[0].total).toBeUndefined();
    const stock = { totals: { quantityOnHand: '3661' }, totalOrders: 4, totalQuantity: '5', code: 'X', barcode: 'B' };
    expect(stripMoneyFields(stock)).toEqual(stock);
  });

  it('M1-06 dashboards lose revenue and COD tiles, keep order counts', () => {
    const dash = { ordersToday: 3, todaysRevenue: '50.00', revenue: '9', codCollected: 2, codPendingAmount: '4', delivered: 7 };
    expect(stripMoneyFields(dash)).toEqual({ ordersToday: 3, delivered: 7 });
  });

  it('M1-06 balances, rates, invoices and settlements are removed wherever they appear', () => {
    const odd = {
      a: { availableBalance: '1', baseRate: 2, manualRate: 1, invoiceId: 'i', settlementId: 's', payoutLocked: '1', net: '2' },
      b: [{ carrierCostUsd: '1', grandTotal: '3', vatAmount: '1', discountValue: '1', basePrice: 1, name: 'keep' }],
    };
    expect(stripMoneyFields(odd)).toEqual({ a: {}, b: [{ name: 'keep' }] });
  });

  it('M1-06 values that are not plain objects (dates, buffers) are passed through untouched', () => {
    const d = new Date('2026-12-06T00:00:00Z');
    const buf = Buffer.from('x');
    const out = stripMoneyFields({ at: d, file: buf, n: null }) as Record<string, any>;
    expect(out.at).toBe(d);
    expect(out.file).toBe(buf);
    expect(out.n).toBeNull();
  });

  it('M1-06 the interceptor filters for the three roles and leaves other roles alone', async () => {
    const icpt = new MoneyFieldsInterceptor();
    const run = (role: string) =>
      lastValueFrom(icpt.intercept(ctx(role, 'GET', '/api/oms/orders/o1'), { handle: () => of(order) }));
    expect(await run('super_admin')).toBe(order);
    expect(await run('wh_operator')).toBe(order);
    expect(await run('viewer')).toBe(order);
    for (const r of ['oms_readonly', 'wms_readonly', 'inventory_controller']) {
      const out = (await run(r)) as Record<string, unknown>;
      // P-011 (client 2026-12-20): OMS read-only keeps the COD amount only; the two other roles still lose it.
      expect('codAmount' in out).toBe(r === 'oms_readonly');
      expect(out.orderNumber).toBe('OMS-1');
    }
  });
  it('M1-06 money areas are refused for the three money-hidden roles; menus flag stays open', () => {
    for (const r of ['oms_readonly', 'wms_readonly', 'inventory_controller']) {
      for (const p of ['/api/billing/plans', '/api/cod/records', '/api/finance/settlements', '/api/shipping/fee-rates', '/api/shipping/fx', '/api/shipping/orders/x/carrier-costs']) {
        expect([r, p, isMoneyAreaRefused(r, p)]).toEqual([r, p, true]);
      }
      expect(isMoneyAreaRefused(r, '/api/finance/features')).toBe(false);
      expect(isMoneyAreaRefused(r, '/api/inventory/stock')).toBe(false);
    }
    for (const r of ['viewer', 'wh_operator', 'finance', 'super_admin']) expect(isMoneyAreaRefused(r, '/api/cod/records')).toBe(false);
  });
});
