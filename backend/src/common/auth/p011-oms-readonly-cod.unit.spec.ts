/**
 * P-011 (2026-12-21): OMS read-only (`oms_readonly`) keeps `codAmount` so the follow-up caller
 * knows what the customer pays on delivery. Every other money field stays hidden, and
 * `wms_readonly` / `inventory_controller` remain unchanged.
 */
import { ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';

import {
  MONEY_KEYS_VISIBLE_BY_ROLE,
  isMoneyAreaRefused,
  isMoneyExportRefused,
  stripMoneyFields,
} from './fixed-roles';
import { MoneyFieldsInterceptor } from '../interceptors/money-fields.interceptor';

const ctx = (role: string, method: string, path: string): ExecutionContext =>
  ({
    getType: () => 'http',
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ user: { role }, method, path, url: path }) }),
  }) as unknown as ExecutionContext;

describe('P-011 oms_readonly sees codAmount only (2026-12-21)', () => {
  const listRow = {
    orderNumber: 'OMS-2026-0001',
    codAmount: '25.50',
    shippingFee: '3.00',
    subtotal: '22.50',
    total: 25.5,
    codFee: '1.00',
    codCollected: '25.50',
    codBalance: '0.00',
    lines: [{ unitPrice: '11.25', lineTotal: '22.50', quantity: 2 }],
  };

  it('P-011 documents the single exception on MONEY_KEYS_VISIBLE_BY_ROLE', () => {
    expect(MONEY_KEYS_VISIBLE_BY_ROLE).toEqual({ oms_readonly: ['codAmount'] });
  });

  it('P-011 (a) oms_readonly keeps codAmount on a list row and loses every other money field', () => {
    const out = stripMoneyFields(listRow, 'oms_readonly') as Record<string, unknown>;
    expect(out).toEqual({
      orderNumber: 'OMS-2026-0001',
      codAmount: '25.50',
      lines: [{ quantity: 2 }],
    });
    for (const k of ['shippingFee', 'subtotal', 'total', 'codFee', 'codCollected', 'codBalance']) {
      expect(k in out).toBe(false);
    }
    const line = (out.lines as Array<Record<string, unknown>>)[0];
    expect('unitPrice' in line).toBe(false);
    expect('lineTotal' in line).toBe(false);
    expect(line.quantity).toBe(2);
  });

  it('P-011 (b) oms_readonly keeps codAmount at any depth and strips nested money fields', () => {
    const nested = {
      order: { codAmount: '40.00', carrierCost: '4.50' },
    };
    const out = stripMoneyFields(nested, 'oms_readonly') as { order: Record<string, unknown> };
    expect(out).toEqual({ order: { codAmount: '40.00' } });
    expect('carrierCost' in out.order).toBe(false);
  });

  it('P-011 (c) wms_readonly and inventory_controller still lose codAmount', () => {
    for (const role of ['wms_readonly', 'inventory_controller']) {
      const out = stripMoneyFields(listRow, role) as Record<string, unknown>;
      expect('codAmount' in out).toBe(false);
      expect('shippingFee' in out).toBe(false);
      expect(out.orderNumber).toBe('OMS-2026-0001');
      expect(out.lines).toEqual([{ quantity: 2 }]);
    }
  });

  it('P-011 (d) calling stripMoneyFields without a role strips codAmount; super_admin interceptor path is unchanged', async () => {
    const stripped = stripMoneyFields(listRow) as Record<string, unknown>;
    expect('codAmount' in stripped).toBe(false);
    expect(stripped.orderNumber).toBe('OMS-2026-0001');

    const icpt = new MoneyFieldsInterceptor();
    const run = (role: string) =>
      lastValueFrom(icpt.intercept(ctx(role, 'GET', '/api/oms/orders'), { handle: () => of(listRow) }));

    expect(await run('super_admin')).toBe(listRow);

    const omsOut = (await run('oms_readonly')) as Record<string, unknown>;
    expect(omsOut.codAmount).toBe('25.50');
    expect('shippingFee' in omsOut).toBe(false);
    expect('subtotal' in omsOut).toBe(false);

    for (const role of ['wms_readonly', 'inventory_controller']) {
      const out = (await run(role)) as Record<string, unknown>;
      expect('codAmount' in out).toBe(false);
    }
  });

  it('P-011 (e) MoneyFieldsInterceptor.clean passes role through and keeps codAmount for oms_readonly only', () => {
    const omsCleaned = MoneyFieldsInterceptor.clean(listRow, 'oms_readonly') as Record<string, unknown>;
    expect(omsCleaned.codAmount).toBe('25.50');
    expect('shippingFee' in omsCleaned).toBe(false);
    expect('subtotal' in omsCleaned).toBe(false);
    expect('codFee' in omsCleaned).toBe(false);

    const noRoleCleaned = MoneyFieldsInterceptor.clean(listRow) as Record<string, unknown>;
    expect('codAmount' in noRoleCleaned).toBe(false);

    const wmsCleaned = MoneyFieldsInterceptor.clean(listRow, 'wms_readonly') as Record<string, unknown>;
    expect('codAmount' in wmsCleaned).toBe(false);
  });

  it('P-011 money API areas and file exports remain refused for oms_readonly', () => {
    expect(isMoneyAreaRefused('oms_readonly', '/api/cod/records')).toBe(true);
    expect(isMoneyAreaRefused('oms_readonly', '/api/finance/settlements')).toBe(true);
    expect(isMoneyAreaRefused('oms_readonly', '/api/billing/plans')).toBe(true);
    expect(isMoneyExportRefused('oms_readonly', '/api/oms/orders/export')).toBe(true);
  });
});
