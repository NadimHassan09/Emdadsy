import type { ReactElement } from 'react';

import { PillTabs, StatusCards, type IconName, type Tone } from '@ds5';

import type { OmsOrdersNavCounts } from '../../api/oms';
import { omsCommercialStatusLabel } from '../../lib/oms-commercial-status';
import {
  omsOperationalStageLabel,
  operationalStagesForStatus,
  type OmsOperationalStage,
} from '../../lib/oms-operational-stage';

/** `statusNavCounts` key for the "With a failed attempt" sub-count (M1-01, D-127). */
export const OUT_FOR_DELIVERY_FAILED_ATTEMPT_KEY = 'out_for_delivery_failed_attempt';

type StatusTab = {
  value: string;
  labelAr: string;
  labelEn: string;
  tone: Tone;
  icon: IconName;
};

/** Existing commercial statuses. Values are unchanged; labels in sentence case (design system v5). */
const STATUS_TABS: StatusTab[] = [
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
  operationalStage: string;
  /** M1-01 (D-127): the "With a failed attempt" sub-filter of Out for delivery. */
  failedAttempt?: boolean;
  counts?: OmsOrdersNavCounts | null;
  onStatusChange: (status: string) => void;
  onStageChange: (stage: string) => void;
  onFailedAttemptChange?: (failedAttempt: boolean) => void;
};

/**
 * Status strip of the OMS orders list: design-system StatusCards (colour-coded toggle cards with an
 * icon, aria-pressed and a count). Processing / Ready to ship add an operational-stage row; Out for delivery adds the
 * failed-attempt row (M1-01).
 */
export function OmsOrdersStatusNav({
  isArabic,
  status,
  operationalStage,
  failedAttempt = false,
  counts,
  onStatusChange,
  onStageChange,
  onFailedAttemptChange,
}: Props): ReactElement {
  const selectedStatus = status || '';
  const showStages = selectedStatus === 'processing' || selectedStatus === 'ready_to_ship';
  const stageOptions = operationalStagesForStatus(selectedStatus);
  const selectedStage = showStages ? operationalStage : '';
  const showDeliverySubFilter = selectedStatus === 'shipped';
  const allCount =
    selectedStatus === 'ready_to_ship'
      ? counts?.byStatus?.ready_to_ship
      : counts?.byStatus?.processing;
  const generalLabel = isArabic ? 'الحالات العامة' : 'General statuses';
  const stagesLabel = isArabic ? 'المراحل التشغيلية' : 'Operational stages';
  const deliveryLabel = isArabic ? 'خارج للتسليم' : 'Out for delivery';

  return (
    <div className="ed-stack" style={{ gap: 'var(--ed-space-3)' }}>
      <StatusCards
        label={generalLabel}
        value={selectedStatus}
        onChange={onStatusChange}
        items={STATUS_TABS.map((tab) => ({
          value: tab.value,
          tone: tab.tone,
          icon: tab.icon,
          label: isArabic ? tab.labelAr : tab.labelEn,
          title: tab.value ? omsCommercialStatusLabel(tab.value, isArabic) : undefined,
          count: (tab.value === '' ? counts?.total : counts?.byStatus?.[tab.value]) ?? null,
        }))}
      />

      {showStages && stageOptions.length > 0 ? (
        <div className="ed-tabs-row">
          <span className="ed-tabs-label">{stagesLabel}</span>
          <PillTabs
            size="sm"
            label={stagesLabel}
            value={selectedStage}
            onChange={onStageChange}
            items={[
              { value: '', label: isArabic ? 'الكل' : 'All', count: allCount ?? null },
              ...stageOptions.map((stage) => ({
                value: stage,
                label: omsOperationalStageLabel(stage, isArabic),
                count: counts?.stages?.[stage as OmsOperationalStage] ?? null,
              })),
            ]}
          />
        </div>
      ) : null}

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
