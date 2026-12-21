import { toClientMovementEvent } from '../../shipping/movement-events';
import { returnStepLabel } from '../../shipping/movement-labels';
import type { UnifiedShipmentMovementEvent } from '../../shipping/shipping-provider.interface';

/**
 * M2-02a, D-154 (owner 2026-12-21): the "latest movement" a client sees in the Orders table is the newest card of
 * the order page: the EMDAD step name and, for a failed contact or delivery, the reason in our own words. Never
 * the carrier's wording: removing carrier names was not enough ("تم تكوين شحنة متابعة", courier notes).
 * - P-010: a carrier cancel staff must still review is shown only when it is a stopped return; otherwise the
 *   order status.
 * - No movement a client may see: the order's own status and the date it reached it.
 */
export type ClientLatestMovement =
  | {
      source: 'carrier';
      text: string;
      textEn: string;
      reasonAr: string | null;
      reasonEn: string | null;
      /** Colours the dot (client-order-columns.ts). */
      code: string;
      at: Date | string | null;
    }
  | { source: 'status'; status: string; at: Date | string | null };

type ListItemInput = {
  status: string;
  statusChangedAt?: Date | string | null;
  /** Only its review flag is read. */
  lastCarrierEvent?: { needsReview?: boolean | null } | null;
};

/** The status code whose colour a step takes. */
function codeOf(labelKey: string): string {
  if (labelKey === 'shipment_stopped_return') return 'return_created';
  if (labelKey === 'babel_returned_to_warehouse' || labelKey === 'generic_returned') return 'returned_to_sender';
  if (labelKey === 'returned_customer_refused') return 'returning_to_sender';
  if (labelKey === 'babel_delivered' || labelKey === 'delivered_successfully') return 'delivered';
  if (labelKey === 'babel_out_for_delivery') return 'out_for_delivery';
  if (labelKey === 'failed_attempt') return 'delivery_failed';
  return labelKey.startsWith('generic_') ? labelKey.slice('generic_'.length) : 'in_transit';
}

export function clientLatestMovement(
  item: ListItemInput,
  latest: UnifiedShipmentMovementEvent | null | undefined,
): ClientLatestMovement {
  if (latest?.labelAr) {
    const step = returnStepLabel(item.status, latest);
    const underReview = latest.labelKey === 'generic_cancelled' && !step && Boolean(item.lastCarrierEvent?.needsReview);
    if (!underReview) {
      const shown = toClientMovementEvent(latest);
      return {
        source: 'carrier',
        text: step?.ar ?? shown.labelAr!,
        textEn: step?.en ?? shown.labelEn!,
        reasonAr: shown.reasonAr ?? null,
        reasonEn: shown.reasonEn ?? null,
        code: codeOf(step?.key ?? latest.labelKey ?? ''),
        at: latest.timestamp,
      };
    }
  }
  return { source: 'status', status: item.status, at: item.statusChangedAt ?? null };
}
