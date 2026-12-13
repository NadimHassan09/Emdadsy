import type { ReactElement } from 'react';

import { StatusCards, type IconName, type Tone } from '@ds5';

import { clientOmsCommercialStatusLabel } from '../lib/client-oms-commercial-status';
import type { ClientOmsOrdersNavCounts } from '../services/clientOmsOrdersService';

/** `nav-counts` key for the "With a failed attempt" sub-count (M1-01, D-127). */
export const OUT_FOR_DELIVERY_FAILED_ATTEMPT_KEY = 'out_for_delivery_failed_attempt';

type StatusCard = {
  value: string;
  labelAr: string;
  labelEn: string;
  tone: Tone;
  icon: IconName;
};

/**
 * Owner 2026-12-13 (client request): the same cards as the admin OMS list — the shared design-system
 * StatusCards, with the admin's tone and icon per status (frontend/src/components/oms/OmsOrdersStatusNav.tsx).
 */
const STATUS_CARDS: StatusCard[] = [
  { value: '', labelAr: 'جميع الحالات', labelEn: 'All statuses', tone: 'neutral', icon: 'grid' },
  { value: 'waiting_for_confirmation', labelAr: 'بانتظار التأكيد', labelEn: 'Waiting for confirmation', tone: 'warning', icon: 'hourglass' },
  { value: 'confirmed_waiting_for_admin_approval', labelAr: 'بانتظار الإدارة', labelEn: 'Waiting for admin', tone: 'orange', icon: 'shield-check' },
  { value: 'processing', labelAr: 'قيد المعالجة', labelEn: 'Processing', tone: 'blue', icon: 'package-open' },
  { value: 'ready_to_ship', labelAr: 'جاهز للشحن', labelEn: 'Ready to ship', tone: 'teal', icon: 'package-check' },
  { value: 'shipped', labelAr: 'خارج للتسليم', labelEn: 'Out for delivery', tone: 'info', icon: 'truck' },
  { value: 'delivered', labelAr: 'تم التسليم', labelEn: 'Delivered', tone: 'success', icon: 'circle-check' },
  { value: 'return_pending_receipt', labelAr: 'مرتجع بانتظار الاستلام', labelEn: 'Return pending receipt', tone: 'fuchsia', icon: 'undo' },
  { value: 'returned', labelAr: 'مرتجع مستلم', labelEn: 'Return received', tone: 'violet', icon: 'archive-restore' },
  { value: 'cancelled', labelAr: 'ملغي', labelEn: 'Cancelled', tone: 'danger', icon: 'circle-x' },
];

type Props = {
  isArabic: boolean;
  status: string;
  /** M1-01 (D-127): the "With a failed attempt" sub-filter of Out for delivery. */
  failedAttempt?: boolean;
  counts?: ClientOmsOrdersNavCounts | null;
  onStatusChange: (status: string) => void;
  onFailedAttemptChange?: (failedAttempt: boolean) => void;
};

function formatCount(value: number | undefined): string {
  if (value == null || Number.isNaN(value)) return '—';
  return value.toLocaleString('en-US');
}

export function ClientOmsOrdersStatusNav({
  isArabic,
  status,
  failedAttempt = false,
  counts,
  onStatusChange,
  onFailedAttemptChange,
}: Props): ReactElement {
  const selectedStatus = status || '';
  const showDeliverySubFilter = selectedStatus === 'shipped';

  return (
    <div className="ed-stack my-3" style={{ gap: 'var(--ed-space-3)' }}>
      <StatusCards
        label={isArabic ? 'الحالات العامة' : 'General statuses'}
        value={selectedStatus}
        onChange={onStatusChange}
        items={STATUS_CARDS.map((card) => ({
          value: card.value,
          tone: card.tone,
          icon: card.icon,
          label: isArabic ? card.labelAr : card.labelEn,
          title: card.value ? clientOmsCommercialStatusLabel(card.value, isArabic) : undefined,
          count: (card.value === '' ? counts?.total : counts?.byStatus?.[card.value]) ?? null,
        }))}
      />

      {showDeliverySubFilter ? (
        <div
          role="group"
          aria-label={isArabic ? 'خارج للتسليم' : 'Out for delivery'}
          className="mt-3 flex flex-wrap items-center gap-2"
        >
          <SubFilterChip
            label={isArabic ? 'الكل قيد التوصيل' : 'All out for delivery'}
            count={counts?.byStatus?.shipped}
            active={!failedAttempt}
            onClick={() => onFailedAttemptChange?.(false)}
          />
          <SubFilterChip
            label={isArabic ? 'مع محاولة فاشلة' : 'With a failed attempt'}
            count={counts?.byStatus?.[OUT_FOR_DELIVERY_FAILED_ATTEMPT_KEY]}
            active={failedAttempt}
            onClick={() => onFailedAttemptChange?.(true)}
          />
        </div>
      ) : null}
    </div>
  );
}

function SubFilterChip({
  label,
  count,
  active,
  onClick,
}: {
  label: string;
  count: number | undefined;
  active: boolean;
  onClick: () => void;
}): ReactElement {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={[
        'inline-flex min-h-10 cursor-pointer select-none items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors',
        'focus-visible:outline-2 focus-visible:outline-offset-2',
        active
          ? 'border-brand-600 bg-brand-600 text-white'
          : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700',
      ].join(' ')}
    >
      {label}
      <span
        className={[
          'rounded-full px-2 text-xs tabular-nums',
          active ? 'bg-white/20' : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-200',
        ].join(' ')}
      >
        {formatCount(count)}
      </span>
    </button>
  );
}

