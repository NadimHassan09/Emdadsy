import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../common/prisma/prisma.service';
import { computeProductVolumeCbm } from '../products/product-volume.util';

/** A product in stock whose length, width or height is missing: its volume is not counted (D-009). */
export type MissingDimensionProduct = {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
};

export type CompanyUsageTotals = {
  volumeCbm: Prisma.Decimal;
  weightKg: Prisma.Decimal;
  /** Products in stock without dimensions: counted as 0 m3 and flagged, never guessed (FIN-0151). */
  missingDimensionProducts: MissingDimensionProduct[];
};

export type StorageUtilizationSnapshot = {
  usedStorageCbm: Prisma.Decimal;
  reservedStorageCbm: Prisma.Decimal;
  remainingStorageCbm: Prisma.Decimal;
  storageUsagePercent: number;
  missingDimensionProducts?: MissingDimensionProduct[];
};

/** One row per product in stock for a company (on-hand quantity summed over locations). */
export type StockVolumeRow = {
  product_id: string;
  sku: string;
  name: string;
  qty: string;
  weight_kg?: string | null;
  length_cm: string | null;
  width_cm: string | null;
  height_cm: string | null;
  volume_cbm: string | null;
};

export type StockVolumeLine = {
  productId: string;
  sku: string;
  name: string;
  quantity: Prisma.Decimal;
  lengthCm: number | null;
  widthCm: number | null;
  heightCm: number | null;
  unitCbm: Prisma.Decimal;
  lineCbm: Prisma.Decimal;
  missingDimensions: boolean;
};

const positive = (v: string | null | undefined): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const finiteOrNull = (v: string | null | undefined): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/**
 * Milestone 15 (FIN-0151, D-060): resource volume is informational. Consumption = on-hand quantity x
 * product volume (stored volume, or L x W x H / 1e6). A product without a positive length, width and
 * height counts 0 m3 and is listed so staff can measure it; no volume is guessed and nothing is priced.
 */
export function summarizeStockVolume(rows: StockVolumeRow[]): {
  volumeCbm: Prisma.Decimal;
  weightKg: Prisma.Decimal;
  productsInStock: number;
  lines: StockVolumeLine[];
  missingDimensionProducts: MissingDimensionProduct[];
} {
  let volumeCbm = new Prisma.Decimal(0);
  let weightKg = new Prisma.Decimal(0);
  const lines: StockVolumeLine[] = rows.map((r) => {
    const raw = new Prisma.Decimal(r.qty || '0');
    const quantity = raw.gt(0) ? raw : new Prisma.Decimal(0);
    const l = positive(r.length_cm);
    const w = positive(r.width_cm);
    const h = positive(r.height_cm);
    const missingDimensions = l == null || w == null || h == null;
    const stored = positive(r.volume_cbm);
    const unitCbm = missingDimensions
      ? new Prisma.Decimal(0)
      : stored != null
        ? new Prisma.Decimal(r.volume_cbm as string)
        : computeProductVolumeCbm(l, w, h);
    const lineCbm = unitCbm.mul(quantity);
    volumeCbm = volumeCbm.plus(lineCbm);
    const kg = positive(r.weight_kg ?? null);
    if (kg != null) weightKg = weightKg.plus(new Prisma.Decimal(r.weight_kg as string).mul(quantity));
    return {
      productId: r.product_id,
      sku: r.sku,
      name: r.name,
      quantity,
      lengthCm: finiteOrNull(r.length_cm),
      widthCm: finiteOrNull(r.width_cm),
      heightCm: finiteOrNull(r.height_cm),
      unitCbm,
      lineCbm,
      missingDimensions,
    };
  });
  const missingDimensionProducts = lines
    .filter((l) => l.missingDimensions)
    .map((l) => ({ productId: l.productId, sku: l.sku, name: l.name, quantity: Number(l.quantity) }));
  return { volumeCbm, weightKg, productsInStock: lines.length, lines, missingDimensionProducts };
}

/**
 * Storage usage is derived live from inventory (informational only, never charged; D-030 item 10):
 * Used CBM = sum(on-hand qty x product CBM); products without dimensions count 0 and are flagged.
 */
@Injectable()
export class BillingUsageService {
  constructor(private readonly prisma: PrismaService) {}

  /** Per-product stock rows for a client (archived products and empty stock excluded). */
  async getCompanyStockRows(companyId: string): Promise<StockVolumeRow[]> {
    return this.prisma.$queryRaw<StockVolumeRow[]>`
      SELECT
        p.id::text AS product_id,
        p.sku,
        p.name,
        SUM(GREATEST(cs.quantity_on_hand, 0))::text AS qty,
        p.weight_kg::text AS weight_kg,
        p.length_cm::text AS length_cm,
        p.width_cm::text AS width_cm,
        p.height_cm::text AS height_cm,
        p.volume_cbm::text AS volume_cbm
      FROM current_stock cs
      INNER JOIN products p ON p.id = cs.product_id
      WHERE cs.company_id = ${companyId}::uuid
        AND cs.quantity_on_hand > 0
        AND p.status <> 'archived'::product_status
      GROUP BY p.id, p.sku, p.name, p.weight_kg, p.length_cm, p.width_cm, p.height_cm, p.volume_cbm
      ORDER BY p.sku ASC
    `;
  }

  /**
   * Sum current inventory quantity x product physical attributes for a client.
   * Uses quantity_on_hand (physical stock). Archived products are excluded.
   * Negative quantities are floored at 0. Products without dimensions are listed (FIN-0151).
   */
  async getCompanyUsage(companyId: string): Promise<CompanyUsageTotals> {
    const s = summarizeStockVolume(await this.getCompanyStockRows(companyId));
    return {
      volumeCbm: s.volumeCbm,
      weightKg: s.weightKg,
      missingDimensionProducts: s.missingDimensionProducts,
    };
  }

  /** System-wide used storage across all clients (inventory × product CBM). */
  async getSystemUsedStorageCbm(): Promise<Prisma.Decimal> {
    const rows = await this.prisma.$queryRaw<{ volume: string }[]>`
      SELECT
        COALESCE(
          SUM(GREATEST(cs.quantity_on_hand, 0) * COALESCE(p.volume_cbm, 0)),
          0
        )::text AS volume
      FROM current_stock cs
      INNER JOIN products p ON p.id = cs.product_id
      WHERE cs.quantity_on_hand > 0
        AND p.status <> 'archived'::product_status
    `;
    return new Prisma.Decimal(rows[0]?.volume ?? '0');
  }

  async getSystemReservedStorageCbm(): Promise<Prisma.Decimal> {
    const agg = await this.prisma.billingPlan.aggregate({
      where: { active: true },
      _sum: { reservedVolume: true },
    });
    return agg._sum.reservedVolume ?? new Prisma.Decimal(0);
  }

  async getCompanyReservedStorageCbm(companyId: string): Promise<Prisma.Decimal> {
    const plan = await this.prisma.billingPlan.findFirst({
      where: { companyId, active: true },
      select: { reservedVolume: true },
      orderBy: { updatedAt: 'desc' },
    });
    return plan?.reservedVolume ?? new Prisma.Decimal(0);
  }

  buildUtilizationSnapshot(
    used: Prisma.Decimal,
    reserved: Prisma.Decimal,
  ): StorageUtilizationSnapshot {
    const usedSafe = Prisma.Decimal.max(used, new Prisma.Decimal(0));
    const reservedSafe = Prisma.Decimal.max(reserved, new Prisma.Decimal(0));
    const remaining = Prisma.Decimal.max(
      reservedSafe.sub(usedSafe),
      new Prisma.Decimal(0),
    );
    let storageUsagePercent = 0;
    if (reservedSafe.gt(0)) {
      storageUsagePercent = Math.min(
        100,
        Math.round(Number(usedSafe.div(reservedSafe).mul(1000))) / 10,
      );
      if (!Number.isFinite(storageUsagePercent) || storageUsagePercent < 0) {
        storageUsagePercent = 0;
      }
    }
    return {
      usedStorageCbm: usedSafe,
      reservedStorageCbm: reservedSafe,
      remainingStorageCbm: remaining,
      storageUsagePercent,
    };
  }

  async getCompanyStorageSnapshot(companyId: string): Promise<StorageUtilizationSnapshot> {
    const [usage, reserved] = await Promise.all([
      this.getCompanyUsage(companyId),
      this.getCompanyReservedStorageCbm(companyId),
    ]);
    return {
      ...this.buildUtilizationSnapshot(usage.volumeCbm, reserved),
      missingDimensionProducts: usage.missingDimensionProducts,
    };
  }

  async getSystemStorageSnapshot(): Promise<StorageUtilizationSnapshot> {
    const [used, reserved] = await Promise.all([
      this.getSystemUsedStorageCbm(),
      this.getSystemReservedStorageCbm(),
    ]);
    return this.buildUtilizationSnapshot(used, reserved);
  }
}
