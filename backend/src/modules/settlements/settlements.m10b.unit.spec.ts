import 'reflect-metadata';

import { MODULE_METADATA } from '@nestjs/common/constants';

import { Milestone9EligibilitySource } from '../finance/eligibility/settlement-eligibility.source';
import { FinanceModule } from '../finance/finance.module';
import { EligibilitySource, EligibleItem, EligibleItemRef, refKey, SETTLEMENT_ELIGIBILITY_SOURCE } from './eligibility-source';
import { builderPick, eligibilityPeriod, feeNotFixed } from './settlement-builder';
import { SettlementsModule } from './settlements.module';
import { SettlementsService } from './settlements.service';

function item(sourceId: string, flags: string[] = []): EligibleItem {
  return {
    sourceType: 'oms_order',
    sourceId,
    lineType: 'oms_order',
    companyId: 'c-1',
    currency: 'USD',
    description: `Order ${sourceId}`,
    occurredAt: new Date('2026-12-01T10:00:00Z'),
    codAmount: '20.00',
    fulfillmentFee: flags.includes('fee_not_fixed') ? undefined : '2.00',
    ruleSnapshot: { flags },
  };
}

describe('FIN-0094 draft builder rules (D-107, D-108, D-110)', () => {
  it('FIN-0094 the builder takes every eligible item and leaves out one whose fee is not fixed', () => {
    const pick = builderPick([item('a'), item('b', ['fee_not_fixed']), item('c', ['date_missing'])]);
    expect(pick.take.map((i) => i.sourceId)).toEqual(['a', 'c']);
    expect(pick.skipped.map((i) => i.sourceId)).toEqual(['b']);
    expect(feeNotFixed(item('x', ['fee_not_fixed', 'unmeasured_lines']))).toBe(true);
    expect(feeNotFixed({ ...item('y'), ruleSnapshot: {} })).toBe(false);
  });

  it('FIN-0094 a settlement period includes its last day: eligibility gets the next day as its exclusive end', () => {
    const p = eligibilityPeriod({ periodFrom: new Date('2026-12-01T00:00:00Z'), periodTo: new Date('2026-12-04T00:00:00Z') });
    expect(p.from?.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(p.to?.toISOString()).toBe('2026-12-05T00:00:00.000Z');
    expect(eligibilityPeriod({ periodFrom: null, periodTo: null })).toEqual({ from: null, to: null });
  });

  it('FIN-0094 the app injects Milestone 9 eligibility as the settlement source', () => {
    const imports = Reflect.getMetadata(MODULE_METADATA.IMPORTS, SettlementsModule) as unknown[];
    expect(imports).toContain(FinanceModule);
    const providers = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, SettlementsModule) as Array<{ provide?: unknown; useExisting?: unknown }>;
    const bound = providers.find((p) => p && typeof p === 'object' && p.provide === SETTLEMENT_ELIGIBILITY_SOURCE);
    expect(bound?.useExisting).toBe(Milestone9EligibilitySource);
    expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, FinanceModule)).toContain(Milestone9EligibilitySource);
  });

  it('FIN-0094 many items are resolved with one eligibility read when the source supports it', async () => {
    const calls = { many: 0, one: 0 };
    const batch: EligibilitySource = {
      list: async () => [],
      resolve: async () => {
        calls.one += 1;
        return null;
      },
      resolveMany: async (_c: string, refs: EligibleItemRef[]) => {
        calls.many += 1;
        return new Map(refs.map((r) => [refKey(r), r.sourceId === 'a' ? item('a') : null]));
      },
    };
    const svc = new SettlementsService({} as never, {} as never, batch);
    const refs: EligibleItemRef[] = [
      { sourceType: 'oms_order', sourceId: 'a' },
      { sourceType: 'oms_order', sourceId: 'b' },
    ];
    const got = await (svc as unknown as { resolveAll: (c: string, r: EligibleItemRef[]) => Promise<Map<string, EligibleItem | null>> }).resolveAll('c-1', refs);
    expect(calls).toEqual({ many: 1, one: 0 });
    expect(got.get('oms_order:a')?.sourceId).toBe('a');
    expect(got.get('oms_order:b')).toBeNull();

    const single: EligibilitySource = { list: async () => [], resolve: async (_c, r) => (r.sourceId === 'a' ? item('a') : null) };
    const svc2 = new SettlementsService({} as never, {} as never, single);
    const got2 = await (svc2 as unknown as { resolveAll: (c: string, r: EligibleItemRef[]) => Promise<Map<string, EligibleItem | null>> }).resolveAll('c-1', refs);
    expect(got2.get('oms_order:a')?.sourceId).toBe('a');
    expect(got2.get('oms_order:b')).toBeNull();
  });
});
