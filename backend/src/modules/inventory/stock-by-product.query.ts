import { Prisma } from '@prisma/client';

import { readCompanyIdFilterRequired } from '../../common/auth/company-read-scope';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StockQueryDto } from './dto/stock-query.dto';
import {
  ledgerBusinessGroupKeySql,
  ledgerSignedQuantitySql,
} from './ledger-list.query';

const UUID_LIKE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type StockByProductSqlContext = {
  joins: Prisma.Sql;
  where: Prisma.Sql;
  warehouseId?: string;
  /** In stock / Low stock / Out of stock card (applied to the grouped available quantity). */
  stockLevel?: StockLevel;
};

export type StockLevel = 'in_stock' | 'low_stock' | 'out_of_stock';

/** Low stock is 1 to this many available units (the admin Inventory page rule). */
export const LOW_STOCK_MAX = 5;

/** Available quantity of one product row group (only stock rows in status available count). */
const AVAILABLE_SUM_SQL = Prisma.sql`COALESCE(SUM(cs.quantity_available) FILTER (WHERE cs.status = 'available'), 0)`;

function stockLevelHaving(level?: StockLevel): Prisma.Sql {
  if (level === 'out_of_stock') return Prisma.sql`HAVING ${AVAILABLE_SUM_SQL} <= 0`;
  if (level === 'low_stock') return Prisma.sql`HAVING ${AVAILABLE_SUM_SQL} > 0 AND ${AVAILABLE_SUM_SQL} <= ${LOW_STOCK_MAX}`;
  if (level === 'in_stock') return Prisma.sql`HAVING ${AVAILABLE_SUM_SQL} > ${LOW_STOCK_MAX}`;
  return Prisma.sql``;
}

export type StockByProductRow = {
  product_id: string;
  total_quantity: string;
  reserved_quantity: string;
  available_quantity: string;
  sku: string;
  name: string;
  uom: string;
  barcode: string | null;
  company_id: string;
  company_name: string;
  last_movement_at: Date | null;
  last_quantity_change: string | null;
  last_movement_type: string | null;
};

async function resolveInboundLedgerSliceSql(
  prisma: PrismaService,
  orderIds: string[],
): Promise<Prisma.Sql> {
  if (orderIds.length === 0) {
    return Prisma.sql`1 = 0`;
  }

  const legs = await prisma.inventoryLedger.findMany({
    where: {
      referenceType: 'inbound_order',
      referenceId: { in: orderIds },
      movementType: 'inbound_receive',
      toLocationId: { not: null },
    },
    select: { productId: true, lotId: true, toLocationId: true },
  });

  const slices = new Map<string, { productId: string; locationId: string; lotId: string | null }>();
  for (const r of legs) {
    if (!r.toLocationId) continue;
    const k = `${r.productId}|${r.lotId ?? '__null'}|${r.toLocationId}`;
    slices.set(k, {
      productId: r.productId,
      locationId: r.toLocationId,
      lotId: r.lotId,
    });
  }

  const values = [...slices.values()];
  if (values.length === 0) {
    return Prisma.sql`1 = 0`;
  }

  const orParts = values.map((s) => {
    if (s.lotId) {
      return Prisma.sql`(cs.product_id = ${s.productId}::uuid AND cs.location_id = ${s.locationId}::uuid AND cs.lot_id = ${s.lotId}::uuid)`;
    }
    return Prisma.sql`(cs.product_id = ${s.productId}::uuid AND cs.location_id = ${s.locationId}::uuid AND cs.lot_id IS NULL)`;
  });

  return Prisma.sql`(${Prisma.join(orParts, ' OR ')})`;
}

export async function buildStockByProductSqlContext(
  prisma: PrismaService,
  companyAccess: CompanyAccessService,
  user: AuthPrincipal,
  query: StockQueryDto,
): Promise<StockByProductSqlContext> {
  const companyId = readCompanyIdFilterRequired(companyAccess, user, query.companyId);

  const joins: Prisma.Sql[] = [
    Prisma.sql`INNER JOIN products p ON p.id = cs.product_id`,
    Prisma.sql`INNER JOIN companies c ON c.id = p.company_id`,
  ];

  // A sold-out product keeps its current_stock rows at zero, so it can still be listed with its history.
  const conditions: Prisma.Sql[] = [
    query.includeZero
      ? Prisma.sql`(cs.quantity_on_hand > 0 OR p.status <> 'archived'::product_status)`
      : Prisma.sql`cs.quantity_on_hand > 0`,
  ];
  if (companyId) {
    conditions.push(Prisma.sql`cs.company_id = ${companyId}::uuid`);
  }

  if (query.productId) {
    conditions.push(Prisma.sql`cs.product_id = ${query.productId}::uuid`);
  }
  if (query.warehouseId) {
    conditions.push(Prisma.sql`cs.warehouse_id = ${query.warehouseId}::uuid`);
  }

  if (query.locationId) {
    conditions.push(Prisma.sql`cs.location_id = ${query.locationId}::uuid`);
  } else {
    const locRaw = query.locationBarcodeOrId?.trim();
    if (locRaw) {
      if (UUID_LIKE.test(locRaw)) {
        conditions.push(Prisma.sql`cs.location_id = ${locRaw}::uuid`);
      } else {
        joins.push(Prisma.sql`INNER JOIN locations loc ON loc.id = cs.location_id`);
        const pattern = `%${locRaw}%`;
        conditions.push(
          Prisma.sql`(loc.barcode ILIKE ${pattern} OR loc.full_path ILIKE ${pattern})`,
        );
      }
    }
  }

  if (query.packageId) {
    conditions.push(Prisma.sql`cs.package_id = ${query.packageId}::uuid`);
  }

  if (query.lotNumber?.trim()) {
    joins.push(Prisma.sql`INNER JOIN lots lot ON lot.id = cs.lot_id`);
    const pattern = `%${query.lotNumber.trim()}%`;
    conditions.push(Prisma.sql`lot.lot_number ILIKE ${pattern}`);
  }

  if (query.sku?.trim()) {
    const pattern = `%${query.sku.trim()}%`;
    conditions.push(Prisma.sql`p.sku ILIKE ${pattern}`);
  }

  if (query.productName?.trim()) {
    const pattern = `%${query.productName.trim()}%`;
    conditions.push(Prisma.sql`p.name ILIKE ${pattern}`);
  }

  if (query.productBarcode?.trim()) {
    const pattern = `%${query.productBarcode.trim()}%`;
    conditions.push(Prisma.sql`p.barcode IS NOT NULL AND p.barcode ILIKE ${pattern}`);
  }

  if (query.productSearch?.trim()) {
    const pattern = `%${query.productSearch.trim()}%`;
    conditions.push(Prisma.sql`(p.name ILIKE ${pattern} OR p.sku ILIKE ${pattern})`);
  }

  if (query.inboundOrderId) {
    conditions.push(await resolveInboundLedgerSliceSql(prisma, [query.inboundOrderId]));
  } else if (query.inboundOrderNumber?.trim()) {
    const term = query.inboundOrderNumber.trim();
    const orders = await prisma.inboundOrder.findMany({
      where: {
        orderNumber: { contains: term, mode: 'insensitive' },
        companyId,
      },
      select: { id: true },
      take: 100,
    });
    conditions.push(
      await resolveInboundLedgerSliceSql(
        prisma,
        orders.map((o) => o.id),
      ),
    );
  }

  return {
    joins: Prisma.join(joins, ' '),
    where: Prisma.join(conditions, ' AND '),
    warehouseId: query.warehouseId,
    stockLevel: query.stockLevel,
  };
}

export function stockByProductCountSql(ctx: StockByProductSqlContext): Prisma.Sql {
  if (ctx.stockLevel) {
    return Prisma.sql`
      SELECT COUNT(*)::int AS total FROM (
        SELECT cs.product_id
          FROM current_stock cs
          ${ctx.joins}
         WHERE ${ctx.where}
         GROUP BY cs.product_id
         ${stockLevelHaving(ctx.stockLevel)}
      ) t
    `;
  }
  return Prisma.sql`
    SELECT COUNT(DISTINCT cs.product_id)::int AS total
      FROM current_stock cs
      ${ctx.joins}
     WHERE ${ctx.where}
  `;
}

/** Card counts over the whole filtered list (every other filter applies; the card itself does not). */
export function stockByProductLevelCountsSql(ctx: StockByProductSqlContext): Prisma.Sql {
  return Prisma.sql`
    SELECT COUNT(*) FILTER (WHERE avail > ${LOW_STOCK_MAX})::int AS in_stock,
           COUNT(*) FILTER (WHERE avail > 0 AND avail <= ${LOW_STOCK_MAX})::int AS low_stock,
           COUNT(*) FILTER (WHERE avail <= 0)::int AS out_of_stock
      FROM (
        SELECT cs.product_id, ${AVAILABLE_SUM_SQL} AS avail
          FROM current_stock cs
          ${ctx.joins}
         WHERE ${ctx.where}
         GROUP BY cs.product_id
      ) t
  `;
}

function lastMovementWarehouseCond(warehouseId?: string): Prisma.Sql {
  if (!warehouseId) return Prisma.sql``;
  return Prisma.sql`AND (
    il.from_location_id IN (
      SELECT id FROM locations
       WHERE warehouse_id = ${warehouseId}::uuid AND status = 'active'
    )
    OR il.to_location_id IN (
      SELECT id FROM locations
       WHERE warehouse_id = ${warehouseId}::uuid AND status = 'active'
    )
  )`;
}

export function stockByProductPageSql(
  ctx: StockByProductSqlContext,
  limit: number,
  offset: number,
): Prisma.Sql {
  const wh = lastMovementWarehouseCond(ctx.warehouseId);
  return Prisma.sql`
    WITH products_page AS (
      SELECT cs.product_id,
             SUM(cs.quantity_on_hand)::text AS total_quantity,
             SUM(cs.quantity_reserved)::text AS reserved_quantity,
             COALESCE(SUM(cs.quantity_available) FILTER (WHERE cs.status = 'available'), 0)::text AS available_quantity,
             p.sku,
             p.name,
             p.uom::text AS uom,
             p.barcode,
             c.id AS company_id,
             c.name AS company_name
        FROM current_stock cs
        ${ctx.joins}
       WHERE ${ctx.where}
       GROUP BY cs.product_id, p.id, p.sku, p.name, p.uom, p.barcode, c.id, c.name
       ${stockLevelHaving(ctx.stockLevel)}
       ORDER BY p.name ASC
       LIMIT ${limit}
      OFFSET ${offset}
    )
    SELECT pp.*,
           lm.last_movement_at,
           lm.last_quantity_change,
           lm.last_movement_type
      FROM products_page pp
      LEFT JOIN LATERAL (
        WITH filtered AS (
          SELECT
            il.created_at,
            il.movement_type,
            ${ledgerSignedQuantitySql('il')} AS signed_qty,
            ${ledgerBusinessGroupKeySql('il')} AS group_key
            FROM inventory_ledger il
           WHERE il.product_id = pp.product_id
             AND il.movement_type IN (
               'inbound_receive'::movement_type,
               'outbound_pick'::movement_type,
               'return_receive'::movement_type
             )
             ${wh}
        ),
        groups AS (
          SELECT
            group_key,
            MIN(created_at) AS created_at,
            (array_agg(movement_type ORDER BY created_at ASC, signed_qty DESC))[1] AS movement_type,
            SUM(signed_qty) AS signed_delta
            FROM filtered
           GROUP BY group_key
        )
        SELECT
          g.created_at AS last_movement_at,
          g.signed_delta::text AS last_quantity_change,
          g.movement_type::text AS last_movement_type
          FROM groups g
         ORDER BY g.created_at DESC
         LIMIT 1
      ) lm ON true
     ORDER BY pp.name ASC
  `;
}
