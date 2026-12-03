import type {
  CreateReturnOrderLineInput,
  ReturnItemDisposition,
  ReturnLineStatus,
  ReturnOrderStatus,
} from '../api/returns';
import { canPostDisposition } from './return-labels';

export interface DraftReturnLine {
  productId: string;
  outboundOrderLineId: string;
  lotId: string;
  expectedQuantity: string;
}

export type NewReturnValidationErrorCode =
  | 'missing_company'
  | 'missing_warehouse'
  | 'no_lines'
  | 'invalid_quantity'
  | 'duplicate_line'
  | 'exceeds_quota'
  | 'missing_lot';

export type NewReturnValidationResult =
  | { ok: true; lines: CreateReturnOrderLineInput[] }
  | { ok: false; errorCode: NewReturnValidationErrorCode };

export function validateNewReturnForm(input: {
  companyId: string;
  warehouseId: string;
  outboundId: string;
  lines: DraftReturnLine[];
  productTrackingById: Map<string, string>;
  quotaByOutboundLineId: Map<string, number>;
}): NewReturnValidationResult {
  if (!input.companyId.trim()) return { ok: false, errorCode: 'missing_company' };
  if (!input.warehouseId.trim()) return { ok: false, errorCode: 'missing_warehouse' };

  const built: CreateReturnOrderLineInput[] = [];
  const seenOutbound = new Set<string>();
  const seenProductLot = new Set<string>();

  for (const row of input.lines) {
    const hasSelection = input.outboundId ? !!row.outboundOrderLineId : !!row.productId;
    if (!hasSelection && !row.expectedQuantity.trim()) continue;
    if (!hasSelection) return { ok: false, errorCode: 'no_lines' };

    const qty = Number(row.expectedQuantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      return { ok: false, errorCode: 'invalid_quantity' };
    }

    if (input.outboundId && row.outboundOrderLineId) {
      if (seenOutbound.has(row.outboundOrderLineId)) {
        return { ok: false, errorCode: 'duplicate_line' };
      }
      seenOutbound.add(row.outboundOrderLineId);
      const max = input.quotaByOutboundLineId.get(row.outboundOrderLineId);
      if (max != null && qty > max) {
        return { ok: false, errorCode: 'exceeds_quota' };
      }
      built.push({
        productId: row.productId,
        expectedQuantity: qty,
        outboundOrderLineId: row.outboundOrderLineId,
        ...(row.lotId ? { lotId: row.lotId } : {}),
      });
    } else if (row.productId) {
      const tracking = input.productTrackingById.get(row.productId);
      if (tracking === 'lot' && !row.lotId.trim()) {
        return { ok: false, errorCode: 'missing_lot' };
      }
      const key = `${row.productId}:${row.lotId.trim()}`;
      if (seenProductLot.has(key)) {
        return { ok: false, errorCode: 'duplicate_line' };
      }
      seenProductLot.add(key);
      built.push({
        productId: row.productId,
        expectedQuantity: qty,
        ...(row.lotId.trim() ? { lotId: row.lotId.trim() } : {}),
      });
    }
  }

  if (built.length === 0) return { ok: false, errorCode: 'no_lines' };
  return { ok: true, lines: built };
}

/** Matches backend ReturnsService.cancel: allowed on non-terminal orders with 0 received qty. */
export function canCancelReturnOrder(
  status: ReturnOrderStatus | undefined,
  lines: Array<{ receivedQuantity: string | number }>,
): boolean {
  if (!status || status === 'completed' || status === 'cancelled') return false;
  return !lines.some((l) => Number(l.receivedQuantity) > 0);
}

export function resolveReturnDetailActionState(
  status: ReturnOrderStatus | undefined,
  lines: Array<{
    expectedQuantity: string | number;
    receivedQuantity: string | number;
    lineStatus: ReturnLineStatus;
    disposition: ReturnItemDisposition | null;
    targetLocationId: string | null;
  }>,
): { canPostInventory: boolean; canComplete: boolean } {
  const openForWork = status === 'receiving' || status === 'inspecting';
  if (!openForWork || lines.length === 0) {
    return { canPostInventory: false, canComplete: false };
  }
  const hasPostableLine = lines.some(
    (l) =>
      l.lineStatus !== 'posted' &&
      Number(l.receivedQuantity) > 0 &&
      canPostDisposition(l.disposition) &&
      !!l.targetLocationId,
  );
  const allFullyReceived = lines.every(
    (l) => Number(l.receivedQuantity) >= Number(l.expectedQuantity),
  );
  const allReceivedPosted = lines.every(
    (l) => Number(l.receivedQuantity) <= 0 || l.lineStatus === 'posted',
  );
  return {
    canPostInventory: hasPostableLine,
    canComplete: allFullyReceived && allReceivedPosted,
  };
}

export interface ProcessLineLike {
  id: string;
  lineStatus: ReturnLineStatus;
  expectedQuantity: string;
  receivedQuantity: string;
  disposition: ReturnItemDisposition | null;
}

export function returnLineNeedsWork(line: ProcessLineLike): boolean {
  if (line.lineStatus === 'posted') return false;
  const expected = Number(line.expectedQuantity);
  const received = Number(line.receivedQuantity);
  if (received < expected) return true;
  if (line.lineStatus === 'received' || line.lineStatus === 'pending') return received > 0;
  if (line.lineStatus === 'inspected') {
    return (
      !line.disposition ||
      line.disposition === 'inspection_required' ||
      canPostDisposition(line.disposition)
    );
  }
  return true;
}

/** Auto-advances away from a completed/posted line to the next line that still needs work. */
export function resolveActiveReturnProcessLine<T extends ProcessLineLike>(
  lines: T[],
  activeLineId: string | null,
): T | null {
  if (lines.length === 0) return null;
  if (activeLineId) {
    const selected = lines.find((l) => l.id === activeLineId);
    if (selected && returnLineNeedsWork(selected)) return selected;
    const nextPending = lines.find(returnLineNeedsWork);
    if (nextPending) return nextPending;
    return selected ?? lines[0] ?? null;
  }
  return lines.find(returnLineNeedsWork) ?? lines.find((l) => l.lineStatus !== 'posted') ?? lines[0] ?? null;
}
