import { CodApi, COD_STATUS_LABELS, type CodRecordStatus } from '../api/oms';
import { errorText, type ApplyOutcome, type LookupOutcome, type ReviewEntry } from './scanner/scan-review';

/**
 * M2-09: COD statuses that can be set by scanning. "Paid out" is not one of them: money handed over
 * is confirmed on the record, or with the selected records ("Set N selected").
 */
export const COD_SCAN_STATUSES = ['pending', 'available'] as const satisfies readonly CodRecordStatus[];

const LABELS = COD_STATUS_LABELS;

export function codStatusLabel(status: string, isArabic: boolean): string {
  const l = LABELS[status as CodRecordStatus];
  if (!l) return status;
  return isArabic ? l.ar : l.en;
}

export type CodReviewPayload = { codRecordId: string };

/** Read-only: what the scanned waybill points at. */
export async function codReviewLookup(
  code: string,
  target: CodRecordStatus,
  isArabic: boolean,
): Promise<LookupOutcome<CodReviewPayload>> {
  try {
    const hit = await CodApi.lookupByScan(code);
    return {
      ok: true,
      entry: {
        id: hit.omsOrderId,
        title: hit.orderNumber,
        from: codStatusLabel(hit.status, isArabic),
        noChange: hit.status === target,
        payload: { codRecordId: hit.codRecordId },
      },
    };
  } catch (error) {
    const message = errorText(error, isArabic ? 'فشل المسح.' : 'Scan failed.');
    // The server's not-found text names the code, which the result screen already shows in its chip.
    const notFound = /^No order found for code/i.test(message);
    return { ok: false, message, detail: notFound ? (isArabic ? 'لا يوجد طلب بهذا الرمز.' : 'No order has this code.') : undefined };
  }
}

/** The same per-record change as the record page and "Set N selected". */
export async function codReviewApply(entry: ReviewEntry<CodReviewPayload>, target: CodRecordStatus): Promise<ApplyOutcome> {
  if (entry.noChange) return { state: 'unchanged' };
  try {
    await CodApi.setStatus(entry.payload.codRecordId, target);
    return { state: 'ok' };
  } catch (error) {
    return { state: 'error', message: errorText(error, 'Could not update.') };
  }
}
