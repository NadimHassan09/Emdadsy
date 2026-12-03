/**
 * Milestone 15: resource volume is informational only (FIN-0151; D-009, D-030 item 10, D-060).
 * Consumption = on-hand stock x product volume; a product without dimensions counts 0 and is listed,
 * never guessed; nothing turns volume into money.
 */
import { Prisma } from '@prisma/client';

import { BillingAutomationService } from './billing-automation.service';
import { BillingUsageService, summarizeStockVolume } from './billing-usage.service';

const rows = [
  { product_id: 'p1', sku: 'M15-A', name: 'Measured', qty: '5', weight_kg: '2', length_cm: '100', width_cm: '100', height_cm: '100', volume_cbm: '1' },
  { product_id: 'p2', sku: 'M15-B', name: 'No width', qty: '10', weight_kg: '1', length_cm: '50', width_cm: null, height_cm: '50', volume_cbm: null },
  { product_id: 'p3', sku: 'M15-C', name: 'Zero height', qty: '3', weight_kg: null, length_cm: '10', width_cm: '10', height_cm: '0', volume_cbm: '0' },
  { product_id: 'p4', sku: 'M15-D', name: 'Volume not stored', qty: '2', weight_kg: '1', length_cm: '100', width_cm: '50', height_cm: '40', volume_cbm: null },
];

describe('Milestone 15 resource volume (FIN-0151)', () => {
  it('FIN-0151 consumption is stock x product volume; products without dimensions count 0 and are flagged', () => {
    const s = summarizeStockVolume(rows);
    // 5 x 1 + 2 x 0.2 = 5.4 m3; the two unmeasured products add nothing.
    expect(s.volumeCbm.toString()).toBe('5.4');
    expect(s.weightKg.toString()).toBe('22');
    expect(s.productsInStock).toBe(4);
    expect(s.missingDimensionProducts.map((p) => p.sku)).toEqual(['M15-B', 'M15-C']);
    expect(s.missingDimensionProducts[0]).toEqual({ productId: 'p2', sku: 'M15-B', name: 'No width', quantity: 10 });
    expect(s.lines.find((l) => l.productId === 'p2')?.lineCbm.toString()).toBe('0');
  });

  it('FIN-0151 company usage reports the products without dimensions next to the used volume', async () => {
    const service = new BillingUsageService({ $queryRaw: async () => rows } as never);
    const usage = await service.getCompanyUsage('c');
    expect(usage.volumeCbm.toString()).toBe('5.4');
    expect(usage.missingDimensionProducts).toHaveLength(2);
    const snapshot = await new BillingUsageService({
      $queryRaw: async () => rows,
      billingPlan: { findFirst: async () => ({ reservedVolume: new Prisma.Decimal(10) }) },
    } as never).getCompanyStorageSnapshot('c');
    expect(snapshot.usedStorageCbm.toString()).toBe('5.4');
    expect(snapshot.storageUsagePercent).toBe(54);
    expect(snapshot.missingDimensionProducts?.map((p) => p.sku)).toEqual(['M15-B', 'M15-C']);
  });

  it('FIN-0151 the admin storage preview is informational: no rate, no amount, no invoice line type', async () => {
    const svc = new BillingAutomationService(
      {
        company: { findUnique: async () => ({ id: 'c', name: 'Co' }) },
        $queryRaw: async () => rows,
        billingChargeRule: { findUnique: async () => ({ enabled: true, baseFee: new Prisma.Decimal(25) }) },
      } as never,
      { assertCompanyAccess: () => undefined } as never,
      {} as never,
    );
    const r = (await svc.storageUsage({} as never, 'c')) as Record<string, unknown> & {
      lines: { missingDimensions: boolean; warning: string | null; cbm: number }[];
    };
    expect(r.totalCbm).toBe(5.4);
    expect(r.informational).toBe(true);
    expect(r.missingDimensionCount).toBe(2);
    expect(r).not.toHaveProperty('rateUsd');
    expect(r).not.toHaveProperty('amount');
    expect(r).not.toHaveProperty('chargeLineType');
    expect(r.lines[1].missingDimensions).toBe(true);
    expect(r.lines[1].warning).toMatch(/Missing dimensions/);
    expect(r.lines[1].cbm).toBe(0);
  });
});
