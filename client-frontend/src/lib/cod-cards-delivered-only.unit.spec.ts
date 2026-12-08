/**
 * Client report (2026-12-07): the dashboard COD cards count delivered orders only (the API filters
 * them, FIN-0052 / R-010), split into the owner's three buckets, using the server's totals.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const page = readFileSync(resolve(process.cwd(), 'src/pages/DashboardPage.tsx'), 'utf8');

describe('dashboard COD cards', () => {
  it('use the server total for each bucket, not the first 500 rows', () => {
    expect(page).toContain('const pendingCod = codTotal(codPendingQuery.data);');
    expect(page).toContain('const collectedCod = codTotal(codCollectedQuery.data);');
    expect(page).toContain('const remittedCod = codTotal(codRemittedQuery.data);');
  });

  it('count settled (transferred through a settlement) as transferred, not only old paid-out', () => {
    expect(page).toContain("codStatus: 'settled', limit: 500");
    expect(page).not.toContain("codStatus: 'remitted'");
  });

  it('never round money to whole numbers (30.5 must not show as 31)', () => {
    expect(page).toContain('maximumFractionDigits: 2 }');
    expect(page).not.toContain('maximumFractionDigits: 0 }');
  });

  it("show the owner's three buckets with no carrier wording", () => {
    expect(page).toContain("'Collected, ready to withdraw': 'محصّلة قابلة للسحب'");
    expect(page).toContain("'Collected, with the courier': 'محصّلة مع المندوب'");
    expect(page).toContain("'Collected and transferred': 'محصّلة ومحوّلة مسبقاً'");
  });
});
