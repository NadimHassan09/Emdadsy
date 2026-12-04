/** Milestone 13 (FIN-0145, D-121): client invoice and balance pages are hidden after go-live. */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '..');
const read = (p: string) => readFileSync(join(SRC, p), 'utf8');

describe('Milestone 13 client retirement', () => {
  it('FIN-0145 the invoices and finances routes redirect to Settlements once it is live', () => {
    const app = read('App.tsx');
    for (const page of ['ClientFinancesPage', 'InvoicesPage', 'BillingInvoiceDetailPage']) {
      expect(app).toContain(`<LegacyMoneyRoute><${page} /></LegacyMoneyRoute>`);
    }
    expect(read('components/LegacyMoney.tsx')).toContain('<Navigate to="/settlements" replace />');
  });

  it('FIN-0174 the menu, search and dashboard drop the old money entries, so no payout can be requested', () => {
    const layout = read('components/PortalLayout.tsx');
    expect(layout).toContain('const financesItem = legacyMoney.visible ? financesEntry : undefined;');
    expect(layout).toContain("legacyMoney.visible || (d.to !== '/finances' && d.to !== '/invoices')");
    expect(read('pages/DashboardPage.tsx')).toContain('enabled: legacyMoney.visible,');
  });
});
