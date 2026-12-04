/**
 * Milestone 15: resource volume is informational (FIN-0151; D-009, D-030 item 10, D-060) and the
 * automatic exchange rate is retired (FIN-0221; D-023, D-061).
 *
 * The volume cases call `BillingUsageService` (behind the admin plan storage panel and the client
 * billing page's warehouse capacity card) and `BillingAutomationService.storageUsage` (behind the admin
 * invoice "Show storage used" button, `GET /billing/storage-usage`). The rate case calls
 * `readManagedUsdToSypRate`, which every SYP conversion uses.
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';

import { Prisma, PrismaClient } from '@prisma/client';

import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { BillingAutomationService } from '../../modules/billing/billing-automation.service';
import { BillingUsageService } from '../../modules/billing/billing-usage.service';
import { readManagedUsdToSypRate, toAccountAmount } from '../../modules/financial/account-currency';
import { ShippingFxService } from '../../modules/shipping/shipping-fx.service';

import { FINANCE_TEST_COMPANY_ID } from './finance-fixtures';

type Case = { name: string; run: () => Promise<void> };

export function m15Cases(prisma: PrismaClient): Case[] {
  const usage = new BillingUsageService(prisma as never);
  const automation = new BillingAutomationService(
    prisma as never,
    new CompanyAccessService(prisma as never),
    {} as never,
  );
  const superAdmin = { id: 'm15', role: 'super_admin', companyId: null, tenantScope: 'all', authorizedCompanyIds: [] } as never;

  /** Two stocked products: one measured (0.2 m3 each), one without a width. */
  async function stock() {
    const tag = randomUUID().slice(0, 8).toUpperCase();
    const location = await prisma.location.findFirstOrThrow({
      where: { status: 'active' },
      select: { id: true, warehouseId: true },
    });
    const measured = await prisma.product.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        name: `M15 measured ${tag}`,
        sku: `M15-A-${tag}`,
        weightKg: new Prisma.Decimal('2'),
        lengthCm: new Prisma.Decimal('100'),
        widthCm: new Prisma.Decimal('50'),
        heightCm: new Prisma.Decimal('40'),
        volumeCbm: new Prisma.Decimal('0.2'),
      },
      select: { id: true, sku: true },
    });
    const unmeasured = await prisma.product.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        name: `M15 no width ${tag}`,
        sku: `M15-B-${tag}`,
        weightKg: new Prisma.Decimal('1'),
        lengthCm: new Prisma.Decimal('30'),
        heightCm: new Prisma.Decimal('30'),
      },
      select: { id: true, sku: true },
    });
    for (const [productId, qty] of [
      [measured.id, 10],
      [unmeasured.id, 4],
    ] as const) {
      await prisma.$executeRaw`
        INSERT INTO current_stock (id, company_id, product_id, location_id, warehouse_id, quantity_on_hand)
        VALUES (${randomUUID()}::uuid, ${FINANCE_TEST_COMPANY_ID}::uuid, ${productId}::uuid,
                ${location.id}::uuid, ${location.warehouseId}::uuid, ${qty})
      `;
    }
    const cleanup = async () => {
      await prisma.currentStock.deleteMany({ where: { productId: { in: [measured.id, unmeasured.id] } } });
      await prisma.product.deleteMany({ where: { id: { in: [measured.id, unmeasured.id] } } });
    };
    return { measured, unmeasured, cleanup };
  }

  return [
    {
      name: 'FIN-0151 consumption is computed from stock; a product without dimensions counts 0 and is flagged',
      run: async () => {
        const before = await usage.getCompanyUsage(FINANCE_TEST_COMPANY_ID);
        const s = await stock();
        try {
          const after = await usage.getCompanyUsage(FINANCE_TEST_COMPANY_ID);
          // 10 x 0.2 m3 = 2 m3; the unmeasured product adds no volume but its weight still counts.
          assert.equal(after.volumeCbm.sub(before.volumeCbm).toString(), '2');
          assert.equal(after.weightKg.sub(before.weightKg).toString(), '24');
          const flagged = after.missingDimensionProducts.find((p) => p.productId === s.unmeasured.id);
          assert.deepEqual(flagged && { sku: flagged.sku, quantity: flagged.quantity }, { sku: s.unmeasured.sku, quantity: 4 });
          assert.equal(after.missingDimensionProducts.some((p) => p.productId === s.measured.id), false);

          const snapshot = await usage.getCompanyStorageSnapshot(FINANCE_TEST_COMPANY_ID);
          assert.equal(snapshot.usedStorageCbm.toString(), after.volumeCbm.toString());
          assert.ok(snapshot.missingDimensionProducts?.some((p) => p.productId === s.unmeasured.id));
        } finally {
          await s.cleanup();
        }
      },
    },
    {
      name: 'FIN-0151 the admin storage preview lists consumption and flags, with no price, amount or invoice line type',
      run: async () => {
        const s = await stock();
        try {
          const r = (await automation.storageUsage(superAdmin, FINANCE_TEST_COMPANY_ID)) as Record<string, unknown> & {
            lines: { sku: string; cbm: number; missingDimensions: boolean }[];
            missingDimensionCount: number;
          };
          const a = r.lines.find((l) => l.sku === s.measured.sku);
          const b = r.lines.find((l) => l.sku === s.unmeasured.sku);
          assert.equal(a?.cbm, 2);
          assert.equal(a?.missingDimensions, false);
          assert.equal(b?.cbm, 0);
          assert.equal(b?.missingDimensions, true);
          assert.ok(r.missingDimensionCount >= 1);
          assert.equal(r.informational, true);
          for (const key of ['rateUsd', 'amount', 'chargeLineType']) {
            assert.equal(key in r, false, `${key} must not be in the storage preview`);
          }
        } finally {
          await s.cleanup();
        }
      },
    },
    {
      name: 'FIN-0221 FIN-0034 an SYP carrier cost converts with the rate an admin entered; an old automatic rate is history only',
      run: async () => {
        const id = ShippingFxService.ROW_ID;
        const saved = await prisma.shippingFxSettings.findUnique({ where: { id } });
        try {
          await prisma.shippingFxSettings.upsert({
            where: { id },
            create: { id, mode: 'automatic', manualRate: null, lastAutoRate: new Prisma.Decimal(13000), lastAutoAt: new Date() },
            update: { mode: 'automatic', manualRate: null, lastAutoRate: new Prisma.Decimal(13000), lastAutoAt: new Date() },
          });
          assert.equal(await readManagedUsdToSypRate(prisma as never), null);
          const fx = new ShippingFxService(prisma as never, { logBestEffort: async () => undefined } as never);
          const view = await fx.getSettings();
          assert.equal(view.usable, false);
          assert.equal(view.retiredAutomaticRate?.rate, 13000);
          assert.equal(await fx.usableRate(), null);

          await prisma.shippingFxSettings.update({ where: { id }, data: { manualRate: new Prisma.Decimal(12500) } });
          const managed = await readManagedUsdToSypRate(prisma as never);
          assert.deepEqual(managed, { rate: 12500, source: 'manual' });
          // A carrier cost of 25,000 old SYP becomes 2 USD with the admin rate (FIN-0213 conversion path).
          const usd = toAccountAmount('25000', 'SYP', managed);
          assert.equal(usd?.amount.toString(), '2');
          assert.equal(usd?.fxSource, 'manual');
          assert.equal((await fx.usableRate())?.rate, 12500);
        } finally {
          if (saved) {
            const { id: _id, ...rest } = saved;
            await prisma.shippingFxSettings.update({ where: { id }, data: rest });
          } else {
            await prisma.shippingFxSettings.deleteMany({ where: { id } });
          }
        }
      },
    },
  ];
}
