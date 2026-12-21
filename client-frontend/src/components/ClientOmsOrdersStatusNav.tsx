import type { ReactElement } from 'react';

import { PillTabs, StatusCards, type IconName, type Tone } from '@ds5';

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
  const deliveryLabel = isArabic ? 'خارج للتسليم' : 'Out for delivery';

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
        <div className="ed-tabs-row">
          <span className="ed-tabs-label">{deliveryLabel}</span>
          <PillTabs
            size="sm"
            label={deliveryLabel}
            value={failedAttempt ? 'failed' : 'all'}
            onChange={(v) => onFailedAttemptChange?.(v === 'failed')}
            items={[
              {
                value: 'all',
                label: isArabic ? 'الكل قيد التوصيل' : 'All out for delivery',
                count: counts?.byStatus?.shipped ?? null,
              },
              {
                value: 'failed',
                label: isArabic ? 'مع محاولة فاشلة' : 'With a failed attempt',
                // P-012 (client 2026-12-21): a red icon, and red instead of green when selected.
                icon: 'alert',
                tone: 'danger',
                count: counts?.byStatus?.[OUT_FOR_DELIVERY_FAILED_ATTEMPT_KEY] ?? null,
              },
            ]}
          />
        </div>
      ) : null}
    </div>
  );
}
