import { useState, type ReactElement } from 'react';

import { SectionCollapseToggle } from './SectionCollapseToggle';

import { timelineActorLabel } from '../../lib/timeline-actor';
import type { OmsOrderDetail, OmsOrderEvent } from '../../api/oms';
import { tr, isArabicUi } from '../../lib/ui-text';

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
  icon: string;
};

const MILESTONES: MilestoneDef[] = [
  { key: 'waiting_for_confirmation', get label() {
    return tr('Waiting for confirmation', 'بانتظار التأكيد');
  }, icon: 'fa-hourglass-half' },
  { key: 'confirmed', get label() {
    return tr('Confirmed', 'مؤكد');
  }, icon: 'fa-square-check' },
  { key: 'processing', get label() {
    return tr('Processing', 'قيد المعالجة');
  }, icon: 'fa-box-open' },
  { key: 'ready_to_ship', get label() {
    return tr('Ready to ship', 'جاهز للشحن');
  }, icon: 'fa-paper-plane' },
  { key: 'shipped', get label() {
    return tr('Out for delivery', 'خرج للتسليم');
  }, icon: 'fa-truck' },
  { key: 'delivered', get label() {
    return tr('Delivered', 'تم التسليم');
  }, icon: 'fa-box' },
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

function formatStepTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-US', {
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

/** Arabic names for the timeline event codes; English keeps the code wording. */
const EVENT_LABELS_AR: Record<string, string> = {
  'oms.created': 'تم إنشاء الطلب',
  'order.waiting_for_confirmation': 'الطلب بانتظار التأكيد',
  'order.confirmed_waiting_for_admin_approval': 'تم التأكيد، بانتظار موافقة الإدارة',
  'oms.confirmed': 'تم تأكيد الطلب',
  'oms.approved': 'تمت الموافقة على الطلب',
  'oms.processing': 'الطلب قيد المعالجة',
  'oms.ready_to_ship': 'جاهز للشحن',
  'order.ready_to_ship': 'جاهز للشحن',
  'oms.shipped': 'خرج للتوصيل',
  'order.shipped': 'خرج للتوصيل',
  'oms.out_for_delivery': 'خرج للتوصيل',
  'oms.delivered': 'تم التسليم',
  'order.delivered': 'تم التسليم',
  'oms.cancelled': 'تم إلغاء الطلب',
  'oms.return_pending_receipt': 'مرتجع بانتظار الاستلام',
  'oms.returned': 'تم استلام المرتجع',
  'outbound.created': 'تم إنشاء أمر الصادر',
  'shipping.details.completed': 'اكتملت تفاصيل الشحن',
  'cod.generated': 'تم إنشاء مبلغ الدفع عند الاستلام',
  'cod.status_changed': 'تغيرت حالة الدفع عند الاستلام',
  'oms_return.created': 'تم إنشاء مرتجع',
  'return.warehouse_confirmed': 'أكد المستودع استلام المرتجع',
};

function timelineEventLabel(eventType: string): string {
  const english = eventType.replace(/\./g, ' ');
  return isArabicUi() ? EVENT_LABELS_AR[eventType] ?? english : english;
}

function firstEventAt(timeline: OmsOrderEvent[] | undefined, types: string[]): string | null {
  if (!timeline?.length) return null;
  const set = new Set(types);
  const hit = timeline.find((e) => set.has(e.eventType));
  return hit?.createdAt ?? null;
}

function stepTimestamp(key: MilestoneKey, order: OmsOrderDetail): string | null {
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
export function trackingCurrentKey(order: OmsOrderDetail): MilestoneKey {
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
    : 'border-t-2 border-dashed border-slate-300';
}

type Props = {
  order: OmsOrderDetail;
};

export function OmsOrderTrackingPanel({ order }: Props): ReactElement {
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
  // Owner 2026-12-12: the timeline is long and technical, so it starts collapsed.
  const [timelineOpen, setTimelineOpen] = useState(false);
  const timelineCount = order.timeline?.length ?? 0;

  return (
    <section className="overflow-hidden rounded-xl border border-border-subtle bg-surface-card shadow-sm">
      <div className="flex items-center gap-2.5 border-b border-border-subtle bg-surface-card-muted px-4 py-3 sm:px-5">
        <span
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500"
          aria-hidden="true"
        >
          <i className="fa-solid fa-truck text-sm" />
        </span>
        <h2 className="text-sm font-semibold text-text-strong">{tr('Order tracking', 'تتبع الطلب')}</h2>
      </div>

      <div className="p-4 sm:p-5">
        {isCancelled ? (
          <p className="text-sm text-text-muted">{tr('This order was cancelled.', 'تم إلغاء هذا الطلب.')}</p>
        ) : (
          <div className="overflow-x-auto pb-1">
            <ol
              className="flex min-w-[720px] items-start"
              aria-label={tr(`Order tracking: step ${currentIdx + 1} of ${MILESTONES.length}`, `تتبع الطلب: الخطوة ${currentIdx + 1} من ${MILESTONES.length}`)}
            >
              {MILESTONES.map((step, idx) => {
                const isCurrent = idx === currentIdx && !isFullyDelivered;
                const isDone = idx < currentIdx || (isFullyDelivered && idx <= currentIdx);
                const filled = isDone || isCurrent;
                const emphasizeLabel = filled;
                const rightSolid = idx < currentIdx || isCurrent || isFullyDelivered;
                const leftSolid = idx <= currentIdx || isFullyDelivered;
                const ts = formatStepTime(stepTimestamp(step.key, order));
                const circleTone =
                  filled && terminalBad && isCurrent
                    ? 'bg-danger-600 text-white'
                    : filled
                      ? 'bg-success-600 text-white'
                      : 'bg-slate-100 text-slate-400 ring-1 ring-slate-200';
                const labelTone =
                  emphasizeLabel && terminalBad && isCurrent
                    ? 'font-semibold text-danger-700'
                    : emphasizeLabel
                      ? 'font-semibold text-success-700'
                      : 'font-medium text-slate-500';

                return (
                  <li key={step.key} className="flex min-w-0 flex-1 flex-col items-center">
                    <div className="flex w-full items-center">
                      <div
                        className={`h-0 flex-1 ${idx === 0 ? 'border-transparent' : connectorClass(leftSolid)}`}
                        aria-hidden="true"
                      />
                      <span
                        className={`relative z-10 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${circleTone}`}
                      >
                        <i className={`fa-solid ${step.icon} text-sm`} aria-hidden="true" />
                        {step.key === 'delivered' ? (
                          <i
                            className={`fa-solid fa-check absolute bottom-1 end-1 text-[9px] ${
                              filled ? 'text-white' : 'text-slate-400'
                            }`}
                            aria-hidden="true"
                          />
                        ) : null}
                      </span>
                      <div
                        className={`h-0 flex-1 ${
                          idx === MILESTONES.length - 1
                            ? 'border-transparent'
                            : connectorClass(rightSolid)
                        }`}
                        aria-hidden="true"
                      />
                    </div>

                    <div className="mt-3 max-w-[9rem] px-1 text-center">
                      <div className={`text-xs leading-snug ${labelTone}`}>{step.label}</div>
                      <div className="mt-1 text-[11px] tabular-nums text-slate-400">{ts}</div>
                    </div>
                  </li>
                );
              })}
            </ol>

            {terminalBad ? (
              <p
                className="mt-4 inline-flex rounded-full border border-danger-200 bg-danger-50 px-3 py-1 text-xs font-semibold text-danger-700"
                role="status"
              >
                {isRejected
                  ? tr('Rejected', 'مرفوض')
                  : isReturnPending
                    ? tr('Return pending receipt', 'مرتجع بانتظار الاستلام')
                    : tr('Returned', 'مرتجع')}
              </p>
            ) : null}
          </div>
        )}

        <div className="mt-5 border-t border-border-subtle pt-4" data-testid="order-timeline">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[10px] font-bold uppercase tracking-[0.08em] text-text-muted">{tr('Timeline', 'المخطط الزمني')}</h3>
            <SectionCollapseToggle
              open={timelineOpen}
              onToggle={() => setTimelineOpen((v) => !v)}
              count={timelineCount}
              isArabic={isArabicUi()}
              controls="order-timeline-body"
              testId="order-timeline-toggle"
            />
          </div>
          {!timelineOpen ? null : order.timeline && order.timeline.length > 0 ? (
            <ol id="order-timeline-body" className="mt-2 m-0 list-none space-y-0 p-0">
              {order.timeline.map((ev) => {
                const isShippingFeeAdjusted = ev.eventType === 'shipping_fee.adjusted';
                // M1-01 (D-127): a failed attempt is an event on an order that stays Out for delivery.
                const isFailedAttempt = ev.eventType === 'order.failed_attempt';
                // M1-01b (D-127): a staff movement entry; the status is unchanged and the comment is staff-only.
                const isMovementEntry = ev.eventType === 'order.movement_entry';
                // Owner 2026-12-11: staff removed an entry added by mistake (staff only).
                const isMovementRemoved = ev.eventType === 'order.movement_entry_removed';
                const payload = (ev.payload ?? {}) as Record<string, any>;
                const removedNote = (isFailedAttempt || isMovementEntry) && payload.removedAt ? tr(' (deleted)', ' (محذوفة)') : '';

                return (
                  <li
                    key={ev.id}
                    className="flex flex-col gap-1 border-b border-border-subtle py-3 last:border-b-0"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-sm font-medium text-text-strong">
                        {isShippingFeeAdjusted
                          ? tr('Shipping fee adjusted', 'تم تعديل رسوم الشحن')
                          : isFailedAttempt
                            ? tr('Failed attempt recorded', 'تم تسجيل محاولة تسليم فاشلة')
                            : isMovementEntry
                              ? tr(`Movement entry: ${String(payload.labelEn ?? payload.labelKey ?? '')}`, `قيد حركة: ${String(payload.labelEn ?? payload.labelKey ?? '')}`)
                              : isMovementRemoved
                                ? tr(`Movement entry deleted: ${String(payload.labelEn ?? payload.labelKey ?? '')}`, `حُذفت حركة: ${String(payload.labelAr ?? payload.labelEn ?? payload.labelKey ?? '')}`)
                                : timelineEventLabel(ev.eventType)}
                        {removedNote}
                        {timelineActorLabel(ev) ? (
                          <span className="ms-2 text-xs font-normal text-text-muted">
                            · {timelineActorLabel(ev)}
                          </span>
                        ) : null}
                      </span>
                      <time className="text-xs tabular-nums text-text-muted" dateTime={ev.createdAt}>
                        {new Date(ev.createdAt).toLocaleString()}
                      </time>
                    </div>

                    {(isFailedAttempt || isMovementEntry) && payload.comment ? (
                      <p className="m-0 text-xs text-text-body">
                        <span className="text-text-muted">{tr('Comment (staff only):', 'تعليق (للموظفين فقط):')}</span>{' '}
                        <span className="italic">"{String(payload.comment)}"</span>
                      </p>
                    ) : null}

                    {isShippingFeeAdjusted ? (
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-body">
                        {/* D-182: without a new fee the server left the dollars out. */}
                        {payload.newShippingFee != null ? (
                        <span>
                          <span className="text-text-muted">{tr('Fee:', 'الرسوم:')}</span>{' '}
                          <span className="line-through text-text-muted">
                            {payload.previousShippingFee ?? '—'}
                          </span>{' '}
                          → <strong className="text-text-strong">{payload.newShippingFee}</strong>
                        </span>
                        ) : null}
                        {payload.difference != null ? (
                          <span
                            className={`font-semibold ${
                              payload.difference > 0
                                ? 'text-status-warning-fg'
                                : payload.difference < 0
                                  ? 'text-status-success-fg'
                                  : 'text-text-muted'
                            }`}
                          >
                            ({payload.difference > 0 ? `+${payload.difference}` : payload.difference})
                          </span>
                        ) : null}
                        {payload.reason ? (
                          <span className="text-text-muted">{tr('Reason: ', 'السبب: ')}<span className="italic text-text-body">"{payload.reason}"</span>
                          </span>
                        ) : null}
                        {payload.mode === 'bulk' ? (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">{tr('Bulk action', 'إجراء جماعي')}</span>
                        ) : null}
                        {payload.invoiceReference ? (
                          <span className="rounded bg-status-warning-bg px-1.5 py-0.5 text-[10px] font-medium text-status-warning-fg">{tr('Invoice: ', 'الفاتورة: ')}{payload.invoiceReference.invoiceNumber} ({payload.invoiceReference.status})
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p id="order-timeline-body" className="mt-2 text-sm text-text-muted">{tr('No tracking events yet.', 'لا توجد أحداث تتبع بعد.')}</p>
          )}
        </div>
      </div>
    </section>
  );
}
