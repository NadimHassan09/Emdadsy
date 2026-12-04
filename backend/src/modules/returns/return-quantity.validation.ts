import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { OutboundOrderStatus, Prisma } from '@prisma/client';

import { PrismaService } from '../../common/prisma/prisma.service';
import { RETURN_ACTIVE_FOR_QUOTA } from './returns.constants';

export type ReturnLineQuantityInput = {
  productId: string;
  lotId?: string | null;
  outboundOrderLineId?: string | null;
  expectedQuantity: Prisma.Decimal;
};

export type OutboundReturnQuotaLine = {
  outboundOrderLineId: string;
  productId: string;
  sku: string;
  shippedQuantity: string;
  alreadyReturned: string;
  remaining: string;
};

export type OutboundReturnQuota = {
  outboundOrderId: string;
  orderNumber: string;
  status: string;
  lines: OutboundReturnQuotaLine[];
};

type ActiveReturnLineRow = {
  outboundOrderLineId: string | null;
  productId: string;
  lotId: string | null;
  expectedQuantity: Prisma.Decimal;
};

@Injectable()
export class ReturnQuantityValidation {
  constructor(private readonly prisma: PrismaService) {}

  private client(tx?: Prisma.TransactionClient) {
    return tx ?? this.prisma;
  }

  private async loadActiveReturnLines(
    outboundOrderId: string,
    excludeReturnOrderId?: string,
    tx?: Prisma.TransactionClient,
  ): Promise<ActiveReturnLineRow[]> {
    return this.client(tx).returnOrderLine.findMany({
      where: {
        returnOrder: {
          originalOutboundOrderId: outboundOrderId,
          status: { in: RETURN_ACTIVE_FOR_QUOTA },
          ...(excludeReturnOrderId ? { id: { not: excludeReturnOrderId } } : {}),
        },
      },
      select: {
        outboundOrderLineId: true,
        productId: true,
        lotId: true,
        expectedQuantity: true,
      },
    });
  }

  /**
   * Remaining returnable quantity per outbound line (accounts for both line-linked
   * and unlinked product-level prior returns so remaining is never overstated).
   */
  async getOutboundReturnQuota(
    originalOutboundOrderId: string,
    excludeReturnOrderId?: string,
    tx?: Prisma.TransactionClient,
  ): Promise<OutboundReturnQuota> {
    const outbound = await this.client(tx).outboundOrder.findUnique({
      where: { id: originalOutboundOrderId },
      include: {
        lines: {
          select: {
            id: true,
            productId: true,
            specificLotId: true,
            pickedQuantity: true,
            product: { select: { sku: true } },
          },
          orderBy: { lineNumber: 'asc' },
        },
      },
    });
    if (!outbound) {
      throw new NotFoundException('Original outbound order not found.');
    }
    if (outbound.status !== OutboundOrderStatus.shipped) {
      throw new BadRequestException(
        'Return quota is only available for shipped outbound orders.',
      );
    }

    const activeRows = await this.loadActiveReturnLines(
      originalOutboundOrderId,
      excludeReturnOrderId,
      tx,
    );

    const usedByLine = new Map<string, Prisma.Decimal>();
    for (const line of outbound.lines) {
      usedByLine.set(line.id, new Prisma.Decimal(0));
    }

    // 1. Apply returns explicitly linked to an outbound line.
    const unlinked: ActiveReturnLineRow[] = [];
    for (const r of activeRows) {
      if (r.outboundOrderLineId && usedByLine.has(r.outboundOrderLineId)) {
        usedByLine.set(
          r.outboundOrderLineId,
          usedByLine.get(r.outboundOrderLineId)!.add(r.expectedQuantity),
        );
      } else {
        unlinked.push(r);
      }
    }

    // 2. Attribute unlinked (product-only) returns across matching outbound lines.
    for (const r of unlinked) {
      let toAllocate = r.expectedQuantity;
      const matchingLines = outbound.lines.filter((l) => {
        if (l.productId !== r.productId) return false;
        if (r.lotId && l.specificLotId && l.specificLotId !== r.lotId) return false;
        return true;
      });
      for (let i = 0; i < matchingLines.length && toAllocate.gt(0); i++) {
        const line = matchingLines[i]!;
        const current = usedByLine.get(line.id)!;
        const capacity = Prisma.Decimal.max(line.pickedQuantity.sub(current), new Prisma.Decimal(0));
        const take =
          i === matchingLines.length - 1
            ? toAllocate
            : Prisma.Decimal.min(capacity, toAllocate);
        usedByLine.set(line.id, current.add(take));
        toAllocate = toAllocate.sub(take);
      }
    }

    const quotaLines: OutboundReturnQuotaLine[] = outbound.lines.map((line) => {
      const alreadyReturned = usedByLine.get(line.id) ?? new Prisma.Decimal(0);
      const remaining = Prisma.Decimal.max(
        line.pickedQuantity.sub(alreadyReturned),
        new Prisma.Decimal(0),
      );
      return {
        outboundOrderLineId: line.id,
        productId: line.productId,
        sku: line.product.sku,
        shippedQuantity: line.pickedQuantity.toString(),
        alreadyReturned: alreadyReturned.toString(),
        remaining: remaining.toString(),
      };
    });

    return {
      outboundOrderId: outbound.id,
      orderNumber: outbound.orderNumber,
      status: outbound.status,
      lines: quotaLines,
    };
  }

  /**
   * Ensures cumulative return quantities do not exceed quantities shipped on the
   * linked outbound order (both per outbound line AND in aggregate per product/lot).
   */
  async assertWithinShippedLimits(
    originalOutboundOrderId: string,
    lines: ReturnLineQuantityInput[],
    excludeReturnOrderId?: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const outbound = await this.client(tx).outboundOrder.findUnique({
      where: { id: originalOutboundOrderId },
      include: {
        lines: {
          select: {
            id: true,
            productId: true,
            specificLotId: true,
            pickedQuantity: true,
          },
        },
      },
    });
    if (!outbound) {
      throw new NotFoundException('Original outbound order not found.');
    }
    if (outbound.status !== OutboundOrderStatus.shipped) {
      throw new BadRequestException(
        'Returns linked to an outbound order require that order to be in shipped status.',
      );
    }

    const activeRows = await this.loadActiveReturnLines(
      originalOutboundOrderId,
      excludeReturnOrderId,
      tx,
    );

    const outboundLineById = new Map(outbound.lines.map((l) => [l.id, l]));
    const lineRequests = new Map<string, { max: Prisma.Decimal; add: Prisma.Decimal }>();
    const productRequests = new Map<string, { productId: string; lotId: string | null; add: Prisma.Decimal }>();

    for (const line of lines) {
      if (line.expectedQuantity.lte(0)) {
        throw new BadRequestException('Return line expected quantity must be positive.');
      }

      if (line.outboundOrderLineId) {
        const obLine = outboundLineById.get(line.outboundOrderLineId);
        if (!obLine) {
          throw new BadRequestException(
            'outboundOrderLineId does not belong to the linked outbound order.',
          );
        }
        if (obLine.productId !== line.productId) {
          throw new BadRequestException(
            'Return line product does not match the referenced outbound line.',
          );
        }
        if (line.lotId && obLine.specificLotId && obLine.specificLotId !== line.lotId) {
          throw new BadRequestException(
            'Return line lot does not match the referenced outbound line lot.',
          );
        }
        const cur = lineRequests.get(line.outboundOrderLineId) ?? {
          max: obLine.pickedQuantity,
          add: new Prisma.Decimal(0),
        };
        cur.add = cur.add.add(line.expectedQuantity);
        lineRequests.set(line.outboundOrderLineId, cur);
      } else {
        const matching = outbound.lines.filter((l) => {
          if (l.productId !== line.productId) return false;
          if (line.lotId && l.specificLotId && l.specificLotId !== line.lotId) return false;
          return true;
        });
        if (matching.length === 0) {
          throw new BadRequestException(
            'No matching outbound line found for return product/lot on the linked order.',
          );
        }
      }

      // Always also enforce aggregate product(+lot) cap across linked + unlinked returns.
      const productKey = `${line.productId}`;
      const pCur = productRequests.get(productKey) ?? {
        productId: line.productId,
        lotId: null,
        add: new Prisma.Decimal(0),
      };
      pCur.add = pCur.add.add(line.expectedQuantity);
      productRequests.set(productKey, pCur);
    }

    // 1. Per-line check (direct returns on that outbound line)
    for (const [obLineId, { max, add }] of lineRequests) {
      const alreadyOnLine = activeRows
        .filter((r) => r.outboundOrderLineId === obLineId)
        .reduce((sum, r) => sum.add(r.expectedQuantity), new Prisma.Decimal(0));
      if (alreadyOnLine.add(add).gt(max)) {
        const label = await this.bucketLabel(`line:${obLineId}`, outbound, tx);
        throw new BadRequestException(
          `Return quantity exceeds shipped quantity for ${label} ` +
            `(shipped ${max.toString()}, already returned ${alreadyOnLine.toString()}, requested ${add.toString()}).`,
        );
      }
    }

    // 2. Aggregate per-product check (covers mixing line-linked and unlinked prior returns)
    for (const [, { productId, add }] of productRequests) {
      const max = outbound.lines
        .filter((l) => l.productId === productId)
        .reduce((sum, l) => sum.add(l.pickedQuantity), new Prisma.Decimal(0));
      const alreadyForProduct = activeRows
        .filter((r) => r.productId === productId)
        .reduce((sum, r) => sum.add(r.expectedQuantity), new Prisma.Decimal(0));
      if (alreadyForProduct.add(add).gt(max)) {
        const label = await this.bucketLabel(`product:${productId}`, outbound, tx);
        throw new BadRequestException(
          `Return quantity exceeds shipped quantity for ${label} ` +
            `(shipped ${max.toString()}, already returned ${alreadyForProduct.toString()}, requested ${add.toString()}).`,
        );
      }
    }
  }

  private async bucketLabel(
    bucketKey: string,
    outbound: {
      lines: Array<{ id: string; productId: string }>;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<string> {
    let productId: string | undefined;
    if (bucketKey.startsWith('line:')) {
      const lineId = bucketKey.slice(5);
      productId = outbound.lines.find((l) => l.id === lineId)?.productId;
    } else if (bucketKey.startsWith('product:')) {
      productId = bucketKey.split(':')[1];
    }
    if (!productId) return bucketKey.replace(/^line:|^product:/, '');
    const product = await this.client(tx).product.findUnique({
      where: { id: productId },
      select: { sku: true },
    });
    return product?.sku ?? productId;
  }
}
