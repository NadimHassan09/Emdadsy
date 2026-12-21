/** P-011 (2026-12-21): OMS read-only sees the order COD amount only; all other money stays hidden. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { canSeeCodAmount, canSeeMoney } from './rbac';

const source = (p: string) => readFileSync(resolve(process.cwd(), 'src', p), 'utf8');

describe('P-011 canSeeCodAmount RBAC helper (2026-12-21)', () => {
  it('P-011 returns true for oms_readonly and every money-visible role', () => {
    for (const role of ['oms_readonly', 'super_admin', 'wh_manager', 'finance', 'viewer', 'wh_operator']) {
      expect([role, canSeeCodAmount(role)]).toEqual([role, true]);
    }
  });

  it('P-011 returns false for wms_readonly and inventory_controller', () => {
    for (const role of ['wms_readonly', 'inventory_controller']) {
      expect([role, canSeeCodAmount(role)]).toEqual([role, false]);
    }
  });

  it('P-011 keeps canSeeMoney false for oms_readonly (and the other money-hidden roles)', () => {
    expect(canSeeMoney('oms_readonly')).toBe(false);
    expect(canSeeMoney('wms_readonly')).toBe(false);
    expect(canSeeMoney('inventory_controller')).toBe(false);
  });
});

describe('P-011 OMS list and order detail wiring (2026-12-21)', () => {
  it('P-011 OmsOrdersListPage gates the COD column on canSeeCodAmount', () => {
    const s = source('pages/OmsOrdersListPage.tsx');
    expect(s).toContain('canSeeCodAmount(user?.role)');
    expect(s).toMatch(/\.\.\.\(showCodColumn\s*\?\s*\[\s*[\s\S]{0,300}key: 'cod',\s*label: t\('COD', 'الدفع عند الاستلام'\)/);
  });

  it('P-011 OmsOrderDetailPage shows the read-only COD card (Payment + COD amount only) when !showMoney && showCodAmount', () => {
    const s = source('pages/OmsOrderDetailPage.tsx');
    expect(s).toContain('canSeeCodAmount(user?.role)');
    const cardMatch = s.match(/<Card padding="none" data-testid="order-cod-readonly-card">[\s\S]*?<\/Card>/);
    expect(cardMatch).not.toBeNull();
    const card = cardMatch![0];
    expect(card).toContain("tr('COD', 'الدفع عند الاستلام')");
    expect(card).toContain("tr('Payment', 'الدفع')");
    expect(card).toContain("tr('COD amount', 'مبلغ الدفع عند الاستلام')");
    expect(card).toContain('fmtMoney(order.codAmount, order.currency)');
    expect(card).not.toContain('سعر الشحن للعميل');
    expect(card).not.toContain('المجموع الفرعي');
    expect(card).not.toContain('عرض سعر الناقل');
    expect(card).not.toContain('<button');
  });
});
