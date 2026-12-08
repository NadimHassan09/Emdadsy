import { isArabicUi } from '../../lib/ui-text';
import { StatusPill, type Tone } from '@ds5';

import { statusLabel } from '../../../../shared/design-system-next/lib/statusMeta';

/** Tone by meaning for the inbound / outbound / internal-transfer order statuses. */
const ORDER_STATUS_TONE: Record<string, Tone> = {
  draft: 'neutral',
  pending_approval: 'warning',
  pending_stock: 'warning',
  confirmed: 'info',
  in_progress: 'info',
  allocated: 'info',
  picking: 'warning',
  packing: 'warning',
  waiting_for_shipping_method: 'warning',
  waiting_for_shipping_details: 'warning',
  ready_to_ship: 'info',
  shipped: 'info',
  partially_received: 'orange',
  completed: 'success',
  externally_fulfilled: 'violet',
  cancelled: 'danger',
};

export function orderStatusTone(status: string | null | undefined): Tone {
  return ORDER_STATUS_TONE[String(status ?? '').toLowerCase()] ?? 'neutral';
}

/** Design-system status pill (words, tone by meaning) for a WMS order status. */
export function OrderStatusPill({ status, isArabic = isArabicUi() }: { status: string; isArabic?: boolean }) {
  return <StatusPill tone={orderStatusTone(status)}>{statusLabel(status, isArabic)}</StatusPill>;
}
