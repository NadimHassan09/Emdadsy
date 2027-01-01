/**
 * M2-01 — Inventory warehouse filter, checked against a real database.
 *
 * Two warehouses hold stock of the same product. "All" (no warehouseId) must show
 * one summed row, each warehouse its own share, the export the same rows as the
 * screen, and a client-limited admin only their client.
 *
 * Run: npm run test:integration:inventory-warehouses (needs a migrated + seeded DB).
 */
import { randomUUID } from 'node:crypto';
import { strict as assert } from 'node:assert';

import { PrismaClient } from '@prisma/client';

import { AuthPrincipal } from '../common/auth/current-user.types';
import { CompanyAccessService } from '../common/company-access/company-access.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { StockQueryDto } from '../modules/inventory/dto/stock-query.dto';
import { InventoryService } from '../modules/inventory/inventory.service';

type TestCase = { name: string; run: () => Promise<void> };

const raw = new PrismaClient();
const prisma = raw as unknown as PrismaService;
const service = new InventoryService(
  prisma,
  null as never,
  new CompanyAccessService(prisma),
  null as never,
  null as never,
  null as never,
);

const tag = Date.now().toString(36).toUpperCase();
const ids = {
  companyA: '',
  companyB: '',
  whA: '',
  whB: '',
  locA: '',
  locB: '',
  productA: '',
  productB: '',
  productSoldOut: '',
  productArchived: '',
};

const globalAdmin = (): AuthPrincipal => ({
  id: randomUUID(),
  role: 'super_admin',
  companyId: null,
  tenantScope: 'all',
  authorizedCompanyIds: [],
});

const limitedAdmin = (): AuthPrincipal => ({
  id: randomUUID(),
  role: 'wh_manager',
  companyId: ids.companyA,
  tenantScope: 'restricted',
  authorizedCompanyIds: [ids.companyA],
});

function query(extra: Partial<StockQueryDto> = {}): StockQueryDto {
  return Object.assign(new StockQueryDto(), { sku: `M201-`, limit: 50, offset: 0 }, extra, {
    // Only this run's products: every SKU ends with the run tag.
    productSearch: tag,
  });
}

async function addStock(
  companyId: string,
  productId: string,
  locationId: string,
  warehouseId: string,
  onHand: number,
  reserved: number,
) {
  await raw.$executeRaw`
    INSERT INTO current_stock
      (company_id, product_id, location_id, warehouse_id, quantity_on_hand, quantity_reserved)
    VALUES
      (${companyId}::uuid, ${productId}::uuid, ${locationId}::uuid, ${warehouseId}::uuid,
       ${onHand}::numeric, ${reserved}::numeric)
  `;
}

async function setUp() {
  const seeded = await raw.company.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } });
  if (!seeded) throw new Error('No seeded company found; run npm run db:seed first.');
  ids.companyA = seeded.id;
  const companyB = await raw.company.create({
    data: { name: `M2-01 client B ${tag}`, contactEmail: `m201-${tag.toLowerCase()}@example.test` },
  });
  ids.companyB = companyB.id;

  const whA = await raw.warehouse.create({
    data: { name: `M2-01 A ${tag}`, code: `M201A-${tag}`, city: 'Aleppo' },
  });
  const whB = await raw.warehouse.create({
    data: { name: `M2-01 B ${tag}`, code: `M201B-${tag}`, city: 'Damascus' },
  });
  ids.whA = whA.id;
  ids.whB = whB.id;

  const locA = await raw.location.create({
    data: { warehouseId: whA.id, name: 'A-01', fullPath: `M201A-${tag}/A-01`, barcode: `M201A-${tag}-01` },
  });
  const locB = await raw.location.create({
    data: { warehouseId: whB.id, name: 'B-01', fullPath: `M201B-${tag}/B-01`, barcode: `M201B-${tag}-01` },
  });
  ids.locA = locA.id;
  ids.locB = locB.id;

  const productA = await raw.product.create({
    data: { companyId: ids.companyA, name: `M2-01 product A ${tag}`, sku: `M201-A-${tag}` },
  });
  const productB = await raw.product.create({
    data: { companyId: ids.companyB, name: `M2-01 product B ${tag}`, sku: `M201-B-${tag}` },
  });
  ids.productA = productA.id;
  ids.productB = productB.id;

  // Product A (client A) is stocked in both warehouses; product B (client B) only in B.
  await addStock(ids.companyA, ids.productA, ids.locA, ids.whA, 7, 2);
  await addStock(ids.companyA, ids.productA, ids.locB, ids.whB, 5, 1);
  await addStock(ids.companyB, ids.productB, ids.locB, ids.whB, 4, 0);

  // Sold out: client A had it in warehouse A and every piece left. An archived one must stay hidden.
  const soldOut = await raw.product.create({
    data: { companyId: ids.companyA, name: `M2-01 sold out ${tag}`, sku: `M201-SOLD-${tag}` },
  });
  const archived = await raw.product.create({
    data: {
      companyId: ids.companyA,
      name: `M2-01 archived ${tag}`,
      sku: `M201-ARCH-${tag}`,
      status: 'archived',
    },
  });
  ids.productSoldOut = soldOut.id;
  ids.productArchived = archived.id;
  await addStock(ids.companyA, ids.productSoldOut, ids.locA, ids.whA, 0, 0);
  await addStock(ids.companyA, ids.productArchived, ids.locA, ids.whA, 0, 0);
}

async function tearDown() {
  const productIds = [ids.productA, ids.productB, ids.productSoldOut, ids.productArchived].filter(Boolean);
  if (productIds.length) {
    await raw.currentStock.deleteMany({ where: { productId: { in: productIds } } });
    await raw.product.deleteMany({ where: { id: { in: productIds } } });
  }
  const locIds = [ids.locA, ids.locB].filter(Boolean);
  if (locIds.length) await raw.location.deleteMany({ where: { id: { in: locIds } } });
  const whIds = [ids.whA, ids.whB].filter(Boolean);
  if (whIds.length) await raw.warehouse.deleteMany({ where: { id: { in: whIds } } });
  if (ids.companyB) await raw.company.deleteMany({ where: { id: ids.companyB } });
}

function rowFor(items: Array<{ productId: string }>, productId: string) {
  const rows = items.filter((r) => r.productId === productId);
  assert.equal(rows.length, 1, 'one row per product');
  return rows[0] as unknown as { onHand: string; reserved: string; available: string };
}

const num = (s: string) => Number(s);

const tests: TestCase[] = [
  {
    name: 'C1: "All" shows one summed row per product; per-warehouse rows add up to it',
    run: async () => {
      const all = await service.stockByProductSummary(globalAdmin(), query());
      const a = await service.stockByProductSummary(globalAdmin(), query({ warehouseId: ids.whA }));
      const b = await service.stockByProductSummary(globalAdmin(), query({ warehouseId: ids.whB }));

      const allRow = rowFor(all.items, ids.productA);
      const aRow = rowFor(a.items, ids.productA);
      const bRow = rowFor(b.items, ids.productA);

      assert.deepEqual(
        [num(allRow.onHand), num(allRow.reserved), num(allRow.available)],
        [12, 3, 9],
      );
      assert.deepEqual([num(aRow.onHand), num(aRow.reserved), num(aRow.available)], [7, 2, 5]);
      assert.deepEqual([num(bRow.onHand), num(bRow.reserved), num(bRow.available)], [5, 1, 4]);
      for (const k of ['onHand', 'reserved', 'available'] as const) {
        assert.equal(num(aRow[k]) + num(bRow[k]), num(allRow[k]), `${k} adds up`);
      }

      assert.equal(all.total, 2, 'All: products A and B');
      assert.equal(a.total, 1, 'warehouse A: product A only');
      assert.equal(b.total, 2, 'warehouse B: products A and B');
    },
  },
  {
    name: 'C3: the export under "All" and under one warehouse has the same rows and totals as the screen',
    run: async () => {
      for (const warehouseId of [undefined, ids.whA, ids.whB]) {
        const screen = await service.stockByProductSummary(globalAdmin(), query({ warehouseId }));
        const exp = await service.exportStockByProduct(globalAdmin(), query({ warehouseId }), 'csv');
        assert.equal(exp.rowCount, screen.total, `row count (${warehouseId ?? 'All'})`);
        const csv = String(exp.body);
        for (const item of screen.items as Array<{ product: { sku: string }; onHand: string }>) {
          const line = csv.split(/\r?\n/).find((l) => l.includes(item.product.sku));
          assert.ok(line, `export has ${item.product.sku}`);
          assert.ok(
            line.split(',').map((c) => c.replace(/"/g, '')).includes(String(num(item.onHand))),
            `export on-hand for ${item.product.sku} matches the screen`,
          );
        }
      }
    },
  },
  {
    name: 'C4: an admin limited to one client sees only that client, under "All" and per warehouse',
    run: async () => {
      const all = await service.stockByProductSummary(limitedAdmin(), query());
      assert.deepEqual(
        all.items.map((r: { productId: string }) => r.productId),
        [ids.productA],
      );
      assert.equal(num(rowFor(all.items, ids.productA).onHand), 12);

      const b = await service.stockByProductSummary(limitedAdmin(), query({ warehouseId: ids.whB }));
      assert.deepEqual(
        b.items.map((r: { productId: string }) => r.productId),
        [ids.productA],
      );
      assert.equal(num(rowFor(b.items, ids.productA).onHand), 5);
    },
  },
  {
    name: 'C5: an unknown warehouse id gives an empty result, not an error',
    run: async () => {
      const res = await service.stockByProductSummary(
        globalAdmin(),
        query({ warehouseId: randomUUID() }),
      );
      assert.equal(res.total, 0);
      assert.equal(res.items.length, 0);
    },
  },
  {
    // Owner report (2026-12-07): the In stock / Low stock / Out of stock cards filter the whole list on
    // the server, and their counts cover every filtered product, not only one page.
    name: 'C6: stock-level cards filter and count the whole list (with the warehouse filter)',
    run: async () => {
      const all = await service.stockByProductSummary(globalAdmin(), query());
      assert.deepEqual(all.levelCounts, { all: 2, inStock: 1, lowStock: 1, outOfStock: 0 }, 'All: A has 9, B has 4');

      const low = await service.stockByProductSummary(globalAdmin(), query({ stockLevel: 'low_stock' }));
      assert.deepEqual(low.items.map((r: { productId: string }) => r.productId), [ids.productB]);
      assert.equal(low.total, 1);
      assert.deepEqual(low.levelCounts, all.levelCounts, 'the counts ignore the selected card');

      const inStock = await service.stockByProductSummary(globalAdmin(), query({ stockLevel: 'in_stock' }));
      assert.deepEqual(inStock.items.map((r: { productId: string }) => r.productId), [ids.productA]);

      const out = await service.stockByProductSummary(globalAdmin(), query({ stockLevel: 'out_of_stock' }));
      assert.equal(out.total, 0);
      assert.equal(out.items.length, 0);

      // Warehouse B: A has 4 available there, B has 4: both low.
      const b = await service.stockByProductSummary(globalAdmin(), query({ warehouseId: ids.whB, stockLevel: 'low_stock' }));
      assert.equal(b.total, 2);
      assert.deepEqual(b.levelCounts, { all: 2, inStock: 0, lowStock: 2, outOfStock: 0 });

      // A page smaller than the list still gets the full counts and the full filtered total.
      const page1 = await service.stockByProductSummary(globalAdmin(), query({ limit: 1, offset: 0 }));
      assert.equal(page1.items.length, 1);
      assert.deepEqual(page1.levelCounts, all.levelCounts);
    },
  },
  {
    // Client report (2027-01-01): a product disappeared from the Stock page when its stock reached zero.
    name: 'C7: includeZero keeps sold-out products in the list, the cards, the page and the export',
    run: async () => {
      const without = await service.stockByProductSummary(globalAdmin(), query());
      assert.equal(without.total, 2, 'the default is unchanged: the dashboard and the shops count products in stock');

      const all = await service.stockByProductSummary(globalAdmin(), query({ includeZero: true }));
      assert.equal(all.total, 3, 'A, B and the sold-out one; never the archived one');
      assert.deepEqual(all.levelCounts, { all: 3, inStock: 1, lowStock: 1, outOfStock: 1 });
      const sold = rowFor(all.items, ids.productSoldOut);
      assert.deepEqual([num(sold.onHand), num(sold.reserved), num(sold.available)], [0, 0, 0]);
      assert.equal(num(rowFor(all.items, ids.productA).onHand), 12, 'the other totals do not change');

      const out = await service.stockByProductSummary(
        globalAdmin(),
        query({ includeZero: true, stockLevel: 'out_of_stock' }),
      );
      assert.deepEqual(out.items.map((r: { productId: string }) => r.productId), [ids.productSoldOut]);
      assert.equal(out.total, 1);

      const whB = await service.stockByProductSummary(
        globalAdmin(),
        query({ includeZero: true, warehouseId: ids.whB }),
      );
      assert.equal(whB.total, 2, 'a warehouse that never held it does not list it');

      const exp = await service.exportStockByProduct(globalAdmin(), query({ includeZero: true }), 'csv');
      assert.equal(exp.rowCount, all.total, 'the export has the same rows as the screen');
      assert.ok(String(exp.body).includes(`M201-SOLD-${tag}`));
    },
  },
];

async function main() {
  let failed = 0;
  try {
    await setUp();
    for (const t of tests) {
      try {
        await t.run();
        console.log(`PASS ${t.name}`);
      } catch (err) {
        failed++;
        console.error(`FAIL ${t.name}`);
        console.error(err);
      }
    }
  } finally {
    await tearDown().catch((err) => console.error('Cleanup failed', err));
    await raw.$disconnect();
  }
  if (failed) {
    console.error(`${failed} of ${tests.length} failed`);
    process.exit(1);
  }
  console.log(`All ${tests.length} passed`);
}

void main();
