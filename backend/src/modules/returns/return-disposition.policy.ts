import { BadRequestException } from '@nestjs/common';
import { MovementType, ReturnItemDisposition, StockStatus } from '@prisma/client';

import {
  isAdjustmentStockLocationType,
  isQuarantineStorageLocationType,
} from '../../common/constants/storage-location-types';

/** Dispositions that require a follow-up inspect before inventory post. */
export const PENDING_INSPECTION_DISPOSITIONS: ReturnItemDisposition[] = [
  ReturnItemDisposition.inspection_required,
];

/** Dispositions that post inventory when applied. */
export const INVENTORY_POSTING_DISPOSITIONS: ReturnItemDisposition[] = [
  ReturnItemDisposition.restock,
  ReturnItemDisposition.quarantine,
  ReturnItemDisposition.damaged,
  ReturnItemDisposition.discard,
  ReturnItemDisposition.scrap,
];

export function isPendingInspectionDisposition(
  disposition: ReturnItemDisposition | null | undefined,
): boolean {
  return !!disposition && PENDING_INSPECTION_DISPOSITIONS.includes(disposition);
}

export function isInventoryPostingDisposition(
  disposition: ReturnItemDisposition | null | undefined,
): boolean {
  if (!disposition) return false;
  if (disposition === ReturnItemDisposition.scrap) return true;
  return INVENTORY_POSTING_DISPOSITIONS.includes(disposition);
}

export function normalizeReturnDisposition(
  disposition: ReturnItemDisposition,
): ReturnItemDisposition {
  return disposition === ReturnItemDisposition.scrap
    ? ReturnItemDisposition.discard
    : disposition;
}

export function stockStatusForDisposition(
  disposition: ReturnItemDisposition,
): StockStatus {
  switch (normalizeReturnDisposition(disposition)) {
    case ReturnItemDisposition.restock:
      return StockStatus.available;
    case ReturnItemDisposition.quarantine:
    case ReturnItemDisposition.damaged:
      return StockStatus.quarantined;
    case ReturnItemDisposition.discard:
      return StockStatus.quarantined;
    default:
      return StockStatus.available;
  }
}

/**
 * The ledger movement of a disposition (shared by the warehouse-returns posting and, since M1-05, the
 * damaged remainder of "Confirm return receipt"): discard/scrap = scrap, quarantine/damaged =
 * qc_quarantine, restock = return_receive.
 */
export function movementTypeForDisposition(disposition: ReturnItemDisposition): MovementType {
  const d = normalizeReturnDisposition(disposition);
  if (d === ReturnItemDisposition.discard) {
    return MovementType.scrap;
  }
  if (d === ReturnItemDisposition.quarantine || d === ReturnItemDisposition.damaged) {
    return MovementType.qc_quarantine;
  }
  return MovementType.return_receive;
}

export function assertLocationAllowedForDisposition(
  disposition: ReturnItemDisposition,
  locationType: string,
): void {
  const d = normalizeReturnDisposition(disposition);

  if (d === ReturnItemDisposition.restock) {
    if (!['internal', 'fridge'].includes(locationType)) {
      throw new BadRequestException(
        'Restock returns must target sellable storage (internal or fridge).',
      );
    }
    return;
  }

  if (d === ReturnItemDisposition.quarantine || d === ReturnItemDisposition.damaged) {
    if (!isQuarantineStorageLocationType(locationType)) {
      throw new BadRequestException(
        'Quarantine/damaged returns must target quarantine or scrap isolation bins.',
      );
    }
    return;
  }

  if (d === ReturnItemDisposition.discard) {
    if (locationType !== 'scrap') {
      throw new BadRequestException('Discard returns must target a scrap location.');
    }
    return;
  }

  if (!isAdjustmentStockLocationType(locationType)) {
    throw new BadRequestException('Invalid location type for return disposition.');
  }
}
