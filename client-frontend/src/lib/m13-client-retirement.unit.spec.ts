/** Milestone 13 (FIN-0145, D-121): client invoice and balance pages are read-only history after go-live. */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '..');
const read = (p: string) => readFileSync(join(SRC, p), 'utf8');

describe('Milestone 13 client retirement', () => {
  it('FIN-0145 the invoices and finances routes show the read-only history notice', () => {
    const app = read('App.tsx');
    for (const page of ['ClientFinancesPage', 'InvoicesPage', 'BillingInvoiceDetailPage']) {
      expect(app).toContain(`<LegacyHistory><${page} /></LegacyHistory>`);
    }
  });

  it('FIN-0174 the payout request button is hidden once settlements are live', () => {
    expect(read('pages/ClientFinancesPage.tsx')).toMatch(/legacyRetired \? null : \(\s*<Button/);
  });
});
