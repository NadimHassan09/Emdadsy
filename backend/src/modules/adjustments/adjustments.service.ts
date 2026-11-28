import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { LedgerRefType, Prisma } from '@prisma/client';

import { readCompanyIdFilterRequired } from '../../common/auth/company-read-scope';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import {
  isAdjustmentStockLocationType,
} from '../../common/constants/storage-location-types';
import { assertDiscreteUomPositiveIntegerQuantity } from '../../common/utils/discrete-uom-quantity';
import { assertLocationUsableForInventoryMove } from '../../common/utils/location-operational';
import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { withTenantRls } from '../../common/prisma/tenant-rls';
import { RealtimeService } from '../realtime/realtime.service';
import { adjustmentPayload } from '../realtime/realtime-ops.payload';
import { StockHelpers } from '../inventory/stock.helpers';
import { AddAdjustmentLineDto } from './dto/add-adjustment-line.dto';
import {
  ADJUSTMENT_REASON_PENDING,
  CreateAdjustmentDto,
} from './dto/create-adjustment.dto';
import { PatchAdjustmentDto } from './dto/patch-adjustment.dto';
import { ListAdjustmentsQueryDto } from './dto/list-adjustments-query.dto';
import { PatchAdjustmentLineDto } from './dto/patch-adjustment-line.dto';

const ADJUSTMENT_DETAIL_INCLUDE = {
  company: { select: { id: true, name: true } },
  warehouse: { select: { id: true, code: true, name: true } },
  creator: { select: { id: true, fullName: true } },
  approver: { select: { id: true, fullName: true } },
  lines: {
    include: {
      product: { select: { id: true, sku: true, name: true, barcode: true, uom: true } },
      location: {
        select: { id: true, name: true, fullPath: true, barcode: true },
      },
      lot: { select: { id: true, lotNumber: true } },
    },
    orderBy: { id: 'asc' as const },
  },
} satisfies Prisma.StockAdjustmentInclude;

export type ApproveAdjustmentOptions = {
  ledgerReferenceType?: LedgerRefType;
  ledgerReferenceId?: string;
};

@Injectable()
export class AdjustmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockHelpers,
    private readonly companyAccess: CompanyAccessService,
    private readonly audit: AuditLogService,
    private readonly realtime: RealtimeService,
  ) {}

  async create(user: AuthPrincipal, dto: CreateAdjustmentDto) {
    const companyId = this.companyAccess.resolveWriteCompanyId(user, dto.companyId);

    const wh = await this.prisma.warehouse.findUnique({
      where: { id: dto.warehouseId },
      select: { id: true },
    });
    if (!wh) throw new NotFoundException('Warehouse not found.');

    return this.prisma.stockAdjustment.create({
      data: {
        companyId,
        warehouseId: dto.warehouseId,
        reason: dto.reason?.trim() || ADJUSTMENT_REASON_PENDING,
        createdBy: user.id,
      },
      include: ADJUSTMENT_DETAIL_INCLUDE,
    }).then((adj) => {
      this.realtime.emitAdjustmentCreated(
        companyId,
        adjustmentPayload(adj as unknown as Record<string, unknown>),
      );
      return adj;
    });
  }

  async patch(user: AuthPrincipal, id: string, dto: PatchAdjustmentDto) {
    const adj = await this.prisma.stockAdjustment.findUnique({ where: { id } });
    if (!adj) throw new NotFoundException('Adjustment not found.');
    if (adj.status !== 'draft') {
      throw new InvalidStateException('Only draft adjustments can be edited.');
    }
    this.companyAccess.validateResourceOwnership(user, adj);
    return this.prisma.stockAdjustment.update({
      where: { id },
      data: { reason: dto.reason.trim(), updatedAt: new Date() },
      include: ADJUSTMENT_DETAIL_INCLUDE,
    });
  }

  list(user: AuthPrincipal, query: ListAdjustmentsQueryDto) {
    const where: Prisma.StockAdjustmentWhereInput = {};
    const companyId = readCompanyIdFilterRequired(this.companyAccess, user, query.companyId);
    if (companyId) {
      where.companyId = companyId;
    }
    if (query.status) where.status = query.status;
    if (query.warehouseId) where.warehouseId = query.warehouseId;
    if (query.adjustmentId) where.id = query.adjustmentId;

    if (query.productId || query.lotId) {
      where.lines = {
        some: {
          ...(query.productId ? { productId: query.productId } : {}),
          ...(query.lotId ? { lotId: query.lotId } : {}),
        },
      };
    }

    if (query.createdFrom || query.createdTo) {
      const createdAt: Prisma.DateTimeFilter = {};
      if (query.createdFrom) createdAt.gte = new Date(`${query.createdFrom}T00:00:00.000Z`);
      if (query.createdTo) createdAt.lte = new Date(`${query.createdTo}T23:59:59.999Z`);
      where.createdAt = createdAt;
    }

    return withTenantRls(this.prisma, user, async (tx) => {
      const [items, total] = await Promise.all([
        tx.stockAdjustment.findMany({
          where,
          include: ADJUSTMENT_DETAIL_INCLUDE,
          orderBy: { createdAt: 'desc' },
          take: query.limit,
          skip: query.offset,
        }),
        tx.stockAdjustment.count({ where }),
      ]);
      return {
        items,
        total,
        limit: query.limit,
        offset: query.offset,
      };
    });
  }

  async findById(id: string, user: AuthPrincipal) {
    const row = await this.prisma.stockAdjustment.findUnique({
      where: { id },
      include: ADJUSTMENT_DETAIL_INCLUDE,
    });
    if (!row) throw new NotFoundException('Adjustment not found.');
    this.companyAccess.validateResourceOwnership(user, row);
    return row;
  }

  async addLine(user: AuthPrincipal, adjustmentId: string, dto: AddAdjustmentLineDto) {
    return this.prisma.$transaction(async (tx) => {
      const adj = await tx.stockAdjustment.findUnique({ where: { id: adjustmentId } });
      if (!adj) throw new NotFoundException('Adjustment not found.');
      this.companyAccess.validateResourceOwnership(user, adj);
      if (adj.status !== 'draft') {
        throw new InvalidStateException('Lines can only be added while adjustment is draft.');
      }

      const product = await tx.product.findUnique({
        where: { id: dto.productId },
        select: {
          id: true,
          companyId: true,
          trackingType: true,
          uom: true,
        },
      });
      if (!product || product.companyId !== adj.companyId) {
        throw new BadRequestException('Product must belong to the adjustment company.');
      }

      const location = await tx.location.findUnique({
        where: { id: dto.locationId },
        select: { id: true, warehouseId: true, type: true, status: true },
      });
      if (!location) throw new NotFoundException('Location not found.');
      assertLocationUsableForInventoryMove(location.status);
      if (location.warehouseId !== adj.warehouseId) {
        throw new BadRequestException(
          'Location must belong to the adjustment warehouse.',
        );
      }
      if (!isAdjustmentStockLocationType(location.type)) {
        throw new BadRequestException(
          'Pick a storage, fridge, quarantine, or scrap location for this adjustment.',
        );
      }

      if (product.trackingType === 'lot') {
        if (!dto.lotId) {
          throw new BadRequestException(
            'lotId is required for lot-tracked products — select an existing lot.',
          );
        }
        const lot = await tx.lot.findUnique({
          where: { id: dto.lotId },
          select: { id: true, productId: true },
        });
        if (!lot) throw new NotFoundException('Lot not found.');
        if (lot.productId !== dto.productId) {
          throw new BadRequestException('Lot does not match product.');
        }
      } else if (dto.lotId) {
        throw new BadRequestException('lotId must not be set for non-lot-tracked products.');
      }

      assertDiscreteUomPositiveIntegerQuantity(
        product.uom,
        dto.quantityAfter,
        'Quantity after',
      );

      // Every line is applied against the same starting quantity, so two lines for one bin would
      // double-count and leave the wrong balance. One line per product, location and lot.
      const duplicate = await tx.stockAdjustmentLine.findFirst({
        where: {
          adjustmentId,
          productId: dto.productId,
          locationId: dto.locationId,
          lotId: dto.lotId ?? null,
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new BadRequestException(
          'This product, location and lot is already in the adjustment. Edit that line instead of adding another.',
        );
      }

      const before = await this.stock.readOnHandForUpdate(tx, {
        companyId: adj.companyId,
        productId: dto.productId,
        locationId: dto.locationId,
        lotId: dto.lotId ?? null,
      });

      await tx.stockAdjustmentLine.create({
        data: {
          adjustmentId,
          productId: dto.productId,
          locationId: dto.locationId,
          lotId: dto.lotId,
          quantityBefore: before,
          quantityAfter: new Prisma.Decimal(dto.quantityAfter),
        },
      });

      return tx.stockAdjustment.findUniqueOrThrow({
        where: { id: adjustmentId },
        include: ADJUSTMENT_DETAIL_INCLUDE,
      });
    });
  }

  async patchLine(
    user: AuthPrincipal,
    adjustmentId: string,
    lineId: string,
    dto: PatchAdjustmentLineDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const adj = await tx.stockAdjustment.findUnique({ where: { id: adjustmentId } });
      if (!adj) throw new NotFoundException('Adjustment not found.');
      this.companyAccess.validateResourceOwnership(user, adj);
      if (adj.status !== 'draft') {
        throw new InvalidStateException('Lines can only be edited while adjustment is draft.');
      }

      const line = await tx.stockAdjustmentLine.findUnique({
        where: { id: lineId },
        include: { product: { select: { uom: true } } },
      });
      if (!line || line.adjustmentId !== adjustmentId) {
        throw new NotFoundException('Adjustment line not found.');
      }

      const data: Prisma.StockAdjustmentLineUpdateInput = {};
      if (dto.quantityAfter !== undefined) {
        assertDiscreteUomPositiveIntegerQuantity(
          line.product.uom,
          dto.quantityAfter,
          'Quantity after',
        );
        data.quantityAfter = dto.quantityAfter;
      }
      if (dto.reasonNote !== undefined) {
        data.reasonNote = dto.reasonNote;
      }

      if (Object.keys(data).length === 0) {
        return tx.stockAdjustment.findUniqueOrThrow({
          where: { id: adjustmentId },
          include: ADJUSTMENT_DETAIL_INCLUDE,
        });
      }

      await tx.stockAdjustmentLine.update({
        where: { id: lineId },
        data,
      });

      return tx.stockAdjustment.findUniqueOrThrow({
        where: { id: adjustmentId },
        include: ADJUSTMENT_DETAIL_INCLUDE,
      });
    });
  }

  async approve(user: AuthPrincipal, id: string, opts?: ApproveAdjustmentOptions) {
    const ledgerRefType = opts?.ledgerReferenceType ?? LedgerRefType.adjustment;
    const ledgerRefId = opts?.ledgerReferenceId ?? id;

    try {
      const approved = await this.prisma.$transaction(async (tx) => {
        const adj = await tx.stockAdjustment.findUnique({
          where: { id },
          include: { lines: true },
        });
        if (!adj) throw new NotFoundException('Adjustment not found.');
        this.companyAccess.validateResourceOwnership(user, adj);
        if (adj.status !== 'draft') {
          throw new InvalidStateException(
            `Only draft adjustments can be approved (current: ${adj.status}).`,
          );
        }
        const reasonTrim = adj.reason?.trim() ?? '';
        if (!reasonTrim || reasonTrim === ADJUSTMENT_REASON_PENDING) {
          throw new BadRequestException(
            'Set an adjustment reason in the draft form before approving.',
          );
        }
        if (adj.lines.length === 0) {
          throw new BadRequestException('Cannot approve an adjustment with no lines.');
        }
        const seenBins = new Set<string>();
        for (const line of adj.lines) {
          const key = `${line.productId}|${line.locationId}|${line.lotId ?? ''}`;
          if (seenBins.has(key)) {
            throw new BadRequestException(
              'The adjustment has two lines for the same product, location and lot. Remove one before approving.',
            );
          }
          seenBins.add(key);
        }

        for (const line of adj.lines) {
          const actual = await this.stock.readOnHandForUpdate(tx, {
            companyId: adj.companyId,
            productId: line.productId,
            locationId: line.locationId,
            lotId: line.lotId,
          });

          await tx.stockAdjustmentLine.update({
            where: { id: line.id },
            data: { quantityBefore: actual },
          });
        }

        await tx.stockAdjustment.update({
          where: { id },
          data: {
            status: 'approved',
            approvedBy: user.id,
            approvedAt: new Date(),
          },
        });

        const lines = await tx.stockAdjustmentLine.findMany({
          where: { adjustmentId: id },
        });

        for (const line of lines) {
          const before = new Prisma.Decimal(line.quantityBefore.toString());
          const after = new Prisma.Decimal(line.quantityAfter.toString());
          const delta = after.minus(before);
          if (delta.equals(0)) continue;

          if (delta.greaterThan(0)) {
            const meta = await this.stock.upsertPositiveWithMeta(tx, {
              companyId: adj.companyId,
              productId: line.productId,
              locationId: line.locationId,
              warehouseId: adj.warehouseId,
              lotId: line.lotId,
              quantity: delta.toString(),
            });
            await tx.inventoryLedger.create({
              data: {
                companyId: adj.companyId,
                productId: line.productId,
                lotId: line.lotId,
                toLocationId: line.locationId,
                movementType: 'adjustment_positive',
                quantity: delta,
                referenceType: ledgerRefType,
                referenceId: ledgerRefId,
                operatorId: user.id,
                idempotencyKey: `bm:${ledgerRefType}:${ledgerRefId}:${line.productId}:line:${line.id}:loc:${line.locationId}:lot:${line.lotId ?? 'null'}:positive`,
              },
            });
          } else {
            const take = delta.abs();
            const meta = await this.stock.decrementWithMeta(tx, {
              companyId: adj.companyId,
              productId: line.productId,
              locationId: line.locationId,
              lotId: line.lotId,
              quantity: take.toString(),
            });
            await tx.inventoryLedger.create({
              data: {
                companyId: adj.companyId,
                productId: line.productId,
                lotId: line.lotId,
                fromLocationId: line.locationId,
                movementType: 'adjustment_negative',
                quantity: take,
                referenceType: ledgerRefType,
                referenceId: ledgerRefId,
                operatorId: user.id,
                idempotencyKey: `bm:${ledgerRefType}:${ledgerRefId}:${line.productId}:line:${line.id}:loc:${line.locationId}:lot:${line.lotId ?? 'null'}:negative`,
              },
            });
          }
        }

        const approved = await tx.stockAdjustment.findUniqueOrThrow({
          where: { id },
          include: ADJUSTMENT_DETAIL_INCLUDE,
        });
        await this.audit.logTx(
          tx,
          this.audit.fromPrincipal(user, {
            action: 'INVENTORY_ADJUSTED',
            resourceType: 'stock_adjustment',
            resourceId: id,
            companyId: adj.companyId,
            previousState: { status: 'draft', lineCount: adj.lines.length },
            newState: {
              status: approved.status,
              reason: approved.reason,
              lineCount: approved.lines.length,
              warehouseId: approved.warehouseId,
            },
          }),
        );
        return approved;
      });
      this.realtime.emitAdjustmentApproved(
        approved.companyId,
        adjustmentPayload(approved as unknown as Record<string, unknown>),
      );
      const productIds = [
        ...new Set(
          (approved.lines ?? [])
            .map((line) => line.productId)
            .filter((id): id is string => typeof id === 'string' && id.length > 0),
        ),
      ];
      if (productIds.length === 0) {
        this.realtime.emitInventoryChanged(approved.companyId, { source: 'adjustment' });
      } else {
        for (const productId of productIds) {
          this.realtime.emitInventoryChanged(approved.companyId, {
            source: 'adjustment',
            productId,
          });
        }
      }
      return approved;
    } catch (e) {
      if (
        e instanceof Error &&
        e.message.includes('does not match actual stock')
      ) {
        throw new ConflictException(
          'Stock no longer matches the adjustment snapshot — concurrent modification detected.',
        );
      }
      throw e;
    }
  }

  async cancel(id: string, user: AuthPrincipal) {
    const adj = await this.prisma.stockAdjustment.findUnique({ where: { id } });
    if (!adj) throw new NotFoundException('Adjustment not found.');
    this.companyAccess.validateResourceOwnership(user, adj);
    if (adj.status !== 'draft') {
      throw new InvalidStateException('Only draft adjustments can be cancelled.');
    }

    return this.prisma.stockAdjustment.update({
      where: { id },
      data: { status: 'cancelled' },
      include: ADJUSTMENT_DETAIL_INCLUDE,
    });
  }
}
