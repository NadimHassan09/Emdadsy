/** Admin finance pages: display logic, labels and menus (I2, I3, I4, I5, I6, E11). */
import { describe, expect, it } from 'vitest';

import { SECTION_SUB_NAV_CONFIGS } from './section-sub-nav';

async function view(): Promise<any> {
  try {
    return await import('./settlement-view');
  } catch {
    throw new Error('MISSING FEATURE: src/lib/settlement-view.ts does not exist yet');
  }
}

describe('I2 row colours on the admin settlement page', () => {
  it('red when the carrier charged more than the Imdad fee', async () => {
    expect((await view()).settlementRowTone({ imdadFeeUsd: '3.00', carrierCostUsd: '3.50', flags: [] })).toBe('danger');
  });
  it('yellow when the carrier cost or the Imdad fee is missing', async () => {
    const v = await view();
    expect(v.settlementRowTone({ imdadFeeUsd: '3.00', carrierCostUsd: null, flags: [] })).toBe('warning');
    expect(v.settlementRowTone({ imdadFeeUsd: null, carrierCostUsd: '2.00', flags: ['missing_shipping_fee'] })).toBe('warning');
  });
  it('no colour when the margin is fine', async () => {
    expect((await view()).settlementRowTone({ imdadFeeUsd: '3.00', carrierCostUsd: '2.00', flags: [] })).toBe('none');
  });
});

describe('I3 summary agrees with the tables', () => {
  it('a summary that does not match the lines is reported', async () => {
    const v = await view();
    const lines = [{ kind: 'oms', net: '5.00' }, { kind: 'oms', net: '-4.00' }];
    expect(v.summaryMatchesLines({ net: '1.00' }, lines)).toBe(true);
    expect(v.summaryMatchesLines({ net: '2.00' }, lines)).toBe(false);
  });
});

describe('I4 every new label exists in Arabic and English', () => {
  it('no missing or empty translations', async () => {
    const { SETTLEMENT_LABELS } = await view();
    const entries = Object.entries(SETTLEMENT_LABELS as Record<string, { en: string; ar: string }>);
    expect(entries.length).toBeGreaterThan(20);
    for (const [key, t] of entries) {
      expect(t.en?.trim(), `${key} en`).toBeTruthy();
      expect(t.ar?.trim(), `${key} ar`).toBeTruthy();
      expect(/[؀-ۿ]/.test(t.ar), `${key} ar is Arabic`).toBe(true);
    }
  });
});

describe('I6 / E11 warnings before high-impact actions', () => {
  it('settle and reverse warnings say Emdad cannot verify payments', async () => {
    const { SETTLEMENT_LABELS } = await view();
    expect(SETTLEMENT_LABELS.settleWarning.en).toMatch(/cannot verify/i);
    expect(SETTLEMENT_LABELS.reverseWarning.en).toMatch(/only reverse/i);
    expect(SETTLEMENT_LABELS.reverseWarning.en).toMatch(/correction settlement/i);
  });
  it('the COD confirmation names the status change', async () => {
    const { SETTLEMENT_LABELS } = await view();
    expect(SETTLEMENT_LABELS.codConfirmAvailable.en).toMatch(/available/i);
    expect(SETTLEMENT_LABELS.codConfirmAvailable.ar).toBeTruthy();
  });
});

describe('I5 menus', () => {
  it('Billing shows Plans only', () => {
    const billing = SECTION_SUB_NAV_CONFIGS.find((c) => c.ariaLabelKey === 'Billing navigation');
    expect(billing?.items.map((i) => i.to)).toEqual(['/billing/plans']);
  });

  it('Finance shows the dashboard and settlements only, and old links redirect', async () => {
    const v = await view();
    expect(v.FINANCE_NAV_ITEMS.map((i: { to: string }) => i.to)).toEqual(['/finance/dashboard', '/finance/settlements']);
    for (const old of ['/finance/overview', '/finance/accounts', '/finance/transactions', '/finance/cod', '/finance/payouts', '/finance/float', '/finance/policies', '/billing/dashboard', '/billing/invoices']) {
      expect(v.LEGACY_FINANCE_REDIRECTS[old], old).toBeTruthy();
    }
  });
});
