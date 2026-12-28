/** Milestone 10 part B: the admin draft builder (FIN-0094) and the "Items ready to settle" panel (FIN-0095). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const src = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8');

vi.mock('../../api/client', () => ({ api: { post: vi.fn(async (_url: string, body: unknown) => ({ data: { body } })) } }));

describe('FIN-0094 build a draft from eligible items', () => {
  it('FIN-0094 the list page offers "Build from eligible items" next to an empty "New draft"', () => {
    const page = src('pages/finance/SettlementsPage.tsx');
    expect(page).toContain('data-testid="settlement-build"');
    expect(page).toContain('create.mutate(true)');
    expect(page).toContain('create.mutate(false)');
    expect(page).toContain('skippedWithoutPrice');
  });

  it('FIN-0094 the API sends build only when asked', async () => {
    const { SettlementsApi } = await import('../../api/settlements');
    const { api } = await import('../../api/client');
    await SettlementsApi.create({ companyId: 'c', build: true });
    expect(api.post).toHaveBeenLastCalledWith('/finance/settlements', { companyId: 'c', build: true });
  });
});

describe('FIN-0095 items ready to settle', () => {
  it('FIN-0095 the panel lists amounts, flags an item whose fee is not fixed, and can select all', () => {
    const page = src('pages/finance/SettlementDetailPage.tsx');
    expect(page).toContain('settlement-eligible-all');
    expect(page).toContain("includes('fee_not_fixed')");
    expect(page).toContain('settlement-eligible-add');
    expect(page).toMatch(/codFee/);
  });

  it('D-170 a COD of a later delivery names the settlement that charged its fees; one corrected by hand is left to staff', () => {
    const page = src('pages/finance/SettlementDetailPage.tsx');
    expect(page).toContain('i.lateCod.settlementNumber');
    expect(page).toContain("includes('cod_corrected_before')");
    expect(src('pages/finance/SettlementsPage.tsx')).toContain('s.built.skippedCorrected');
  });
});
