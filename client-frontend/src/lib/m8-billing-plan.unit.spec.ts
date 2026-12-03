/** Milestone 8: client billing page (FIN-0144) and the suspended read-only portal (FIN-0215). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { describeClientRule, usageTotalFees } from './billing-rates';
import { buildBillingRestrictionCopy } from './client-billing-restriction';

const page = () => readFileSync(resolve(__dirname, '../pages/BillingPage.tsx'), 'utf8');

describe('Milestone 8 client billing', () => {
  it('FIN-0144 each order type rate is described in words, in English and Arabic', () => {
    const rule = { basePrice: '2.00', baseWeightKg: '5', baseUnits: '3', weightStepKg: '5', weightStepPrice: '1.00', unitStep: '3', unitStepPrice: '1.00' };
    expect(describeClientRule(rule)).toBe('$2.00 up to 5 kg and 3 units; +$1.00 per started 5 kg; +$1.00 per started 3 units');
    expect(describeClientRule({ basePrice: 1 })).toBe('$1.00 up to 0 kg and 0 units');
    expect(describeClientRule(null)).toBe('Not set');
    expect(describeClientRule(rule, true)).toContain('$2.00');
    expect(usageTotalFees([
      { type: 'oms', orders: 1, units: '2', weightKg: '12', fulfillmentFees: '4.00' },
      { type: 'inbound', orders: 1, units: '1', weightKg: '1', fulfillmentFees: '2.50' },
    ])).toBe('6.50');
  });

  it('FIN-0144 the billing page shows rates, COD fee, next billing date and usage, never carrier cost', () => {
    const src = page();
    expect(src).toContain('data-testid="client-plan-rates"');
    expect(src).toContain('data-testid="client-plan-cod-fee"');
    expect(src).toContain('summary?.nextBillingDate');
    expect(src).toContain('summary?.usage');
    expect(src).not.toMatch(/carrierCost|margin/i);
  });

  it('FIN-0215 a suspended company sees a read-only banner and cannot create', () => {
    const en = buildBillingRestrictionCopy('suspended', null, false);
    expect(en.showBanner).toBe(true);
    expect(en.title).toBe('Account suspended (read only)');
    expect(en.description).toMatch(/cannot create new orders, products or requests/);
    expect(buildBillingRestrictionCopy('suspended', null, true).title).toBe('الحساب موقوف (قراءة فقط)');
    const hook = readFileSync(resolve(__dirname, '../hooks/useClientOperationalAccess.ts'), 'utf8');
    expect(hook).toContain("accountStatus === 'suspended'");
  });
});
