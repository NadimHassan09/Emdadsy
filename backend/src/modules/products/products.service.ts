import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { coerceOptionalBool } from '../../common/utils/coerce-boolean';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { readCompanyIdCatalogFilterHonoringHeader } from '../../common/auth/company-read-scope';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import {
  generateBarcodeCandidate,
  generateSkuCandidate,
} from '../../common/generators/identifiers';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { BillingAccessService } from '../billing/billing-access.service';
import { productRealtimePayload } from '../realtime/realtime-master-data.payload';
import { CreateProductDto } from './dto/create-product.dto';
import { parseProductLabelCode } from './product-label.util';
import { productAuditSnapshot } from './product-audit.util';
import { ListProductsQueryDto } from './dto/list-products-query.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import {
  assertCompanyBarcodeAvailable,
  barcodeChanged,
  normalizeProductBarcode,
} from './product-barcode.util';
import {
  inboundLinesBlockingProductDeleteWhere,
  omsLinesBlockingProductDeleteWhere,
  outboundLinesBlockingProductDeleteWhere,
  purgeRemovableOrderLinesForProduct,
} from './product-delete-references.util';
import { resolveProductVolumeCbmFromDims } from './product-volume.util';
import { toAvatarPublicUrl } from '../media/avatar-url';
import {
  buildExcelBuffer,
  ExcelExportColumn,
  ExcelSummaryStat,
} from '../../common/utils/excel-export.util';
import { buildTabularExport } from '../../common/utils/tabular-export.util';
import {
  MEASUREMENT_FIELDS,
  MEASUREMENT_REMOVE_MESSAGE,
  isProductMeasured,
} from '../../common/finance/product-measurements';
import {
  PRODUCT_MEASUREMENTS_FIELD,
  resolveOpenMissingValue,
} from '../finance/missing-values/missing-values.service';

/** Strip bidi/zero-width controls from SKU/barcode identifiers (SEC-INP-012). */
function stripIdentifierControls(raw: string): string {
  return raw.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '');
}

const SKU_RETRY_LIMIT = 5;
const BARCODE_RETRY_LIMIT = 8;

const INTERNAL_ROLES = new Set<AuthPrincipal['role']>([
  'super_admin',
  'wh_manager',
  'wh_operator',
  'finance',
  'viewer',
  'inventory_controller',
  // M1-06 (D-136): fixed read-only roles are internal staff.
  'oms_readonly',
  'wms_readonly',
]);

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyAccess: CompanyAccessService,
    private readonly audit: AuditLogService,
    private readonly realtime: RealtimeService,
    private readonly billingAccess: BillingAccessService,
  ) {}

  /**
   * RLS policies read `app.user_role` / `app.current_company_id`. Prisma does not
   * set them — without this, internal users only see rows matching the DB session
   * default tenant (e.g. first seeded company).
   */
  private async withProductCatalogRls<T>(
    user: AuthPrincipal,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    const isInternal = INTERNAL_ROLES.has(user.role);
    const companyCtx = isInternal ? '' : user.companyId ?? '';

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw(
        Prisma.sql`SELECT set_config('app.user_role', ${user.role}, true)`,
      );
      await tx.$executeRaw(
        Prisma.sql`SELECT set_config('app.current_company_id', ${companyCtx}, true)`,
      );
      return fn(tx);
    });
  }

  private async allocateUniqueBarcode(
    companyId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<string> {
    const db = tx ?? this.prisma;
    for (let i = 0; i < BARCODE_RETRY_LIMIT; i++) {
      const candidate = generateBarcodeCandidate();
      try {
        await assertCompanyBarcodeAvailable(db, companyId, candidate);
        return candidate;
      } catch (err) {
        if (!(err instanceof ConflictException)) throw err;
      }
    }
    return generateBarcodeCandidate();
  }

  async create(user: AuthPrincipal, dto: CreateProductDto) {
    const companyId = this.companyAccess.resolveWriteCompanyId(user, dto.companyId);
    await this.billingAccess.assertOperationalBilling(companyId);
    const clientBarcode = normalizeProductBarcode(dto.barcode);

    let lastError: unknown;
    const attempts = dto.sku?.trim() ? 1 : SKU_RETRY_LIMIT;

    for (let attempt = 0; attempt < attempts; attempt++) {
      const sku = (dto.sku?.trim() ? stripIdentifierControls(dto.sku.trim()) : generateSkuCandidate()).toUpperCase();
      try {
        const created = await this.withProductCatalogRls(user, async (tx) => {
          if (clientBarcode) {
            await assertCompanyBarcodeAvailable(tx, companyId, clientBarcode);
          }
          const barcode =
            clientBarcode || (await this.allocateUniqueBarcode(companyId, tx));
          const lengthCm =
            dto.lengthCm != null ? new Prisma.Decimal(dto.lengthCm) : undefined;
          const widthCm =
            dto.widthCm != null ? new Prisma.Decimal(dto.widthCm) : undefined;
          const heightCm =
            dto.heightCm != null ? new Prisma.Decimal(dto.heightCm) : undefined;
          const volumeCbm = resolveProductVolumeCbmFromDims({
            lengthCm: lengthCm ?? null,
            widthCm: widthCm ?? null,
            heightCm: heightCm ?? null,
          });
          return tx.product.create({
            data: {
              companyId,
              name: dto.name,
              sku,
              barcode,
              description: dto.description,
              trackingType: 'lot',
              uom: dto.uom ?? 'piece',
              expiryTracking: dto.expiryTracking ?? false,
              minStockThreshold: dto.minStockThreshold ?? 0,
              lengthCm,
              widthCm,
              heightCm,
              volumeCbm,
              weightKg:
                dto.weightKg != null
                  ? new Prisma.Decimal(dto.weightKg)
                  : undefined,
            },
            include: { company: { select: { id: true, name: true } } },
          });
        });
        await this.audit.log(
          this.audit.fromPrincipal(user, {
            action: 'PRODUCT_CREATED',
            resourceType: 'product',
            resourceId: created.id,
            companyId: created.companyId,
            newState: productAuditSnapshot(created),
          }),
        );
        this.realtime.emitProductCreated(
          created.companyId,
          productRealtimePayload(created),
        );
        return created;
      } catch (err) {
        lastError = err;
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002' &&
          !dto.sku
        ) {
          const target = Array.isArray(err.meta?.target)
            ? (err.meta.target as string[])
            : [];
          if (!target.some((f) => f.includes('barcode'))) {
            continue;
          }
        }
        this.throwUniqueViolation(err);
      }
    }
    throw lastError;
  }

  async list(user: AuthPrincipal, query: ListProductsQueryDto) {
    const includeArchived = coerceOptionalBool(query.includeArchived) === true || query.status === 'archived';
    const where: Prisma.ProductWhereInput = {};
    if (query.status && query.status !== 'all') {
      where.status = query.status as any;
    } else if (!includeArchived) {
      where.status = { in: ['active', 'suspended'] };
    }
    const companyId = readCompanyIdCatalogFilterHonoringHeader(this.companyAccess, user, query.companyId);
    if (companyId) {
      where.companyId = companyId;
    }

    const and: Prisma.ProductWhereInput[] = [];
    if (query.search?.trim()) {
      const q = query.search.trim();
      // A scanned product label (EMDADP:<id>[:<lotId>]) finds exactly that product; a bare full UUID also matches by id.
      const code = parseProductLabelCode(q);
      if (code?.viaPrefix) {
        and.push({ id: code.productId });
      } else {
        and.push({
          OR: [
            ...(code ? [{ id: code.productId }] : []),
            { name: { contains: q, mode: 'insensitive' } },
            { sku: { contains: q, mode: 'insensitive' } },
            { barcode: { contains: q, mode: 'insensitive' } },
            { company: { name: { contains: q, mode: 'insensitive' } } },
          ],
        });
      }
    }
    if (query.productName?.trim()) {
      and.push({
        name: { contains: query.productName.trim(), mode: 'insensitive' },
      });
    }
    if (query.sku?.trim()) {
      and.push({ sku: { contains: query.sku.trim(), mode: 'insensitive' } });
    }
    if (query.productBarcode?.trim()) {
      const b = query.productBarcode.trim();
      and.push({
        AND: [
          { barcode: { not: null } },
          { barcode: { contains: b, mode: 'insensitive' } },
        ],
      });
    }
    if (and.length) where.AND = and;

    const countScopeWhere: Prisma.ProductWhereInput = { ...where };
    delete countScopeWhere.status;
    if (!includeArchived && query.status !== 'archived') {
      countScopeWhere.status = { in: ['active', 'suspended'] };
    }

    const wantLevels = Boolean(query.stockLevel) || coerceOptionalBool(query.withStockLevels) === true;

    return this.withProductCatalogRls(user, async (tx) => {
      // Owner report (2026-12-07): stock-level cards over the whole filtered catalogue, not one page.
      let stockLevelCounts: { all: number; inStock: number; lowStock: number; outOfStock: number } | undefined;
      if (wantLevels) {
        const scope = await tx.product.findMany({ where, select: { id: true, minStockThreshold: true } });
        const scopeSums = scope.length === 0
          ? []
          : await tx.currentStock.groupBy({
              by: ['productId'],
              where: { productId: { in: scope.map((p) => p.id) } },
              _sum: { quantityOnHand: true, quantityReserved: true },
            });
        const availableById = new Map(
          scopeSums.map((r) => [
            r.productId,
            Number(r._sum.quantityOnHand ?? 0) - Number(r._sum.quantityReserved ?? 0),
          ]),
        );
        const counts = { all: scope.length, inStock: 0, lowStock: 0, outOfStock: 0 };
        const matching: string[] = [];
        for (const p of scope) {
          const level = productStockLevel(availableById.get(p.id) ?? 0, Number(p.minStockThreshold ?? 0));
          if (level === 'in_stock') counts.inStock++;
          else if (level === 'low_stock') counts.lowStock++;
          else counts.outOfStock++;
          if (level === query.stockLevel) matching.push(p.id);
        }
        stockLevelCounts = counts;
        if (query.stockLevel) where.id = { in: matching };
      }

      const [items, total, statusAgg] = await Promise.all([
        tx.product.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          take: query.limit,
          skip: query.offset,
          include: { company: { select: { id: true, name: true, logoPath: true } } },
        }),
        tx.product.count({ where }),
        tx.product.groupBy({
          by: ['status'],
          where: countScopeWhere,
          _count: { _all: true },
        }),
      ]);

      const statusCounts: Record<string, number> = {
        all: 0,
        active: 0,
        suspended: 0,
        archived: 0,
      };
      for (const row of statusAgg) {
        statusCounts[row.status] = row._count._all;
        statusCounts.all += row._count._all;
      }

      const ids = items.map((p) => p.id);
      const sums =
        ids.length === 0
          ? []
          : await tx.currentStock.groupBy({
              by: ['productId'],
              where: { productId: { in: ids } },
              _sum: { quantityOnHand: true, quantityReserved: true },
            });
      const sumByProduct = new Map(
        sums.map((s) => [
          s.productId,
          {
            onHand: s._sum.quantityOnHand ?? new Prisma.Decimal(0),
            reserved: s._sum.quantityReserved ?? new Prisma.Decimal(0),
          },
        ]),
      );

      const referencedProductIds = new Set<string>();
      if (ids.length > 0) {
        const [inboundRefs, outboundRefs, omsRefs, adjustmentRefs, ledgerRefs] =
          await Promise.all([
            tx.inboundOrderLine.groupBy({
              by: ['productId'],
              where: inboundLinesBlockingProductDeleteWhere(ids),
            }),
            tx.outboundOrderLine.groupBy({
              by: ['productId'],
              where: outboundLinesBlockingProductDeleteWhere(ids),
            }),
            tx.omsOrderLine.groupBy({
              by: ['productId'],
              where: omsLinesBlockingProductDeleteWhere(ids),
            }),
            tx.stockAdjustmentLine.groupBy({
              by: ['productId'],
              where: { productId: { in: ids } },
            }),
            tx.inventoryLedger.groupBy({
              by: ['productId'],
              where: { productId: { in: ids } },
            }),
          ]);
        for (const row of [
          ...inboundRefs,
          ...outboundRefs,
          ...omsRefs,
          ...adjustmentRefs,
          ...ledgerRefs,
        ]) {
          referencedProductIds.add(row.productId);
        }
      }

      const rows = items.map((p) => {
        const agg = sumByProduct.get(p.id);
        const onHand = agg?.onHand ?? new Prisma.Decimal(0);
        const reserved = agg?.reserved ?? new Prisma.Decimal(0);
        const stockZero = onHand.equals(0) && reserved.equals(0);
        const hasReferences = referencedProductIds.has(p.id);
        const { imagePath, company, ...rest } = p;
        return {
          ...rest,
          imagePath,
          imageUrl: toAvatarPublicUrl(imagePath),
          company: {
            id: company.id,
            name: company.name,
            logoUrl: toAvatarPublicUrl(company.logoPath),
          },
          totalOnHand: onHand.toString(),
          totalReserved: reserved.toString(),
          /** True when hard-delete is allowed (zero stock and no historical references). */
          deletable: stockZero && !hasReferences && p.status !== 'archived',
          /** True when the product can be archived (hidden from catalog) with zero stock. */
          archivable: stockZero && p.status !== 'archived',
        };
      });

      return {
        items: rows,
        total,
        limit: query.limit,
        offset: query.offset,
        statusCounts,
        ...(stockLevelCounts ? { stockLevelCounts } : {}),
      };
    });
  }

  async exportXlsx(user: AuthPrincipal, query: ListProductsQueryDto): Promise<Buffer> {
    const data = await this.buildExportData(user, query);
    return buildExcelBuffer({
      sheetName: 'Products',
      title: 'Products Export',
      columns: data.columns,
      rows: data.rows,
      summary: data.summary,
    });
  }

  /** CSV (UTF-8 BOM) with the same columns/rows as the Excel export; cells are formula-sanitised. */
  async exportCsv(user: AuthPrincipal, query: ListProductsQueryDto): Promise<string> {
    const data = await this.buildExportData(user, query);
    const result = await buildTabularExport({
      format: 'csv',
      baseName: 'products-export',
      sheetName: 'Products',
      title: 'Products Export',
      columns: data.columns,
      rows: data.rows,
    });
    return String(result.body);
  }

  private async buildExportData(
    user: AuthPrincipal,
    query: ListProductsQueryDto,
  ): Promise<{
    columns: ExcelExportColumn[];
    rows: Array<Record<string, unknown>>;
    summary: ExcelSummaryStat[];
  }> {
    const includeArchived = coerceOptionalBool(query.includeArchived) === true || query.status === 'archived';
    const where: Prisma.ProductWhereInput = {};
    if (query.status && query.status !== 'all') {
      where.status = query.status as any;
    } else if (!includeArchived) {
      where.status = { in: ['active', 'suspended'] };
    }
    const companyId = readCompanyIdCatalogFilterHonoringHeader(this.companyAccess, user, query.companyId);
    if (companyId) {
      where.companyId = companyId;
    }

    const and: Prisma.ProductWhereInput[] = [];
    if (query.search?.trim()) {
      const q = query.search.trim();
      and.push({
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { sku: { contains: q, mode: 'insensitive' } },
          { barcode: { contains: q, mode: 'insensitive' } },
          { company: { name: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }
    if (query.productName?.trim()) {
      and.push({ name: { contains: query.productName.trim(), mode: 'insensitive' } });
    }
    if (query.sku?.trim()) {
      and.push({ sku: { contains: query.sku.trim(), mode: 'insensitive' } });
    }
    if (query.productBarcode?.trim()) {
      const b = query.productBarcode.trim();
      and.push({
        AND: [{ barcode: { not: null } }, { barcode: { contains: b, mode: 'insensitive' } }],
      });
    }
    if (and.length) where.AND = and;

    return this.withProductCatalogRls(user, async (tx) => {
      const products = await tx.product.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: { company: { select: { id: true, name: true } } },
      });

      const ids = products.map((p) => p.id);
      const sums =
        ids.length === 0
          ? []
          : await tx.currentStock.groupBy({
              by: ['productId'],
              where: { productId: { in: ids } },
              _sum: { quantityOnHand: true, quantityReserved: true },
            });
      const sumByProduct = new Map(
        sums.map((s) => [
          s.productId,
          {
            onHand: s._sum.quantityOnHand?.toString() ?? '0',
            reserved: s._sum.quantityReserved?.toString() ?? '0',
          },
        ]),
      );

      const rows = products.map((p) => {
        const stock = sumByProduct.get(p.id) ?? { onHand: '0', reserved: '0' };
        return {
          sku: p.sku,
          name: p.name,
          companyName: p.company?.name ?? '—',
          barcode: p.barcode ?? '—',
          status: p.status,
          uom: p.uom,
          trackingType: p.trackingType,
          onHand: stock.onHand,
          reserved: stock.reserved,
          minStockThreshold: p.minStockThreshold,
          weightKg: p.weightKg ? p.weightKg.toString() : '—',
          createdAt: p.createdAt ? p.createdAt.toISOString() : '—',
        };
      });

      const columns: ExcelExportColumn[] = [
        { header: 'SKU', key: 'sku', width: 16 },
        { header: 'Product Name', key: 'name', width: 28 },
        { header: 'Company', key: 'companyName', width: 22 },
        { header: 'Barcode', key: 'barcode', width: 18 },
        { header: 'Status', key: 'status', width: 14 },
        { header: 'UOM', key: 'uom', width: 12 },
        { header: 'Tracking', key: 'trackingType', width: 14 },
        { header: 'On Hand', key: 'onHand', width: 12 },
        { header: 'Reserved', key: 'reserved', width: 12 },
        { header: 'Min Stock', key: 'minStockThreshold', width: 12 },
        { header: 'Weight (kg)', key: 'weightKg', width: 14 },
        { header: 'Created At', key: 'createdAt', width: 20 },
      ];

      const totalOnHand = rows.reduce((acc, r) => acc + Number(r.onHand ?? 0), 0);
      const totalReserved = rows.reduce((acc, r) => acc + Number(r.reserved ?? 0), 0);
      const activeCount = rows.filter((r) => String(r.status) === 'ACTIVE').length;
      const topSkus = [...rows]
        .sort((a, b) => Number(b.onHand ?? 0) - Number(a.onHand ?? 0))
        .slice(0, 3)
        .map((r) => `${String(r.sku)} (${String(r.onHand)})`)
        .join(', ');

      return {
        columns,
        rows,
        summary: [
          { label: 'Total SKUs', value: rows.length },
          { label: 'Active SKUs', value: activeCount },
          { label: 'Total On Hand', value: totalOnHand },
          { label: 'Total Reserved', value: totalReserved },
          { label: 'Top SKUs by Stock', value: topSkus || '—' },
          { label: 'Export Date', value: new Date().toLocaleDateString('en-GB') },
        ],
      };
    });
  }

  async findById(id: string, user: AuthPrincipal) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: { company: { select: { id: true, name: true } } },
    });
    if (!product) throw new NotFoundException('Product not found.');
    this.companyAccess.validateResourceOwnership(user, product);
    return product;
  }

  async listLotsForProduct(productId: string, user: AuthPrincipal) {
    await this.findById(productId, user);
    return this.prisma.lot.findMany({
      where: { productId },
      orderBy: { lotNumber: 'asc' },
      select: { id: true, lotNumber: true, expiryDate: true },
    });
  }

  async update(id: string, dto: UpdateProductDto, user: AuthPrincipal) {
    const product = await this.findById(id, user);
    const data: Prisma.ProductUpdateInput = {};
    if (dto.expiryTracking !== undefined) data.expiryTracking = dto.expiryTracking;
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.sku !== undefined) data.sku = stripIdentifierControls(dto.sku.trim()).toUpperCase();
    let nextBarcode: string | null | undefined;
    if (dto.barcode !== undefined) {
      nextBarcode = normalizeProductBarcode(dto.barcode);
      if (barcodeChanged(product.barcode, nextBarcode)) {
        if (nextBarcode) {
          await assertCompanyBarcodeAvailable(
            this.prisma,
            product.companyId,
            nextBarcode,
            id,
          );
        }
      }
      data.barcode = nextBarcode;
    }
    if (dto.description !== undefined) {
      data.description = dto.description?.trim()
        ? dto.description.trim()
        : null;
    }
    if (dto.uom !== undefined) data.uom = dto.uom;
    if (dto.minStockThreshold !== undefined) {
      data.minStockThreshold = dto.minStockThreshold;
    }
    // FIN-0011: weight and dimensions can be changed, never removed (also enforced by the DTO).
    const measurementsSent = MEASUREMENT_FIELDS.filter((f) => dto[f] !== undefined);
    for (const f of measurementsSent) {
      const v = dto[f] as number | null;
      if (v == null || !(Number(v) > 0)) throw new BadRequestException(MEASUREMENT_REMOVE_MESSAGE);
      data[f] = new Prisma.Decimal(v);
    }
    if (
      dto.lengthCm !== undefined ||
      dto.widthCm !== undefined ||
      dto.heightCm !== undefined
    ) {
      data.volumeCbm = resolveProductVolumeCbmFromDims({
        lengthCm: dto.lengthCm,
        widthCm: dto.widthCm,
        heightCm: dto.heightCm,
        previous: product,
      });
    }
    if (Object.keys(data).length === 0) {
      return this.findById(id, user);
    }
    const previousState = productAuditSnapshot(product);
    try {
      const write = (db: Prisma.TransactionClient | PrismaService) =>
        db.product.update({
          where: { id },
          data,
          include: { company: { select: { id: true, name: true } } },
        });
      // FIN-0011: once weight and dimensions are all entered, the product's "Needs attention"
      // marker closes in the same transaction and the product can be ordered.
      const updated =
        measurementsSent.length === 0
          ? await write(this.prisma)
          : await this.prisma.$transaction(async (tx) => {
              const row = await write(tx);
              if (isProductMeasured(row)) {
                await resolveOpenMissingValue(tx, {
                  entityType: 'product',
                  entityId: id,
                  field: PRODUCT_MEASUREMENTS_FIELD,
                  value: `${row.weightKg} kg, ${row.lengthCm} x ${row.widthCm} x ${row.heightCm} cm`,
                  userId: user.id,
                });
              }
              return row;
            });
      await this.audit.log(
        this.audit.fromPrincipal(user, {
          action: 'PRODUCT_UPDATED',
          resourceType: 'product',
          resourceId: updated.id,
          companyId: updated.companyId,
          previousState,
          newState: productAuditSnapshot(updated),
        }),
      );
      this.realtime.emitProductUpdated(
        updated.companyId,
        productRealtimePayload(updated),
      );
      return updated;
    } catch (err) {
      this.throwUniqueViolation(err);
    }
  }

  private throwUniqueViolation(err: unknown): never {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002'
    ) {
      const target = Array.isArray(err.meta?.target)
        ? (err.meta.target as string[])
        : [];
      if (target.some((f) => f.includes('barcode'))) {
        throw new ConflictException(
          'Barcode already in use for an active product in this company.',
        );
      }
      throw new ConflictException('SKU already in use for this company.');
    }
    throw err;
  }

  async softDelete(id: string, user: AuthPrincipal) {
    const product = await this.findById(id, user);
    if (product.status === 'archived') {
      return this.findById(id, user);
    }

    const [stockSum, resSum] = await this.prisma.$transaction([
      this.prisma.currentStock.aggregate({
        where: { productId: id },
        _sum: { quantityOnHand: true },
      }),
      this.prisma.currentStock.aggregate({
        where: { productId: id },
        _sum: { quantityReserved: true },
      }),
    ]);
    const onHand = stockSum._sum.quantityOnHand ?? new Prisma.Decimal(0);
    const reserved = resSum._sum.quantityReserved ?? new Prisma.Decimal(0);
    if (onHand.greaterThan(0) || reserved.greaterThan(0)) {
      throw new ConflictException(
        'Cannot archive product while on-hand or reserved quantity is greater than zero.',
      );
    }

    const archived = await this.prisma.product.update({
      where: { id },
      data: { status: 'archived' },
      include: { company: { select: { id: true, name: true } } },
    });
    await this.audit.log(
      this.audit.fromPrincipal(user, {
        action: 'PRODUCT_ARCHIVED',
        resourceType: 'product',
        resourceId: archived.id,
        companyId: archived.companyId,
        previousState: productAuditSnapshot(product),
        newState: productAuditSnapshot(archived),
      }),
    );
    this.realtime.emitProductArchived(archived.companyId, archived.id);
    return archived;
  }

  async suspend(id: string, user: AuthPrincipal) {
    const product = await this.findById(id, user);
    if (product.status !== 'active') {
      throw new BadRequestException('Only active products can be suspended.');
    }
    const updated = await this.prisma.product.update({
      where: { id },
      data: { status: 'suspended' },
      include: { company: { select: { id: true, name: true } } },
    });
    this.realtime.emitProductUpdated(
      updated.companyId,
      productRealtimePayload(updated),
    );
    return updated;
  }

  async unsuspend(id: string, user: AuthPrincipal) {
    const product = await this.findById(id, user);
    if (product.status !== 'suspended') {
      throw new BadRequestException('Only suspended products can be reactivated this way.');
    }
    if (product.barcode) {
      await assertCompanyBarcodeAvailable(
        this.prisma,
        product.companyId,
        product.barcode,
        id,
      );
    }
    try {
      const updated = await this.prisma.product.update({
        where: { id },
        data: { status: 'active' },
        include: { company: { select: { id: true, name: true } } },
      });
      this.realtime.emitProductUpdated(
        updated.companyId,
        productRealtimePayload(updated),
      );
      return updated;
    } catch (err) {
      this.throwUniqueViolation(err);
    }
  }

  /**
   * Permanent row removal when there is no stock and no referencing rows that
   * would violate FK constraints.
   */
  async removePermanentlyIfSafe(id: string, user: AuthPrincipal) {
    const product = await this.findById(id, user);
    if (product.status === 'archived') {
      throw new BadRequestException('Archived products cannot be hard-deleted from this action.');
    }

    const [onHandAgg, resAgg, inboundLines, outboundLines, omsLines, adjLines, ledger] =
      await this.prisma.$transaction([
        this.prisma.currentStock.aggregate({
          where: { productId: id },
          _sum: { quantityOnHand: true },
        }),
        this.prisma.currentStock.aggregate({
          where: { productId: id },
          _sum: { quantityReserved: true },
        }),
        this.prisma.inboundOrderLine.count({
          where: inboundLinesBlockingProductDeleteWhere(id),
        }),
        this.prisma.outboundOrderLine.count({
          where: outboundLinesBlockingProductDeleteWhere(id),
        }),
        this.prisma.omsOrderLine.count({
          where: omsLinesBlockingProductDeleteWhere(id),
        }),
        this.prisma.stockAdjustmentLine.count({ where: { productId: id } }),
        this.prisma.inventoryLedger.count({ where: { productId: id } }),
      ]);

    const onHand = onHandAgg._sum.quantityOnHand ?? new Prisma.Decimal(0);
    const reserved = resAgg._sum.quantityReserved ?? new Prisma.Decimal(0);
    if (onHand.greaterThan(0) || reserved.greaterThan(0)) {
      throw new ConflictException(
        'Cannot delete product while on-hand or reserved quantity is greater than zero.',
      );
    }
    if (
      inboundLines > 0 ||
      outboundLines > 0 ||
      omsLines > 0 ||
      adjLines > 0 ||
      ledger > 0
    ) {
      throw new ConflictException(
        'Cannot delete product that appears on orders, adjustments, or inventory history. Archive it instead.',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await purgeRemovableOrderLinesForProduct(tx, id);
      await tx.currentStock.deleteMany({ where: { productId: id } });
      await tx.lot.deleteMany({ where: { productId: id } });
      await tx.product.delete({ where: { id } });
    });

    this.realtime.emitProductDeleted(product.companyId, id);

    return { id, deleted: true as const };
  }

  /**
   * Returns a candidate SKU that is currently free for the given company.
   * The SKU is NOT persisted — caller must POST a product to claim it.
   */
  async nextSku(user: AuthPrincipal, companyIdParam?: string): Promise<{ sku: string }> {
    const companyId = this.companyAccess.resolveWriteCompanyId(user, companyIdParam);
    for (let i = 0; i < SKU_RETRY_LIMIT; i++) {
      const candidate = generateSkuCandidate();
      const taken = await this.prisma.product.findFirst({
        where: { companyId, sku: candidate },
        select: { id: true },
      });
      if (!taken) return { sku: candidate };
    }
    return { sku: generateSkuCandidate() };
  }
}

/**
 * Stock level of one product for the client Inventory cards (same rule the page used per row):
 * available 0 or less is out of stock; up to the minimum stock threshold (5 when none) is low.
 */
export function productStockLevel(available: number, threshold: number): 'in_stock' | 'low_stock' | 'out_of_stock' {
  if (available <= 0) return 'out_of_stock';
  const lowAt = threshold > 0 ? threshold : 5;
  return available <= lowAt ? 'low_stock' : 'in_stock';
}
