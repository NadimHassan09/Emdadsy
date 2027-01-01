/**
 * M2-01 — warehouse filter on the Inventory page: request rules on the stock-by-product API.
 * The database totals (All = sum of warehouses, export = screen, client limits) are in
 * src/integration-tests/inventory-warehouse-filter.integration.ts.
 */
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Prisma } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StockQueryDto } from './dto/stock-query.dto';
import { buildStockByProductSqlContext } from './stock-by-product.query';

const WH = '3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const CO = '00000000-0000-4000-8000-000000000001';

const admin: AuthPrincipal = {
  id: 'u1',
  role: 'super_admin',
  companyId: null,
  tenantScope: 'all',
  authorizedCompanyIds: [],
};

const companyAccess = new CompanyAccessService({} as PrismaService);
const prisma = {} as PrismaService;

async function dtoErrors(query: Record<string, unknown>) {
  const dto = plainToInstance(StockQueryDto, query);
  return { dto, errors: await validate(dto) };
}

/** Render the SQL text with its values inlined, to read which conditions were added. */
function sqlText(sql: Prisma.Sql): string {
  return sql.strings.reduce((acc, s, i) => acc + s + (i < sql.values.length ? String(sql.values[i]) : ''), '');
}

describe('M2-01 C5 — warehouseId on the stock list request', () => {
  it('a real warehouse id is accepted', async () => {
    const { dto, errors } = await dtoErrors({ warehouseId: WH });
    expect(errors).toEqual([]);
    expect(dto.warehouseId).toBe(WH);
  });

  it('an empty warehouseId means "All"', async () => {
    const { dto, errors } = await dtoErrors({ warehouseId: '' });
    expect(errors).toEqual([]);
    expect(dto.warehouseId).toBeUndefined();
  });

  it.each(['all', 'null', 'WH-001', '123'])('a malformed warehouseId "%s" is refused', async (bad) => {
    const { errors } = await dtoErrors({ warehouseId: bad });
    expect(errors.map((e) => e.property)).toContain('warehouseId');
  });
});

describe('M2-01 C1/C4 — the stock query', () => {
  it('"All" adds no warehouse condition', async () => {
    const ctx = await buildStockByProductSqlContext(prisma, companyAccess, admin, new StockQueryDto());
    expect(sqlText(ctx.where)).not.toContain('warehouse_id');
    expect(ctx.warehouseId).toBeUndefined();
  });

  it('a chosen warehouse limits the rows to it', async () => {
    const q = Object.assign(new StockQueryDto(), { warehouseId: WH });
    const ctx = await buildStockByProductSqlContext(prisma, companyAccess, admin, q);
    expect(sqlText(ctx.where)).toContain(`cs.warehouse_id = ${WH}`);
    expect(ctx.warehouseId).toBe(WH);
  });

  it('C4: a client-limited admin stays limited to their client with or without a warehouse', async () => {
    const limited: AuthPrincipal = {
      ...admin,
      role: 'wh_manager',
      companyId: CO,
      tenantScope: 'restricted',
      authorizedCompanyIds: [CO],
    };
    for (const warehouseId of [undefined, WH]) {
      const q = Object.assign(new StockQueryDto(), { warehouseId });
      const ctx = await buildStockByProductSqlContext(prisma, companyAccess, limited, q);
      expect(sqlText(ctx.where)).toContain(`cs.company_id = ${CO}`);
    }
  });

  it('B3: warehouse, client and search are all applied together', async () => {
    const q = Object.assign(new StockQueryDto(), { warehouseId: WH, companyId: CO, sku: 'SKU-9' });
    const where = sqlText((await buildStockByProductSqlContext(prisma, companyAccess, admin, q)).where);
    expect(where).toContain(`cs.warehouse_id = ${WH}`);
    expect(where).toContain(`cs.company_id = ${CO}`);
    expect(where).toContain('p.sku ILIKE %SKU-9%');
  });
});

describe('sold-out products on the stock list (client report 2027-01-01)', () => {
  const where = async (query: Record<string, unknown>) =>
    sqlText(
      (await buildStockByProductSqlContext(prisma, companyAccess, admin, Object.assign(new StockQueryDto(), query)))
        .where,
    );

  it('without includeZero only products with pieces in the warehouse are listed', async () => {
    expect(await where({})).toContain('cs.quantity_on_hand > 0');
    expect(await where({ includeZero: false })).toBe(await where({}));
  });

  it('includeZero also lists products that ran out, but not archived ones', async () => {
    const sql = await where({ includeZero: true });
    expect(sql).toContain("(cs.quantity_on_hand > 0 OR p.status <> 'archived'::product_status)");
  });

  it('includeZero keeps the client limit and the other filters', async () => {
    const sql = await where({ includeZero: true, companyId: CO, warehouseId: WH, sku: 'SKU-9' });
    expect(sql).toContain(`cs.company_id = ${CO}`);
    expect(sql).toContain(`cs.warehouse_id = ${WH}`);
    expect(sql).toContain('p.sku ILIKE %SKU-9%');
  });

  it.each([
    ['true', true],
    ['false', false],
    ['', undefined],
  ])('the request value "%s" is read as %s', async (raw, parsed) => {
    const { dto, errors } = await dtoErrors({ includeZero: raw });
    expect(errors).toEqual([]);
    expect(dto.includeZero).toBe(parsed);
  });
});
