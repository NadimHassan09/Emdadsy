import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CycleCountStatus, Prisma, ProductUom } from '@prisma/client';

import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  parseActualQuantity,
  validateActualQuantityForProduct,
} from './cycle-count-count-validation.util';
import { computeCycleCountDiscrepancy } from './cycle-count-discrepancy.util';

type Tx = Prisma.TransactionClient;

export interface CountLineInput {
  actualQuantity: string;
  countNotes?: string;
}

@Injectable()
export class CycleCountLineMutationService {
  constructor(private readonly prisma: PrismaService) {}

  async countLine(
    tx: Tx,
    opts: {
      cycleCountId: string;
      lineId: string;
      requiredStatus?: CycleCountStatus;
      allowedStatuses?: CycleCountStatus[];
      userId: string;
      input: CountLineInput;
    },
  ): Promise<void> {
    const count = await tx.cycleCount.findUnique({
      where: { id: opts.cycleCountId },
      select: { id: true, status: true, warehouseId: true },
    });
    if (!count) throw new NotFoundException('Cycle count not found.');
    const allowed = opts.allowedStatuses ?? [opts.requiredStatus ?? CycleCountStatus.in_progress];
    if (!allowed.includes(count.status)) {
      throw new InvalidStateException('Cycle count is closed and cannot be edited.');
    }

    const line = await tx.cycleCountLine.findFirst({
      where: { id: opts.lineId, cycleCountId: opts.cycleCountId },
      include: {
        product: { select: { id: true, uom: true } },
        location: { select: { id: true, warehouseId: true } },
      },
    });
    if (!line) throw new NotFoundException('Cycle count line not found.');
    if (line.location.warehouseId !== count.warehouseId) {
      throw new NotFoundException('Cycle count line not found.');
    }

    const actual = parseActualQuantity(opts.input.actualQuantity);
    validateActualQuantityForProduct(line.product.uom as ProductUom, actual);

    const discrepancy = computeCycleCountDiscrepancy(line.expectedQuantity, actual);
    const now = new Date();

    // Lines remain freely editable until the cycle count itself is confirmed/completed.
    const updated = await tx.cycleCountLine.updateMany({
      where: {
        id: opts.lineId,
        cycleCountId: opts.cycleCountId,
        status: { in: ['pending', 'counted', 'skipped'] },
      },
      data: {
        actualQuantity: actual,
        discrepancyQuantity: discrepancy,
        status: 'counted',
        countedBy: opts.userId,
        countedAt: now,
        countNotes: opts.input.countNotes?.trim() || null,
      },
    });
    if (updated.count === 0) {
      throw new ConflictException(
        'Could not update this location line. Refresh and try again.',
      );
    }
  }

  async skipLine(
    tx: Tx,
    opts: {
      cycleCountId: string;
      lineId: string;
      requiredStatus?: CycleCountStatus;
      allowedStatuses?: CycleCountStatus[];
      userId: string;
      countNotes?: string;
    },
  ): Promise<void> {
    const count = await tx.cycleCount.findUnique({
      where: { id: opts.cycleCountId },
      select: { status: true },
    });
    if (!count) throw new NotFoundException('Cycle count not found.');
    const allowed = opts.allowedStatuses ?? [opts.requiredStatus ?? CycleCountStatus.in_progress];
    if (!allowed.includes(count.status)) {
      throw new InvalidStateException('Cycle count is closed and cannot be edited.');
    }

    const updated = await tx.cycleCountLine.updateMany({
      where: {
        id: opts.lineId,
        cycleCountId: opts.cycleCountId,
        status: { in: ['pending', 'counted', 'skipped'] },
      },
      data: {
        status: 'skipped',
        actualQuantity: null,
        discrepancyQuantity: null,
        countedBy: opts.userId,
        countedAt: new Date(),
        countNotes: opts.countNotes?.trim() || null,
      },
    });
    if (updated.count === 0) {
      throw new ConflictException(
        'Could not skip this location line. Refresh and try again.',
      );
    }
  }
}
