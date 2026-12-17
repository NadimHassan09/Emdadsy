import type { ReactElement } from 'react';

import { Card, cn } from '@ds';

import { isClientArabic } from '../lib/client-ui-language';
import type { ClientOmsOrderDetail, ClientOmsOrderEvent } from '../services/clientOmsOrdersService';

type MilestoneKey =
  | 'waiting_for_confirmation'
  | 'confirmed'
  | 'processing'
  | 'ready_to_ship'
  | 'shipped'
  | 'delivered';

type MilestoneDef = {
  key: MilestoneKey;
  label: string;
  labelAr: string;
  /** Font Awesome solid icon class without the `fa-solid` prefix. */
  icon: string;
};

const MILESTONES: MilestoneDef[] = [
  {
    key: 'waiting_for_confirmation',
    label: 'Waiting for confirmation',
    labelAr: 'بانتظار التأكيد',
    icon: 'fa-hourglass-half',
  },
  {
    key: 'confirmed',
    label: 'Confirmed',
    labelAr: 'مؤكد',
    icon: 'fa-square-check',
  },
  {
    key: 'processing',
    label: 'Processing',
    labelAr: 'قيد المعالجة',
    icon: 'fa-box-open',
  },
  {
    key: 'ready_to_ship',
    label: 'Ready to ship',
    labelAr: 'جاهز للشحن',
    icon: 'fa-paper-plane',
  },
  {
    key: 'shipped',
    label: 'Out for delivery',
    labelAr: 'خارج للتسليم',
    icon: 'fa-truck',
  },
  {
    key: 'delivered',
    label: 'Delivered',
    labelAr: 'تم التسليم',
    icon: 'fa-box',
  },
];

function resolveCurrentKey(status: string): MilestoneKey | null {
  switch (status) {
    case 'waiting_for_confirmation':
    case 'draft':
      return 'waiting_for_confirmation';
    case 'confirmed_waiting_for_admin_approval':
    case 'pending_approval':
    case 'confirmed':
      return 'confirmed';
    case 'processing':
    case 'pending':
    case 'approved':
    case 'allocated':
    case 'picking':
    case 'packing':
      return 'processing';
    case 'ready_to_ship':
      return 'ready_to_ship';
    case 'shipped':
    case 'failed_delivery': // M1-01 (D-127): legacy value, shown as Out for delivery
    case 'out_for_delivery':
      return 'shipped';
    case 'delivered':
    case 'completed':
      return 'delivered';
    default:
      // Returns, rejected and any status not listed here: see trackingCurrentKey.
      return null;
  }
}

function formatStepTime(iso: string | null | undefined, isArabic: boolean): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString(isArabic ? 'ar' : 'en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function firstEventAt(
  timeline: ClientOmsOrderEvent[] | undefined,
  types: string[],
): string | null {
  if (!timeline?.length) return null;
  const set = new Set(types);
  const hit = timeline.find((e) => set.has(e.eventType));
  return hit?.createdAt ?? null;
}

function stepTimestamp(key: MilestoneKey, order: ClientOmsOrderDetail): string | null {
  const timeline = order.timeline;
  switch (key) {
    case 'waiting_for_confirmation':
      return (
        order.submittedAt ??
        firstEventAt(timeline, [
          'order.waiting_for_confirmation',
          'oms.created',
          'order.created',
        ]) ??
        order.createdAt
      );
    case 'confirmed':
      return (
        order.confirmedAt ??
        firstEventAt(timeline, ['oms.confirmed', 'order.confirmed_waiting_for_admin_approval'])
      );
    case 'processing':
      return (
        order.approvedAt ??
        firstEventAt(timeline, ['oms.approved', 'oms.processing', 'outbound.created'])
      );
    case 'ready_to_ship':
      return firstEventAt(timeline, ['oms.ready_to_ship', 'order.ready_to_ship']);
    case 'shipped':
      return (
        order.outForDeliveryAt ??
        firstEventAt(timeline, ['oms.shipped', 'oms.out_for_delivery', 'order.shipped'])
      );
    case 'delivered':
      return order.deliveredAt ?? firstEventAt(timeline, ['oms.delivered', 'order.delivered']);
    default:
      return null;
  }
}

/** Statuses that end the journey early: the card shows how far the order really got. */
const RETURN_STATUSES = new Set(['return_pending_receipt', 'returned']);

/**
 * Production 2026-12-17 (OMS-2026-10975, OMS-2026-11007): orders in "Return pending receipt" were
 * shown at "Waiting for confirmation", because any status not listed in resolveCurrentKey fell back
 * to the first step, while the shipment movement below showed the carrier's return.
 * For a return, a rejected order or any other unlisted status, the current step is now the furthest
 * step the order reached (the same dates shown under each step). A return always left the warehouse,
 * so it is at least "Out for delivery".
 */
export function trackingCurrentKey(order: ClientOmsOrderDetail): MilestoneKey {
  const mapped = resolveCurrentKey(order.status);
  if (mapped) return mapped;
  let furthest = 0;
  MILESTONES.forEach((step, idx) => {
    if (stepTimestamp(step.key, order)) furthest = idx;
  });
  if (RETURN_STATUSES.has(order.status)) {
    furthest = Math.max(furthest, MILESTONES.findIndex((m) => m.key === 'shipped'));
  }
  return MILESTONES[furthest].key;
}

function connectorClass(solid: boolean): string {
  return solid
    ? 'border-t-2 border-solid border-success-600'
    : 'border-t-2 border-dashed border-border-strong';
}

function t(label: string, isArabic: boolean): string {
  if (!isArabic) return label;
  const ar: Record<string, string> = {
    'Order tracking': 'تتبع الطلب',
    'This order was cancelled.': 'تم إلغاء هذا الطلب.',
    Rejected: 'مرفوض',
    Returned: 'مرتجع',
    'Return pending receipt': 'مرتجع بانتظار الاستلام',
  };
  return ar[label] ?? label;
}

type Props = {
  order: ClientOmsOrderDetail;
};

export function ClientOrderTrackingPanel({ order }: Props): ReactElement {
  const isArabic = isClientArabic();
  const label = (s: string) => t(s, isArabic);
  const isReturned = order.status === 'returned';
  const isRejected = order.status === 'rejected';
  const isCancelled = order.status === 'cancelled';
  const isReturnPending = order.status === 'return_pending_receipt';
  const terminalBad = isReturned || isRejected || isReturnPending;
  const currentKey = trackingCurrentKey(order);
  const currentIdx = Math.max(
    0,
    MILESTONES.findIndex((m) => m.key === currentKey),
  );
  const isFullyDelivered = order.status === 'delivered' || order.status === 'completed';

  return (
    <Card padding="none">
      <Card.Header>
        <Card.Title>{label('Order tracking')}</Card.Title>
      </Card.Header>

      <Card.Body className="px-4 py-4 sm:px-5">
        {isCancelled ? (
          <p className="text-sm text-text-muted">{label('This order was cancelled.')}</p>
        ) : (
          <div className="overflow-x-auto pb-1">
            <ol
              className="flex w-full items-start"
              aria-label={`Order tracking: step ${currentIdx + 1} of ${MILESTONES.length}`}
            >
              {MILESTONES.map((step, idx) => {
                const isCurrent = idx === currentIdx && !isFullyDelivered;
                const isDone = idx < currentIdx || (isFullyDelivered && idx <= currentIdx);
                const filled = isDone || isCurrent;
                const emphasizeLabel = filled;

                // Connector to the next step is solid green once this step is current or done.
                const endSolid = idx < currentIdx || isCurrent || isFullyDelivered;
                // Incoming connector from previous is solid when previous is done/current.
                const startSolid = idx <= currentIdx || isFullyDelivered;

                const stepLabel = isArabic ? step.labelAr : step.label;
                const ts = formatStepTime(stepTimestamp(step.key, order), isArabic);
                const circleTone =
                  filled && terminalBad && isCurrent
                    ? 'bg-danger-600 text-white'
                    : filled
                      ? 'bg-success-600 text-white'
                      : 'bg-surface-sunken text-text-faint ring-1 ring-border';
                const labelTone =
                  emphasizeLabel && terminalBad && isCurrent
                    ? 'font-semibold text-danger-700'
                    : emphasizeLabel
                      ? 'font-semibold text-success-700'
                      : 'font-medium text-text-muted';

                return (
                  <li key={step.key} className="flex min-w-28 flex-1 flex-col items-center">
                    <div className="flex w-full items-center">
                      <div
                        className={cn('h-0 flex-1', idx === 0 ? 'border-transparent' : connectorClass(startSolid))}
                        aria-hidden="true"
                      />
                      <span
                        className={cn(
                          'relative z-10 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full',
                          circleTone,
                        )}
                      >
                        <i className={`fa-solid ${step.icon} text-sm`} aria-hidden="true" />
                      </span>
                      <div
                        className={cn(
                          'h-0 flex-1',
                          idx === MILESTONES.length - 1 ? 'border-transparent' : connectorClass(endSolid),
                        )}
                        aria-hidden="true"
                      />
                    </div>

                    <div className="mt-3 max-w-36 px-1 text-center">
                      <div className={cn('text-xs leading-snug', labelTone)}>{stepLabel}</div>
                      <div className="mt-1 text-xs tabular-nums text-text-faint">{ts}</div>
                    </div>
                  </li>
                );
              })}
            </ol>

            {terminalBad ? (
              <p
                className="mt-4 inline-flex rounded-full border border-status-danger-border bg-status-danger-bg px-3 py-1 text-xs font-semibold text-status-danger-fg"
                role="status"
              >
                {isRejected ? label('Rejected') : isReturnPending ? label('Return pending receipt') : label('Returned')}
              </p>
            ) : null}
          </div>
        )}

        {/* Owner 2026-12-12: no Timeline section for clients (too technical); the steps above and the
            shipment movement below are what the client follows. */}
      </Card.Body>
    </Card>
  );
}
