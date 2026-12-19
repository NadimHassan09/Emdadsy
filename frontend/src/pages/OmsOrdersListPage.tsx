import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { carrierFeeCell, moneyCell } from '../lib/order-money-cell';
import {
  groupByParam,
  groupDropdownCount,
  groupLevelOptions,
  OMS_GROUP_LABEL,
  OMS_GROUP_SORT_MAX,
  setGroupLevel,
  type OmsGroupKey,
} from '../lib/oms-group-levels';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import {
  Alert,
  Button,
  ButtonGroup,
  DataTable,
  DATA_TABLE_LABELS_AR,
  DATA_TABLE_LABELS_EN,
  EmptyState,
  Field,
  FilterBar,
  FloatBar,
  Icon,
  Input,
  Page,
  PageHead,
  Select,
  Sheet,
  StatusPill,
  type DataColumn,
  type FilterChip,
  type RowMenuItem,
} from '@ds5';
import { CompaniesApi } from '../api/companies';
import type { OmsOrderListItem } from '../api/oms';
import { OmsApi } from '../api/oms';
import { OutboundApi } from '../api/outbound';
import { ShippingApi } from '../api/shipping';
import { OmsOrderFormModal } from '../components/oms/OmsOrderFormModal';
import { OmsOrdersImportModal } from '../components/oms/OmsOrdersImportModal';
import { OmsOrdersExportModal } from '../components/oms/OmsOrdersExportModal';
import { OmsWaybillModal } from '../components/oms/OmsWaybillModal';
import { OmsBulkExecutionPlanModal } from '../components/oms/OmsBulkExecutionPlanModal';
import { OmsBulkShippingDetailsModal } from '../components/oms/OmsBulkShippingDetailsModal';
import { OmsCreateBatchModal } from '../components/oms/OmsCreateBatchModal';
import { OmsAddToBatchModal } from '../components/oms/OmsAddToBatchModal';
import { OmsPickBatchModal } from '../components/oms/OmsPickBatchModal';
import { OmsBatchFilter } from '../components/oms/OmsBatchFilter';
import { batchesOf, omsBatchLabel, sharedBatches, uniqueOrders } from '../lib/oms-batch-groups';
import { runInChunks } from '../lib/chunk-ids';
import { OmsOrderScanSearchModal } from '../components/oms/OmsOrderScanSearchModal';
import { ScanThenReview } from '../components/scanner/ScanThenReview';
import { OmsSingleShippingModal } from '../components/oms/OmsSingleShippingModal';
import { BulkActionResultModal } from '../components/oms/BulkActionResultModal';
import { BulkShippingProcessingModal } from '../components/shipping/BulkShippingProcessingModal';
import { OmsEditShippingFeeModal } from '../components/oms/OmsEditShippingFeeModal';
import { canSeeMoney, isFixedReadOnlyRole, isViewerRole } from '../lib/rbac';
import { useAuth } from '../auth/AuthContext';
import { ConfirmModal } from '../components/ConfirmModal';
import { OmsOrdersStatusNav } from '../components/oms/OmsOrdersStatusNav';
import { SectionSubNavCard } from '../components/SectionSubNavCard';
import { useClaimSectionNav } from '../components/section-nav-ownership';
import { useToast } from '../components/ToastProvider';
import { QK } from '../constants/query-keys';
import { orderReviewApply, orderReviewLookup, type OrderScanAction } from '../lib/oms-status-scan-review';
import {
  useChunkedServerPagination,
} from '../hooks/useChunkedServerPagination';
import { useFilters } from '../hooks/useFilters';
import { useGroupBy } from '../hooks/useGroupBy';
import { companyFilterComboboxOptions } from '../lib/company-filter-options';
import { showPermanentDelete } from '../lib/oms-order-delete';
import { DeleteOrderPermanentlyModal } from '../components/oms/DeleteOrderPermanentlyModal';
import {
  canPrintWaybill,
  mergeSkipCounts,
  planWaybills,
  waybillCutWarning,
  waybillDownloadMessage,
} from '../lib/oms-waybill-selection';
import { canCompleteDispatch, rowShippingAction, shippingStep } from '../lib/oms-shipping-actions';
import { isOmsAdminCancellableStatus, isOmsAdminSingleCancellableStatus } from '../lib/oms-order-cancel';
import { CancelOrderModal } from '../components/oms/CancelOrderModal';
import { RecordFailedAttemptModal } from '../components/oms/RecordFailedAttemptModal';
import { ArrangeReturnModal, ReturnReceiptModal } from '../components/oms/ReturnReceiptModals';
import { canArrangeReturn } from '../lib/m1-05-return-receipt';
import { canRecordFailedAttempt } from '../lib/oms-failed-attempt';
import {
  mapOmsCommercialDisplayStatus,
  omsCommercialStatusBadgeKey,
  omsCommercialStatusLabel,
} from '../lib/oms-commercial-status';
import {
  omsOperationalStageLabel,
  orderOperationalStage,
  orderMainStatus,
  shouldShowOmsStageColumn,
} from '../lib/oms-operational-stage';
import {
  buildOmsOrdersListParams,
  countAppliedOmsAdvancedFilters,
  normalizeOmsOrdersListFilters,
  OMS_ORDERS_FILTER_DEFAULTS,
  OMS_TOTAL_OPERATOR_OPTIONS,
  validateOmsOrderRange,
  type OmsOrdersListFilters,
  type OmsTotalOperator,
} from '../lib/oms-orders-list-filters';
import { parseOmsOrdersSearchParams, type OmsOrderDateMode } from '../lib/m1-08-dashboards';
import { useCachedState } from '../hooks/useCachedState';
import type {
  OmsBulkApproveResponse,
  OmsBulkCancelResponse,
  OmsBulkConfirmResponse,
  OmsBulkStatusTransitionResponse,
} from '../api/oms';
import type { BulkIdsResponse } from '../api/outbound';

interface CarrierConfig {
  displayName: string;
  logo: string;
  isSquare?: boolean;
}

const CARRIER_CONFIGS: Record<string, CarrierConfig> = {
  'babel express': {
    displayName: 'Babel Express',
    logo: '/carrier-logos/babel-express.svg',
    isSquare: false,
  },
  'babel': {
    displayName: 'Babel Express',
    logo: '/carrier-logos/babel-express.svg',
    isSquare: false,
  },
  'ترابط': {
    displayName: 'ترابط',
    logo: '/carrier-logos/tarabut.jpeg',
    isSquare: true,
  },
  'tarabut': {
    displayName: 'ترابط',
    logo: '/carrier-logos/tarabut.jpeg',
    isSquare: true,
  },
  'ديليفرو جود': {
    displayName: 'ديليفرو جود',
    logo: '/carrier-logos/deliveroo-joud.svg',
    isSquare: false,
  },
  'deliveroo': {
    displayName: 'ديليفرو جود',
    logo: '/carrier-logos/deliveroo-joud.svg',
    isSquare: false,
  },
  'مسارات': {
    displayName: 'مسارات',
    logo: '/carrier-logos/masarat.png',
    isSquare: false,
  },
  'masarat': {
    displayName: 'مسارات',
    logo: '/carrier-logos/masarat.png',
    isSquare: false,
  },
  'كرم للشحن': {
    displayName: 'كرم للشحن',
    logo: '/carrier-logos/karam.jpeg',
    isSquare: true,
  },
  'كرم': {
    displayName: 'كرم للشحن',
    logo: '/carrier-logos/karam.jpeg',
    isSquare: true,
  },
  'karam': {
    displayName: 'كرم للشحن',
    logo: '/carrier-logos/karam.jpeg',
    isSquare: true,
  },
  'مرسال': {
    displayName: 'مرسال',
    logo: '/carrier-logos/mersal.jpeg',
    isSquare: true,
  },
  'mersal': {
    displayName: 'مرسال',
    logo: '/carrier-logos/mersal.jpeg',
    isSquare: true,
  },
  'تكامل': {
    displayName: 'تكامل',
    logo: '/carrier-logos/takamol.svg',
    isSquare: false,
  },
  'takamol': {
    displayName: 'تكامل',
    logo: '/carrier-logos/takamol.svg',
    isSquare: false,
  },
};

function getCarrierConfig(name: string | null | undefined): CarrierConfig | null {
  if (!name) return null;
  const lower = name.trim().toLowerCase();
  for (const [key, cfg] of Object.entries(CARRIER_CONFIGS)) {
    if (lower === key || lower.includes(key)) {
      return cfg;
    }
  }
  return null;
}

function OmsCarrierCell({
  carrier,
  shippingMethod,
  isManualShipping,
  outboundStatus,
  isArabic,
}: {
  carrier?: string | null;
  shippingMethod?: string | null;
  isManualShipping?: boolean;
  outboundStatus?: string | null;
  isArabic: boolean;
}) {
  const isPreShipping =
    !outboundStatus ||
    outboundStatus === 'draft' ||
    outboundStatus === 'allocated' ||
    outboundStatus === 'picking' ||
    outboundStatus === 'packing';

  const trimmedCarrier = carrier?.trim();
  const isExplicitManual = !isPreShipping && (isManualShipping || shippingMethod === 'manual');

  if (isPreShipping || (!trimmedCarrier && !isExplicitManual)) {
    return <span className="ed-muted">{isArabic ? 'قيد التحديد' : 'To be determined'}</span>;
  }

  if (isExplicitManual) {
    return <span>{isArabic ? 'شحن يدوي' : 'Manual shipping'}</span>;
  }

  const config = getCarrierConfig(trimmedCarrier);
  return (
    <span className="ed-carrier" title={trimmedCarrier}>
      {config ? <img src={config.logo} alt="" loading="lazy" /> : null}
      <span className="ed-truncate" style={{ maxWidth: 140 }}>
        {trimmedCarrier}
      </span>
    </span>
  );
}

/**
 * Status of one order as design-system pills with words: the main status, plus the flags that sit
 * beside it (incomplete, edited by client, needs follow-up, partially delivered). Same labels as
 * OmsStatusBadge, which the other OMS pages still use.
 */
function OmsStatusPills({
  status,
  isArabic,
  needsInformation,
  needsMeasuring,
  partiallyDelivered,
  editedByClient,
  needsFollowUp,
}: {
  status: string;
  isArabic: boolean;
  needsInformation?: boolean;
  /** Owner 2026-12-13: products still to measure; the order waits at approval. */
  needsMeasuring?: string[];
  partiallyDelivered?: boolean;
  editedByClient?: boolean;
  needsFollowUp?: boolean;
}) {
  return (
    <span className="ed-pills">
      {needsInformation ? <StatusPill tone="danger">{isArabic ? 'طلب غير مكتمل' : 'Incomplete order'}</StatusPill> : null}
      {needsMeasuring?.length ? (
        <StatusPill tone="info" icon="ruler" title={needsMeasuring.join(', ')}>
          <span data-testid="needs-measuring">
            {isArabic ? `بانتظار القياس · ${needsMeasuring.length}` : `Needs measuring · ${needsMeasuring.length}`}
          </span>
        </StatusPill>
      ) : null}
      <StatusPill status={omsCommercialStatusBadgeKey(status)}>{omsCommercialStatusLabel(status, isArabic)}</StatusPill>
      {editedByClient ? (
        <StatusPill tone="warning">
          <span data-testid="edited-by-client">{isArabic ? 'عدّله العميل' : 'Edited by client'}</span>
        </StatusPill>
      ) : null}
      {needsFollowUp ? (
        <StatusPill tone="danger">
          <span data-testid="needs-follow-up">{isArabic ? 'يحتاج متابعة' : 'Needs follow-up'}</span>
        </StatusPill>
      ) : null}
      {partiallyDelivered ? <StatusPill tone="orange">{isArabic ? 'سُلّم جزئياً' : 'Partially delivered'}</StatusPill> : null}
    </span>
  );
}

/** Design system v5: anything under a week shows as relative time; older shows the date. */
function relativeTime(iso: string, isArabic: boolean): string {
  const at = new Date(iso);
  const ms = at.getTime();
  if (Number.isNaN(ms)) return '—';
  const diff = (ms - Date.now()) / 1000;
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(isArabic ? 'ar' : 'en', { numeric: 'auto', style: 'short' });
  if (abs < 60) return rtf.format(0, 'second');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 7 * 86400) return rtf.format(Math.round(diff / 86400), 'day');
  return at.toLocaleDateString(isArabic ? 'ar' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

type OmsQrStatusAction = OrderScanAction;

/** M2-09: the status the scanned orders get, as shown in the review list. */
function statusScanTarget(action: OmsQrStatusAction | null, isArabic: boolean): string {
  const labels: Record<OmsQrStatusAction, [string, string]> = {
    confirm: ['Confirmed', 'مؤكد'],
    approve: ['Approved', 'معتمد'],
    ready: ['Ready to ship', 'جاهز للشحن'],
    handover: ['Out for delivery', 'خارج للتسليم'],
    delivered: ['Delivered', 'تم التسليم'],
    // M1-01 (D-127): a failed attempt is recorded, the status stays Out for delivery.
    failed: ['Failed attempt', 'محاولة تسليم فاشلة'],
  };
  if (!action) return '';
  return labels[action][isArabic ? 1 : 0];
}

const MAX_PAGE_SIZE = 1000;
const PAGE_SIZE_PRESETS = ['50', '100', '200', '500', '1000'] as const;

/** Bulk stage buttons are hidden in the selection toolbar (batch workflow); handlers are kept. */
const SHOW_LEGACY_BULK_STAGE_ACTIONS = true;

/** Backend fetch size: 200 when it divides evenly, otherwise one UI page per chunk. */
function resolveChunkSize(pageSize: number): number {
  if (pageSize <= 200) return 200 % pageSize === 0 ? 200 : pageSize;
  return pageSize;
}

import type { CancelShipmentResult } from '../api/oms';
import { useBulkShippingWindowOrders } from '../lib/bulk-shipping-eligibility';

type BulkResult =
  | OmsBulkApproveResponse
  | OmsBulkConfirmResponse
  | OmsBulkCancelResponse
  | OmsBulkStatusTransitionResponse
  | BulkIdsResponse
  | CancelShipmentResult[];

function statusScanCopy(
  action: OmsQrStatusAction | null,
  isArabic: boolean,
): { title: string; hint: string } {
  switch (action) {
    case 'confirm':
      return {
        title: isArabic ? 'تأكيد الطلب بالـ QR' : 'Confirm order by QR',
        hint: isArabic
          ? 'وجّه الكاميرا إلى QR البوليصة لتأكيد الطلب (بانتظار التأكيد فقط)، ثم امسح الطلب التالي.'
          : 'Point the camera at the waybill QR to confirm the order (waiting-for-confirmation only), then scan the next one.',
      };
    case 'approve':
      return {
        title: isArabic ? 'اعتماد الطلب بالـ QR' : 'Approve order by QR',
        hint: isArabic
          ? 'وجّه الكاميرا إلى QR البوليصة لاعتماد الطلب (بانتظار الاعتماد فقط)، ثم امسح الطلب التالي.'
          : 'Point the camera at the waybill QR to approve the order (waiting-for-approval only), then scan the next one.',
      };
    case 'ready':
      return {
        title: isArabic ? 'تأكيد الجاهزية للشحن بالـ QR' : 'Confirm ready to ship by QR',
        hint: isArabic
          ? 'وجّه الكاميرا إلى QR البوليصة. الطلب بانتظار تأكيد الشحن يصبح جاهزًا للشحن، ويمكنك مسح الطلب التالي.'
          : 'Point the camera at the waybill QR. A waiting-for-shipping-confirmation order is marked ready to ship, then scan the next one.',
      };
    case 'handover':
      return {
        title: isArabic ? 'تسليم لشركة الشحن بالـ QR' : 'Handover to carrier by QR',
        hint: isArabic
          ? 'وجّه الكاميرا إلى QR البوليصة. الطلب الجاهز للشحن يصبح خارجًا للتسليم فورًا، ويمكنك مسح الطلب التالي.'
          : 'Point the camera at the waybill QR. A ready-to-ship order is marked out for delivery immediately, then scan the next one.',
      };
    case 'delivered':
      return {
        title: isArabic ? 'تسجيل التسليم بالـ QR' : 'Mark delivered by QR',
        hint: isArabic
          ? 'وجّه الكاميرا إلى QR البوليصة لتسجيل أن الطلب تم تسليمه، ثم امسح الطلب التالي.'
          : 'Point the camera at the waybill QR to mark the order delivered, then scan the next one.',
      };
    default:
      return {
        title: isArabic ? 'تسجيل محاولة فاشلة بالـ QR' : 'Record failed attempt by QR',
        hint: isArabic
          ? 'وجّه الكاميرا إلى QR البوليصة لتسجيل محاولة تسليم فاشلة، ثم امسح الطلب التالي. يبقى الطلب قيد التوصيل.'
          : 'Point the camera at the waybill QR to record a failed attempt, then scan the next one. The order stays Out for delivery.',
      };
  }
}

/** Label a list row falls under for the "Group by" control. */
function omsGroupLabel(row: OmsOrderListItem, key: OmsGroupKey): string {
  switch (key) {
    case 'city':
      return row.city?.trim() || '—';
    case 'client':
      return row.company?.name?.trim() || '—';
    case 'product':
      return row.contents?.[0]?.name?.trim() || row.contents?.[0]?.sku?.trim() || '—';
    case 'carrier':
      return (row.shippingCarrierName || row.carrier || '').trim() || '—';
    case 'status':
      return String(orderMainStatus(row)).replace(/_/g, ' ');
    case 'batch':
      return row.groupBatch ? omsBatchLabel(row.groupBatch) : '—';
  }
}

export function OmsOrdersListPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  useClaimSectionNav();
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');

  const [editOrderId, setEditOrderId] = useState<string | null>(null);
  const [deleteOrder, setDeleteOrder] = useState<OmsOrderListItem | null>(null);
  const [singleCancelOrder, setSingleCancelOrder] = useState<OmsOrderListItem | null>(null);
  const [failedAttemptOrder, setFailedAttemptOrder] = useState<OmsOrderListItem | null>(null);
  const [bulkFailedAttemptOpen, setBulkFailedAttemptOpen] = useState(false);
  const [singleShippingOrder, setSingleShippingOrder] = useState<OmsOrderListItem | null>(null);
  const [bulkCancelConfirmOpen, setBulkCancelConfirmOpen] = useState(false);
  const [bulkCancelShipmentsConfirmOpen, setBulkCancelShipmentsConfirmOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [scanSearchOpen, setScanSearchOpen] = useState(false);
  // Codes scanned for search accumulate so many orders can be listed together and worked on.
  const [scannedCodes, setScannedCodes] = useState<string[]>([]);
  // Owner 2026-12-07: nested group-by levels, outermost first.
  const [groupLevels, setGroupLevels] = useGroupBy<OmsGroupKey[]>([]);
  const [statusScan, setStatusScan] = useState<null | OmsQrStatusAction>(null);
  const [exporting, setExporting] = useState(false);
  const [waybillOrderId, setWaybillOrderId] = useState<string | null>(null);
  const [exportingWaybills, setExportingWaybills] = useState(false);
  const [downloadingInstructions, setDownloadingInstructions] = useState<'pdf' | 'zip' | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [exportColumns, setExportColumns] = useState<Array<{ id: string; labelEn: string; labelAr: string }>>([]);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // ─── Bulk state ─────────────────────────────────────────────────────────────
  const { user } = useAuth();
  const isViewer = isViewerRole(user?.role);
  // M1-06 (D-136 d): no Total column for the roles whose API carries no money.
  const showMoney = canSeeMoney(user?.role);
  const isFixedReadOnly = isFixedReadOnlyRole(user?.role);
  const canEditShippingFee =
    !user ||
    user?.role === 'super_admin' ||
    user?.role === 'wh_manager' ||
    user?.role === 'admin' ||
    user?.authGroup === 'ADMIN';
  const [editShippingFeeOpen, setEditShippingFeeOpen] = useState(false);
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [processModalOpen, setProcessModalOpen] = useState(false);
  const [shippingDetailsModalOpen, setShippingDetailsModalOpen] = useState(false);
  const [createBatchOpen, setCreateBatchOpen] = useState(false);
  const [addToBatchOpen, setAddToBatchOpen] = useState(false);
  const [pageSizeChoice, setPageSizeChoice] = useCachedState<string>('oms-orders:page-size-choice', '50');
  const [customPageSize, setCustomPageSize] = useCachedState<string>('oms-orders:page-size-custom', '');
  const [shipModalOpen, setShipModalOpen] = useState(false);
  const [bulkResult, setBulkResult] = useState<{ title: string; result: BulkResult } | null>(null);

  const editDetailQuery = useQuery({
    queryKey: [...QK.omsOrders, editOrderId],
    queryFn: () => OmsApi.getOrder(editOrderId!),
    enabled: !!editOrderId,
  });

  const companiesQuery = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
  });

  const clientOptions = useMemo(
    () =>
      companyFilterComboboxOptions(
        companiesQuery.data,
        isArabic ? 'كل العملاء' : 'All clients',
      ),
    [companiesQuery.data, isArabic],
  );

  const carrierOptionsQuery = useQuery({
    queryKey: ['shipping', 'carrier-filter-options'],
    queryFn: () => ShippingApi.carrierFilterOptions(),
    staleTime: 10 * 60_000,
  });
  const carrierOptions = useMemo(() => {
    const fromServer = carrierOptionsQuery.data ?? [
      { value: '', label: 'All carriers', labelAr: 'جميع شركات الشحن' },
      { value: 'manual', label: 'Manual', labelAr: 'يدوي' },
      { value: 'none', label: 'No carrier yet', labelAr: 'بدون شركة شحن بعد' },
    ];
    return fromServer.map((o) => ({
      value: o.value,
      label: `${o.indent ? '└ ' : ''}${isArabic ? o.labelAr : o.label}`,
    }));
  }, [carrierOptionsQuery.data, isArabic]);

  const {
    draftFilters: draftFiltersRaw,
    appliedFilters: appliedFiltersRaw,
    setDraft,
    applyPatch,
    applyFilters,
    resetFilters,
  } = useFilters<OmsOrdersListFilters>(OMS_ORDERS_FILTER_DEFAULTS);

  const [searchParams, setSearchParams] = useSearchParams();
  const lastSearchRef = useRef<string>('');

  /**
   * M1-01 (D-127): keep the status and the "With a failed attempt" sub-filter in the URL, so a reload
   * (or a copied link) opens the same list. The change is marked as already applied so the effect
   * below does not reset the other filters.
   */
  const syncStatusToUrl = useCallback(
    (status: string, failedAttempt: boolean) => {
      const next = new URLSearchParams(searchParams);
      const touched = next.has('status') || next.has('failedAttempt') || failedAttempt;
      if (!touched) return;
      if (status) next.set('status', status);
      else next.delete('status');
      if (failedAttempt) next.set('failedAttempt', 'true');
      else next.delete('failedAttempt');
      lastSearchRef.current = next.toString();
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );
  /**
   * Owner 2026-12-19: show one batch ('' = all). The status filter is cleared, so the cards and the list
   * start with the whole batch; the other filters stay (they show as chips).
   */
  const showBatch = useCallback(
    (batchId: string) => {
      applyPatch({ batchId, ...(batchId ? { status: '', operationalStage: '', failedAttempt: false } : {}) });
      const next = new URLSearchParams(searchParams);
      if (batchId) {
        next.set('batch', batchId);
        next.delete('status');
        next.delete('failedAttempt');
      } else next.delete('batch');
      lastSearchRef.current = next.toString();
      setSearchParams(next, { replace: true });
    },
    [applyPatch, searchParams, setSearchParams],
  );
  useEffect(() => {
    const rawSearch = searchParams.toString();
    if (!rawSearch || rawSearch === lastSearchRef.current) return;
    const parsed = parseOmsOrdersSearchParams(searchParams);
    if (Object.keys(parsed).length === 0) return;
    lastSearchRef.current = rawSearch;
    applyPatch({
      ...OMS_ORDERS_FILTER_DEFAULTS,
      ...parsed,
    });
  }, [searchParams, applyPatch]);

  // Older cached filter entries only had orderSearch/status — fill missing keys.
  const draftFilters = useMemo(
    () => normalizeOmsOrdersListFilters(draftFiltersRaw),
    [draftFiltersRaw],
  );
  const appliedFilters = useMemo(
    () => normalizeOmsOrdersListFilters(appliedFiltersRaw),
    [appliedFiltersRaw],
  );

  const listParams = useMemo(
    () => buildOmsOrdersListParams(appliedFilters),
    [appliedFilters],
  );

  const navCountParams = useMemo(() => {
    const { status: _status, operationalStage: _stage, failedAttempt: _failed, ...rest } = listParams;
    return rest;
  }, [listParams]);

  const navCountsQuery = useQuery({ placeholderData: keepPreviousData,
    queryKey: [...QK.omsOrders, 'nav-counts', navCountParams],
    queryFn: () => OmsApi.statusNavCounts(navCountParams),
  });

  const pageSize = useMemo(() => {
    if (pageSizeChoice === 'custom') {
      const n = Math.floor(Number(customPageSize));
      return Number.isFinite(n) && n >= 1 && n <= MAX_PAGE_SIZE ? n : 50;
    }
    const n = Number(pageSizeChoice);
    return (PAGE_SIZE_PRESETS as readonly string[]).includes(pageSizeChoice) ? n : 50;
  }, [pageSizeChoice, customPageSize]);
  const chunkSize = resolveChunkSize(pageSize);

  const pagination = useChunkedServerPagination<OmsOrderListItem>({
    chunkSize,
    pageSize,
    filterKey: { ...listParams, groupBy: groupByParam(groupLevels) },
    fetchChunk: (offset, limit) => OmsApi.list({ ...listParams, groupBy: groupByParam(groupLevels), offset, limit }),
    rtQueryKeyPrefix: QK.omsOrders,
    chunkQueryKeyPrefix: 'oms-orders-chunk',
  });

  // Owner 2026-12-19: with the batch filter on, every order of the batch is loaded, so "select all" and
  // the bulk buttons cover the whole batch and not only the page on screen.
  const batchTotal = pagination.serverPagination.total;
  // Above OMS_GROUP_SORT_MAX the server does not sort by the levels (batch alone always works).
  const sortsOwnPage =
    groupLevels.length > 0 && batchTotal > OMS_GROUP_SORT_MAX && groupByParam(groupLevels) !== 'batch';
  const batchSpansPages = Boolean(listParams.batchId) && batchTotal > pagination.rows.length;
  const batchRowsQuery = useQuery({
    queryKey: [...QK.omsOrders, 'batch-rows', listParams],
    enabled: batchSpansPages,
    queryFn: async () => {
      const rows: OmsOrderListItem[] = [];
      for (;;) {
        const page = await OmsApi.list({ ...listParams, offset: rows.length, limit: 500 });
        rows.push(...page.items);
        if (page.items.length === 0 || rows.length >= page.total) return rows;
      }
    },
  });
  // Grouped by batch, an order in several batches has a row under each: count and act on it once.
  const pageRows = pagination.rows;
  const loadedRows = useMemo(
    () => uniqueOrders((batchSpansPages ? batchRowsQuery.data : undefined) ?? pageRows),
    [batchSpansPages, batchRowsQuery.data, pageRows],
  );
  const orderTotalQuery = useQuery({
    queryKey: [...QK.omsOrders, 'order-total', listParams],
    enabled: groupLevels.includes('batch'),
    queryFn: () => OmsApi.list({ ...listParams, offset: 0, limit: 1 }).then((r) => r.total),
  });
  const orderTotal = (groupLevels.includes('batch') ? orderTotalQuery.data : undefined) ?? batchTotal;

  const changePageSize = (choice: string) => {
    setPageSizeChoice(choice);
    pagination.resetPage();
  };

  const onCustomPageSizeChange = (raw: string) => {
    const digits = raw.replace(/[^0-9]/g, '');
    if (!digits) {
      setCustomPageSize('');
      return;
    }
    const clamped = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(digits)));
    setCustomPageSize(String(clamped));
    pagination.resetPage();
  };

  const advancedActiveCount = countAppliedOmsAdvancedFilters({
    ...appliedFilters,
    status: '',
  });
  const clientName =
    companiesQuery.data?.find((c) => c.id === appliedFilters.companyId)?.name ?? null;

  const draftRangeError = useMemo(
    () =>
      validateOmsOrderRange(
        draftFilters.startOrderNo,
        draftFilters.endOrderNo,
        isArabic,
      ),
    [draftFilters.startOrderNo, draftFilters.endOrderNo, isArabic],
  );

  const onDeletedPermanently = (orderNumber: string) => {
    toast.success(isArabic ? `تم حذف ${orderNumber} نهائياً.` : `${orderNumber} was deleted permanently.`);
    setDeleteOrder(null);
    void qc.invalidateQueries({ queryKey: QK.omsOrders });
  };


  useEffect(() => {
    void OmsApi.exportColumns()
      .then(setExportColumns)
      .catch(() => setExportColumns([]));
  }, []);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [listParams]);

  const pageIds = useMemo(() => pagination.rows.map((r) => r.id), [pagination.rows]);

  const toggleOne = (id: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const selectWholeBatch = async () => {
    const rows = batchSpansPages ? (batchRowsQuery.data ?? (await batchRowsQuery.refetch()).data) : pagination.rows;
    if (rows) setSelectedIds(new Set(rows.map((r) => r.id)));
    else toast.error(isArabic ? 'تعذر تحميل كل طلبات المجموعة.' : 'Could not load all the orders of the batch.');
  };

  const toggleAllPage = (checked: boolean) => {
    if (listParams.batchId) {
      if (checked) void selectWholeBatch();
      else setSelectedIds(new Set());
      return;
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of pageIds) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  // ─── Derived selected orders ─────────────────────────────────────────────────
  const selectedOrders = useMemo(
    () => loadedRows.filter((r) => selectedIds.has(r.id)),
    [loadedRows, selectedIds],
  );

  const waitingConfirmOrders = useMemo(
    () => selectedOrders.filter((o) => o.status === 'waiting_for_confirmation'),
    [selectedOrders],
  );

  const waitingApprovalOrders = useMemo(
    () =>
      selectedOrders.filter(
        (o) =>
          o.status === 'confirmed_waiting_for_admin_approval' ||
          o.status === 'pending_approval' ||
          o.status === 'pending',
      ),
    [selectedOrders],
  );

  const cancellableSelectedOrders = useMemo(
    () => selectedOrders.filter((o) => isOmsAdminCancellableStatus(o.status) && o.status !== 'cancelled'),
    [selectedOrders],
  );

  const pickingEligibleOrders = useMemo(
    () =>
      selectedOrders.filter((o) => {
        const outboundStatus = o.linkedOutboundOrder?.status;
        return (
          o.status === 'processing' &&
          (outboundStatus === 'picking' ||
            outboundStatus === 'draft' ||
            outboundStatus === 'allocated' ||
            outboundStatus === 'pending_approval' ||
            outboundStatus === 'confirmed' ||
            outboundStatus === 'pending_stock')
        );
      }),
    [selectedOrders],
  );

  const packingEligibleOrders = useMemo(
    () =>
      selectedOrders.filter((o) => {
        const outboundStatus = o.linkedOutboundOrder?.status;
        return o.status === 'processing' && outboundStatus === 'packing';
      }),
    [selectedOrders],
  );

  const shippingDetailsEligibleOrders = useMemo(
    () =>
      selectedOrders.filter((o) => {
        return shippingStep(o) === 'shipping' && orderOperationalStage(o) === 'shipping_details';
      }),
    [selectedOrders],
  );

  // Owner 2026-12-12: a sent order stays in the open Bulk Shipping window for "Confirm Shipping as Complete".
  const shippingWindowOrders = useBulkShippingWindowOrders(
    shippingDetailsModalOpen,
    shippingDetailsEligibleOrders,
    loadedRows,
    selectedIds,
  );

  const shippingConfirmEligibleOrders = useMemo(
    () =>
      selectedOrders.filter((o) => {
        // Client 2026-12-16: a confirmed order (warehouse order ready_to_ship) still has its tracking
        // number, so the stage alone kept offering Confirm again; the step decides.
        return shippingStep(o) === 'shipping' && orderOperationalStage(o) === 'shipping_confirmation';
      }),
    [selectedOrders],
  );

  // Only orders whose shipping is confirmed; the server refuses dispatch from any other step.
  const dispatchEligibleOrders = useMemo(
    () => selectedOrders.filter(canCompleteDispatch),
    [selectedOrders],
  );

  const deliveryEligibleOrders = useMemo(
    () =>
      selectedOrders.filter(
        (o) => canRecordFailedAttempt(o.status),
      ),
    [selectedOrders],
  );

  const pendingReceiptEligibleOrders = useMemo(
    () => selectedOrders.filter((o) => o.status === 'return_pending_receipt'),
    [selectedOrders],
  );

  const waybillEligibleOrders = useMemo(
    () => selectedOrders.filter((o) => canPrintWaybill(o)),
    [selectedOrders],
  );

  const instructionEligibleOrders = useMemo(
    () =>
      selectedOrders.filter(
        (o) => mapOmsCommercialDisplayStatus(o.status) === 'processing',
      ),
    [selectedOrders],
  );

  // ─── Single action mutations ──────────────────────────────────────────────────
  const confirmSingleMut = useMutation({
    mutationFn: (orderId: string) => OmsApi.confirm(orderId),
    onSuccess: () => {
      toast.success(
        isArabic
          ? 'تم تأكيد الطلب بنجاح (بانتظار موافقة الإدارة).'
          : 'Order confirmed (waiting for admin approval).',
      );
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const approveSingleMut = useMutation({
    mutationFn: (orderId: string) => OmsApi.approve(orderId),
    onSuccess: () => {
      toast.success(
        isArabic
          ? 'تمت الموافقة على الطلب بنجاح وتحويله للمعالجة.'
          : 'Order approved and transitioned to processing.',
      );
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const completePickingSingleMut = useMutation({
    mutationFn: (outboundId: string) => OutboundApi.completePicking(outboundId),
    onSuccess: () => {
      toast.success(
        isArabic ? 'تم إكمال مرحلة الالتقاط بنجاح.' : 'Picking completed successfully.',
      );
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const completePackingSingleMut = useMutation({
    mutationFn: (outboundId: string) => OutboundApi.completePacking(outboundId),
    onSuccess: () => {
      toast.success(
        isArabic ? 'تم إكمال مرحلة التعبئة بنجاح.' : 'Packing completed successfully.',
      );
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const completeShippingDetailsSingleMut = useMutation({
    mutationFn: (outboundId: string) => OutboundApi.completeShippingDetails(outboundId),
    onSuccess: () => {
      toast.success(
        isArabic ? 'تم تأكيد اكتمال الشحن بنجاح، الطلب جاهز للشحن.' : 'Shipping marked complete successfully.',
      );
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const [isBulkCompletingShipping, setIsBulkCompletingShipping] = useState(false);

  const handleBulkConfirmShippingComplete = async () => {
    if (shippingConfirmEligibleOrders.length === 0 || isBulkCompletingShipping) return;
    setIsBulkCompletingShipping(true);
    let successCount = 0;
    const errors: string[] = [];

    for (const order of shippingConfirmEligibleOrders) {
      const outboundId = order.outboundOrderId ?? order.linkedOutboundOrder?.id;
      if (!outboundId) continue;
      try {
        await OutboundApi.completeShippingDetails(outboundId);
        successCount++;
      } catch (err: unknown) {
        errors.push(`${order.orderNumber}: ${err instanceof Error ? err.message : 'Failed'}`);
      }
    }

    setIsBulkCompletingShipping(false);
    void qc.invalidateQueries({ queryKey: QK.omsOrders });

    if (successCount > 0) {
      toast.success(
        isArabic
          ? `تم تأكيد اكتمال الشحن لـ ${successCount} طلب بنجاح، أصبحت جاهزة للشحن!`
          : `Marked shipping complete for ${successCount} order(s).`,
      );
    }
    if (errors.length > 0) {
      toast.error(errors.slice(0, 3).join(' | '));
    }
  };

  const completeDispatchSingleMut = useMutation({
    mutationFn: (outboundId: string) => OutboundApi.completeDispatch(outboundId),
    onSuccess: () => {
      toast.success(
        isArabic ? 'تم إكمال الإرسال وخروج الشحنة للتسليم.' : 'Dispatch completed (shipped).',
      );
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // M1-05 (D-134): the single "Confirm Return Receipt" opens the receipt form; bulk stays full receipt.
  const [receiptOrder, setReceiptOrder] = useState<OmsOrderListItem | null>(null);
  const [arrangeReturnOrder, setArrangeReturnOrder] = useState<OmsOrderListItem | null>(null);

  const markDeliveredSingleMut = useMutation({
    mutationFn: (orderId: string) => OmsApi.delivered(orderId),
    onSuccess: () => {
      toast.success(
        isArabic ? 'تم تأكيد تسليم الطلب للعميل.' : 'Order marked as delivered.',
      );
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // M1-01 (D-127): the return starts straight from Out for delivery (no Failed delivery step).
  const markReturnedSingleMut = useMutation({
    mutationFn: (orderId: string) => OmsApi.returned(orderId),
    onSuccess: () => {
      toast.success(
        isArabic
          ? 'تم إنشاء طلب الإرجاع بنجاح (بانتظار التأكيد في صفحة المرتجعات).'
          : 'Return request created (awaiting confirmation in Returns).',
      );
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      void qc.invalidateQueries({ queryKey: ['oms-returns'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // M1-01 (D-127): record a failed attempt; the order stays Out for delivery.
  const recordFailedAttemptSingleMut = useMutation({
    mutationFn: ({ orderId, comment }: { orderId: string; comment: string }) =>
      OmsApi.recordFailedAttempt(orderId, comment),
    onSuccess: () => {
      toast.success(isArabic ? 'تم تسجيل المحاولة الفاشلة' : 'Failed attempt recorded');
      setFailedAttemptOrder(null);
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const onSingleCancelled = () => {
    toast.success(isArabic ? 'تم إلغاء الطلب بنجاح.' : 'Order cancelled successfully.');
    setSingleCancelOrder(null);
    void qc.invalidateQueries({ queryKey: QK.omsOrders });
  };

  // ─── Bulk action handlers ─────────────────────────────────────────────────────

  // Large selections go out in parts: refresh also when a later part fails, the earlier ones are done.
  const handleBulkConfirm = async () => {
    const ids = waitingConfirmOrders.map((o) => o.id);
    if (!ids.length) return;
    setLoadingAction('confirm');
    try {
      const result = await OmsApi.confirmBulk(ids);
      setBulkResult({ title: isArabic ? 'نتائج تأكيد الطلبات' : 'Bulk Confirm Results', result });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk confirm failed.');
    } finally {
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      setLoadingAction(null);
    }
  };

  const handleBulkApprove = async () => {
    const ids = waitingApprovalOrders.map((o) => o.id);
    if (!ids.length) return;
    setLoadingAction('approve');
    try {
      const result = await OmsApi.approveBulk(ids);
      setBulkResult({ title: isArabic ? 'نتائج اعتماد الطلبات' : 'Bulk Approve Results', result });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk approve failed.');
    } finally {
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      setLoadingAction(null);
    }
  };

  const onBulkCancelled = (res: { bulk?: OmsBulkCancelResponse }) => {
    setBulkCancelConfirmOpen(false);
    if (res.bulk) setBulkResult({ title: isArabic ? 'نتائج إلغاء الطلبات' : 'Bulk Cancel Results', result: res.bulk });
    void qc.invalidateQueries({ queryKey: QK.omsOrders });
  };

  const handleBulkCancelShipments = async () => {
    const ids = shippingConfirmEligibleOrders.map((o) => o.id);
    if (!ids.length) return;
    setLoadingAction('cancelShipment');
    setBulkCancelShipmentsConfirmOpen(false);
    try {
      const result = await OmsApi.cancelShipmentsBulk(ids);
      setBulkResult({
        title: isArabic ? 'نتائج إلغاء الشحنات مع شركات الشحن' : 'Carrier Shipment Cancellation Results',
        result,
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk shipment cancellation failed.');
    } finally {
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      setLoadingAction(null);
    }
  };

  const handleProcessConfirm = async (items: Parameters<typeof OutboundApi.bulkProcess>[0]) => {
    setLoadingAction('process');
    try {
      const result = await OutboundApi.bulkProcess(items);
      setProcessModalOpen(false);
      setBulkResult({ title: 'Bulk Process Results', result });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk process failed.');
    } finally {
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      setLoadingAction(null);
    }
  };

  const handleBulkCompletePicking = async () => {
    const outboundIds = pickingEligibleOrders
      .map((o) => o.outboundOrderId ?? o.linkedOutboundOrder?.id)
      .filter((id): id is string => !!id);
    if (!outboundIds.length) {
      toast.error(isArabic ? 'لا توجد طلبات في مرحلة الالتقاط.' : 'No orders in picking stage.');
      return;
    }
    setLoadingAction('picking');
    try {
      const result = await OutboundApi.bulkCompletePicking(outboundIds);
      setBulkResult({ title: isArabic ? 'نتائج إكمال الالتقاط' : 'Mark Picking Complete Results', result });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk complete picking failed.');
    } finally {
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      setLoadingAction(null);
    }
  };

  const handleBulkCompletePacking = async () => {
    const outboundIds = packingEligibleOrders
      .map((o) => o.outboundOrderId ?? o.linkedOutboundOrder?.id)
      .filter((id): id is string => !!id);
    if (!outboundIds.length) {
      toast.error(isArabic ? 'لا توجد طلبات في مرحلة التعبئة.' : 'No orders in packing stage.');
      return;
    }
    setLoadingAction('packing');
    try {
      const result = await OutboundApi.bulkCompletePacking(outboundIds);
      setBulkResult({ title: isArabic ? 'نتائج إكمال التعبئة' : 'Mark Packing Complete Results', result });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk complete packing failed.');
    } finally {
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      setLoadingAction(null);
    }
  };

  const handleBulkCompleteDispatch = async () => {
    const outboundIds = dispatchEligibleOrders
      .map((o) => o.outboundOrderId ?? o.linkedOutboundOrder?.id)
      .filter((id): id is string => !!id);
    if (!outboundIds.length) {
      toast.error(isArabic ? 'لا توجد طلبات جاهزة للإرسال.' : 'No orders ready for dispatch.');
      return;
    }
    setLoadingAction('dispatch');
    try {
      const result = await OutboundApi.bulkCompleteDispatch(outboundIds);
      setBulkResult({ title: isArabic ? 'نتائج إكمال الإرسال والخروج للتسليم' : 'Complete Dispatch Results', result });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk complete dispatch failed.');
    } finally {
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      setLoadingAction(null);
    }
  };

  const handleBulkDelivered = async () => {
    const ids = deliveryEligibleOrders.map((o) => o.id);
    if (!ids.length) return;
    setLoadingAction('delivered');
    try {
      const result = await OmsApi.deliveredBulk(ids);
      setBulkResult({ title: isArabic ? 'نتائج تأكيد تسليم الطلبات' : 'Bulk Delivered Results', result });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk delivered failed.');
    } finally {
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      setLoadingAction(null);
    }
  };

  const handleBulkReturned = async () => {
    const ids = deliveryEligibleOrders.map((o) => o.id);
    if (!ids.length) return;
    setLoadingAction('returned');
    try {
      const result = await OmsApi.returnedBulk(ids);
      setBulkResult({
        title: isArabic ? 'نتائج تحويل الطلبات لمرتجع' : 'Bulk Return Results',
        result,
      });
      void qc.invalidateQueries({ queryKey: ['oms-returns'] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk return failed.');
    } finally {
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      setLoadingAction(null);
    }
  };

  const handleBulkRecordFailedAttempt = async (comment: string) => {
    const ids = deliveryEligibleOrders.map((o) => o.id);
    if (!ids.length) return;
    setLoadingAction('failedAttempt');
    try {
      const result = await OmsApi.recordFailedAttemptBulk(ids, comment);
      setBulkResult({
        title: isArabic ? 'نتائج تسجيل المحاولات الفاشلة' : 'Bulk Failed Attempt Results',
        result,
      });
      setBulkFailedAttemptOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Recording the failed attempts failed.');
    } finally {
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      setLoadingAction(null);
    }
  };

  const handleBulkConfirmReceipt = async () => {
    const ids = pendingReceiptEligibleOrders.map((o) => o.id);
    if (!ids.length) return;
    setLoadingAction('confirm-receipt');
    try {
      let ok = 0;
      const failures: string[] = [];
      for (const id of ids) {
        try {
          await OmsApi.confirmReturnReceipt(id);
          ok += 1;
        } catch (error) {
          failures.push(error instanceof Error ? error.message : id);
        }
      }
      if (ok > 0) {
        toast.success(
          isArabic
            ? `تم تأكيد استلام ${ok} مرتجع.`
            : `Confirmed receipt for ${ok} return${ok === 1 ? '' : 's'}.`,
        );
      }
      if (failures.length > 0) {
        toast.error(failures[0]);
      }
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      void qc.invalidateQueries({ queryKey: ['oms-returns'] });
    } finally {
      setLoadingAction(null);
    }
  };

  const handleBulkShippingDetails = () => {
    setShippingDetailsModalOpen(true);
  };

  // ─── Ship outbound IDs (ready_to_ship OMS orders) ────────────────────────────
  const shipOutboundIds = useMemo(
    () =>
      selectedOrders
        .filter((o) => o.status === 'ready_to_ship')
        .map((o) => o.outboundOrderId ?? o.linkedOutboundOrder?.id)
        .filter((id): id is string => !!id),
    [selectedOrders],
  );

  const onExportSubmit = async (payload: { columnIds: string[]; arabicHeaders: boolean; format?: 'xlsx' | 'csv' }) => {
    if (exporting) return;
    setExporting(true);
    try {
      // The whole batch selected: the batch filter already says which orders (the id list is capped at 500).
      const wholeBatch = Boolean(listParams.batchId) && selectedIds.size >= batchTotal;
      const ids = selectedIds.size > 0 && !wholeBatch ? Array.from(selectedIds) : undefined;
      await OmsApi.exportDownloadPost({
        ...listParams,
        ...payload,
        ids,
        // Owner 2026-12-07: the file follows the group-by levels (sorted, one column per level first).
        groupBy: groupLevels.length ? groupLevels : undefined,
      });
      setExportOpen(false);
      toast.success(
        payload.format === 'xlsx'
          ? (isArabic ? 'تم تنزيل ملف Excel بنجاح.' : 'Exported OMS orders to Excel.')
          : (isArabic ? 'تم تنزيل ملف CSV بنجاح.' : 'Exported OMS orders to CSV.'),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  const handleWaybillsPdf = async (mode: 'download' | 'print') => {
    if (exportingWaybills || selectedIds.size === 0) return;
    // M2-07: send only the printable orders; orders selected on another page are not loaded
    // here, so the server decides for those (its count is what the file holds).
    const loaded = new Set(selectedOrders.map((order) => order.id));
    const plan = planWaybills(selectedOrders);
    const ids = [...plan.ids, ...Array.from(selectedIds).filter((id) => !loaded.has(id))];
    if (!ids.length) return;
    setExportingWaybills(true);
    try {
      const result = await OmsApi.downloadWaybillsPdf(ids, mode);
      toast.success(
        waybillDownloadMessage(
          { count: result.count, skipped: mergeSkipCounts(plan.skipped, result.skipped) },
          isArabic,
        ),
      );
      const cut = waybillCutWarning(result, isArabic);
      if (cut) toast.error(cut); // the longest-lasting toast: part of the selection was not printed
    } catch (e) {
      toast.error(
        e instanceof Error
          ? e.message
          : (isArabic ? 'فشل تجهيز بوالص الشحن' : 'Failed to prepare waybills'),
      );
    } finally {
      setExportingWaybills(false);
    }
  };

  const handleDownloadInstructions = async (order: OmsOrderListItem) => {
    try {
      await OmsApi.downloadInstructionPdf(order.id, order.orderNumber);
    } catch (e) {
      toast.error(
        e instanceof Error
          ? e.message
          : isArabic
            ? 'تعذر تنزيل تعليمات التنفيذ.'
            : 'Could not download the instructions PDF.',
      );
    }
  };

  const handleDownloadInstructionBulk = async (mode: 'pdf' | 'zip') => {
    if (downloadingInstructions || instructionEligibleOrders.length === 0) return;
    const skipped = selectedOrders.length - instructionEligibleOrders.length;
    setDownloadingInstructions(mode);
    try {
      const ids = instructionEligibleOrders.map((order) => order.id);
      if (mode === 'pdf') await OmsApi.downloadInstructionsPdf(ids);
      else await OmsApi.downloadInstructionsZip(ids);
      const skippedNote =
        skipped > 0
          ? isArabic
            ? ` تم تجاهل ${skipped} طلب لأنها ليست قيد المعالجة.`
            : ` Skipped ${skipped} order(s) that are not in processing.`
          : '';
      toast.success(
        (isArabic
          ? mode === 'pdf'
            ? 'تم تنزيل ملف التعليمات.'
            : 'تم تنزيل ملف التعليمات المضغوط.'
          : mode === 'pdf'
            ? 'Instructions PDF downloaded.'
            : 'Instructions ZIP downloaded.') + skippedNote,
      );
    } catch (e) {
      toast.error(
        e instanceof Error
          ? e.message
          : isArabic
            ? 'تعذر تنزيل تعليمات التنفيذ.'
            : 'Could not download instructions.',
      );
    } finally {
      setDownloadingInstructions(null);
    }
  };

  // ─── Batch of the selected orders (owner 2026-12-19) ─────────────────────────
  const batchedSelectedOrders = selectedOrders.filter((o) => o.batches?.length);
  const filterBatchId = appliedFilters.batchId;
  /** With the batch filter on, "the batch" is that one; otherwise the batches of the selected orders. */
  const inFilter = <T extends { batch: { id: string } }>(options: T[]) =>
    filterBatchId ? options.filter((o) => o.batch.id === filterBatchId) : options;
  const removeOptions = inFilter(batchesOf(selectedOrders));
  const listOptions = inFilter(sharedBatches(selectedOrders).map((batch) => ({ batch, count: selectedOrders.length })));
  const [pickBatchFor, setPickBatchFor] = useState<'remove' | 'picking' | 'packing' | null>(null);

  const handleRemoveFromBatch = async (batchId: string) => {
    const ids = selectedOrders.filter((o) => o.batches?.some((b) => b.id === batchId)).map((o) => o.id);
    if (!ids.length) return;
    const label = removeOptions.find((o) => o.batch.id === batchId);
    setLoadingAction('remove-from-batch');
    try {
      const parts = await runInChunks(ids, 1000, (part) => OmsApi.removeFromBatch(batchId, part));
      const n = parts.reduce((sum, p) => sum + p.updated, 0);
      const from = label ? omsBatchLabel(label.batch) : isArabic ? 'المجموعة' : 'the batch';
      toast.success(isArabic ? `تمت إزالة ${n} طلب من ${from}.` : `Removed ${n} order(s) from ${from}.`);
      setSelectedIds(new Set());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not remove the orders from the batch.');
    } finally {
      setLoadingAction(null);
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      void qc.invalidateQueries({ queryKey: QK.omsBatches });
    }
  };

  const handleBatchList = async (kind: 'picking' | 'packing', batchId: string) => {
    setLoadingAction(`batch-${kind}`);
    try {
      await OmsApi.downloadBatchInstructionsPdf(batchId, kind);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not download the list.');
    } finally {
      setLoadingAction(null);
    }
  };

  const runBatchAction = (action: 'remove' | 'picking' | 'packing', batchId: string) => {
    setPickBatchFor(null);
    void (action === 'remove' ? handleRemoveFromBatch(batchId) : handleBatchList(action, batchId));
  };
  /** One possible batch: go ahead. Several: ask which one. */
  const startBatchAction = (action: 'remove' | 'picking' | 'packing') => {
    const options = action === 'remove' ? removeOptions : listOptions;
    if (options.length === 1) runBatchAction(action, options[0].batch.id);
    else if (options.length > 1) setPickBatchFor(action);
  };

  const onBatchSaved = () => {
    setSelectedIds(new Set());
    pagination.resetPage();
  };

  const t = (en: string, ar: string) => (isArabic ? ar : en);

  // The label of the batch being shown: from its rows, else (no row matches the filters) from the server.
  const shownBatchId = appliedFilters.batchId;
  const rowBatch = batchesOf(pagination.rows).find((b) => b.batch.id === shownBatchId)?.batch;
  const batchInfoQuery = useQuery({
    queryKey: QK.omsBatch(shownBatchId),
    queryFn: () => OmsApi.getBatch(shownBatchId),
    enabled: Boolean(shownBatchId) && !rowBatch && !pagination.isInitialLoading,
    retry: false,
  });
  const shownBatch = rowBatch ?? batchInfoQuery.data;
  const shownBatchLabel = shownBatchId ? (shownBatch ? omsBatchLabel(shownBatch) : t('Batch', 'المجموعة')) : null;

  const otherBatches = (row: OmsOrderListItem) => {
    const shown = row.groupBatch?.id ?? filterBatchId;
    return (row.batches ?? []).filter((b) => b.id !== shown);
  };

  const tableLabels = isArabic ? DATA_TABLE_LABELS_AR : DATA_TABLE_LABELS_EN;
  const blockBatchOver1000 = (en: string, ar: string) => {
    if (selectedIds.size <= 1000) return false;
    toast.error(t(en, ar));
    return true;
  };

  // Design system v5: filters apply on change. Typed values settle for a moment, then apply; an
  // invalid order range never applies (its error shows under the field).
  useEffect(() => {
    if (draftRangeError) return;
    if (JSON.stringify(draftFilters) === JSON.stringify(appliedFilters)) return;
    const id = window.setTimeout(() => applyFilters(), 350);
    return () => window.clearTimeout(id);
  }, [draftFilters, appliedFilters, draftRangeError, applyFilters]);

  const resetAllFilters = () => {
    if (appliedFilters.batchId) showBatch('');
    resetFilters();
    setScannedCodes([]);
  };

  const carrierLabel = (value: string) => carrierOptions.find((o) => o.value === value)?.label.replace(/^└ /, '') ?? value;
  const opLabel = (op: string) => OMS_TOTAL_OPERATOR_OPTIONS.find((o) => o.value === op)?.label ?? op;
  const clear = (patch: Partial<OmsOrdersListFilters>) => () => applyPatch(patch);
  const filterChips: FilterChip[] = [];
  {
    const a = appliedFilters;
    if (a.orderSearch.trim() && scannedCodes.length === 0)
      filterChips.push({ key: 'search', label: t('Search', 'بحث'), value: a.orderSearch.trim(), onRemove: clear({ orderSearch: '' }) });
    if (a.orderId.trim()) filterChips.push({ key: 'orderId', label: t('Order ID', 'رقم الطلب'), value: a.orderId.trim(), onRemove: clear({ orderId: '' }) });
    if (a.startOrderNo.trim() || a.endOrderNo.trim())
      filterChips.push({
        key: 'range',
        label: t('Order range', 'نطاق الطلبات'),
        value: `${a.startOrderNo.trim() || '…'} – ${a.endOrderNo.trim() || '…'}`,
        onRemove: clear({ startOrderNo: '', endOrderNo: '' }),
      });
    if (a.companyId) filterChips.push({ key: 'client', label: t('Client', 'العميل'), value: clientName ?? a.companyId, onRemove: clear({ companyId: '' }) });
    if (a.customer.trim()) filterChips.push({ key: 'customer', label: t('Customer', 'الزبون'), value: a.customer.trim(), onRemove: clear({ customer: '' }) });
    if (a.phone.trim()) filterChips.push({ key: 'phone', label: t('Phone', 'الهاتف'), value: a.phone.trim(), onRemove: clear({ phone: '' }) });
    if (a.city.trim()) filterChips.push({ key: 'city', label: t('City', 'المدينة'), value: a.city.trim(), onRemove: clear({ city: '' }) });
    if (a.carrier) filterChips.push({ key: 'carrier', label: t('Carrier', 'شركة الشحن'), value: carrierLabel(a.carrier), onRemove: clear({ carrier: '' }) });
    if (a.batchId)
      filterChips.push({ key: 'batch', label: t('Batch', 'المجموعة'), value: shownBatchLabel ?? '', onRemove: () => showBatch('') });
    if (a.needsMeasuring)
      filterChips.push({
        key: 'needs-measuring',
        label: t('Measurements', 'القياس'),
        value: t('Waiting for measurements only', 'بانتظار القياس فقط'),
        onRemove: clear({ needsMeasuring: false }),
      });
    if (a.shippingPayer)
      filterChips.push({
        key: 'payer',
        label: t('Shipping payer', 'دافع الشحن'),
        value: a.shippingPayer === 'sender' ? t('Emdad pays', 'إمداد تتحمل') : t('Recipient pays', 'المستلم يتحمل'),
        onRemove: clear({ shippingPayer: '' }),
      });
    if (a.createdFrom || a.createdTo)
      filterChips.push({
        key: 'dates',
        label: a.dateMode === 'closed' ? t('Closed', 'تاريخ الإغلاق') : t('Created', 'تاريخ الإنشاء'),
        value: `${a.createdFrom || '…'} – ${a.createdTo || '…'}`,
        onRemove: clear({ createdFrom: '', createdTo: '' }),
      });
    if (a.totalValue.trim())
      filterChips.push({
        key: 'total',
        label: t('Total', 'الإجمالي'),
        value: `${opLabel(a.totalOp || 'gte')} ${a.totalValue.trim()}`,
        onRemove: clear({ totalValue: '' }),
      });
  }
  const resultCount = pagination.isInitialLoading
    ? undefined
    : t(
        `${orderTotal.toLocaleString('en-US')} orders`,
        `${orderTotal.toLocaleString('en-US')} طلب`,
      );

  const pageActions = (
    <>
      {!isViewer && (
        <Button icon="upload" onClick={() => setImportOpen(true)}>
          {t('Import', 'استيراد')}
        </Button>
      )}
      {/* M1-06 (D-136 d): the API refuses exports to the fixed read-only roles. */}
      {!isFixedReadOnly && (
        <Button
          icon="download"
          disabled={exporting}
          onClick={() => setExportOpen(true)}
        >
          {t('Export CSV', 'تصدير CSV')}
        </Button>
      )}
      {!isViewer && (
        <Button variant="primary" icon="plus" onClick={() => navigate('/orders/oms/new')}>
          {t('Create OMS order', 'إنشاء طلب OMS')}
        </Button>
      )}
    </>
  );

  const columns: DataColumn<OmsOrderListItem>[] = [
    {
      key: 'order',
      label: t('Order', 'رقم الطلب'),
      render: (row) => (
        <span className="ed-cell-stack">
          <span className="ed-cell-main ed-mono">{row.orderNumber}</span>
          <time className="ed-cell-sub ed-num" dateTime={row.createdAt} title={new Date(row.createdAt).toLocaleString()}>
            {relativeTime(row.createdAt, isArabic)}
          </time>
          {/* The order's batches, except the one whose group or filter it is already shown under. */}
          {otherBatches(row).length ? (
            <span className="ed-cell-sub" data-testid="order-batch" title={otherBatches(row).map(omsBatchLabel).join('\n')}>
              {groupLevels.includes('batch') || filterBatchId ? `${t('Also in', 'أيضاً في')} ` : ''}
              <bdi>
                {otherBatches(row).slice(0, 2).map(omsBatchLabel).join(', ')}
                {otherBatches(row).length > 2 ? ` +${otherBatches(row).length - 2}` : ''}
              </bdi>
            </span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'client',
      label: t('Client', 'العميل'),
      render: (row) => <span className="ed-cell-main">{row.company?.name?.trim() || '—'}</span>,
    },
    {
      key: 'customer',
      label: t('Customer', 'الزبون'),
      render: (row) => (
        <span className="ed-cell-stack">
          <span>{row.recipientName?.trim() || '—'}</span>
          <span className="ed-cell-sub ed-num" dir="ltr">
            {row.recipientPhone?.trim() || '—'}
          </span>
        </span>
      ),
    },
    {
      key: 'city',
      label: t('City', 'المدينة'),
      render: (row) => row.city?.trim() || '—',
    },
    {
      key: 'carrier',
      label: t('Carrier', 'شركة الشحن'),
      render: (row) => (
        <OmsCarrierCell
          carrier={row.shippingCarrierName || row.carrier}
          shippingMethod={row.shippingMethod}
          isManualShipping={row.isManualShipping}
          outboundStatus={row.linkedOutboundOrder?.status}
          isArabic={isArabic}
        />
      ),
    },
    ...(showMoney
      ? [
          // Owner 2026-12-12: COD, the carrier's fee and our shipping fee as separate columns (no summed total).
          {
            key: 'cod',
            label: t('COD', 'الدفع عند الاستلام'),
            align: 'right' as const,
            render: (row: OmsOrderListItem) => moneyCell(row.codAmount, 'USD'),
          },
          {
            key: 'carrierFee',
            label: t('Carrier fee', 'رسوم شركة الشحن'),
            align: 'right' as const,
            render: (row: OmsOrderListItem) => {
              const fee = carrierFeeCell(row.carrierCostUsd, row.carrierCostOriginal, isArabic);
              return (
                <span className={fee.unknown ? 'whitespace-nowrap text-amber-700 dark:text-amber-400' : 'whitespace-nowrap'} data-testid="oms-carrier-fee">
                  {fee.text}
                </span>
              );
            },
          },
          {
            key: 'shippingFee',
            label: t('EMDAD shipping fee', 'رسوم شحن إمداد'),
            align: 'right' as const,
            render: (row: OmsOrderListItem) => moneyCell(row.shippingFee, row.currency || 'USD'),
          },
        ]
      : []),
    {
      key: 'status',
      label: t('Status', 'الحالة'),
      render: (row) => (
        <OmsStatusPills
          status={orderMainStatus(row)}
          isArabic={isArabic}
          needsInformation={row.needsInformation}
          needsMeasuring={row.needsMeasuring}
          partiallyDelivered={row.partiallyDelivered}
          editedByClient={row.editedByClient}
          needsFollowUp={Boolean(row.needsFollowUp)}
        />
      ),
    },
    // FIN-0183: why a cancelled order was cancelled ("Reason not recorded" for older cancels).
    ...(appliedFilters.status === 'cancelled' || pagination.rows.some((r) => r.status === 'cancelled')
      ? [
          {
            key: 'cancelReason',
            label: t('Cancellation reason', 'سبب الإلغاء'),
            render: (row: OmsOrderListItem) => (
              <span className="ed-truncate" title={row.cancellationReason ?? ''} data-testid="cancellation-reason-cell">
                {row.status === 'cancelled' ? (row.cancellationReason ?? t('Reason not recorded', 'السبب غير مسجّل')) : '—'}
              </span>
            ),
          },
        ]
      : []),
    ...(shouldShowOmsStageColumn(appliedFilters.status)
      ? [
          {
            key: 'stage',
            label: t('Stage', 'المرحلة'),
            render: (row: OmsOrderListItem) => {
              const stage = orderOperationalStage(row);
              if (!stage) return <span className="ed-muted">—</span>;
              return (
                <StatusPill
                  tone={stage === 'shipping_confirmation' ? 'info' : 'warning'}
                  title={
                    stage === 'shipping_confirmation' && row.cancellationUnconfirmed
                      ? t(
                          'Carrier did not return this shipment. Cancellation is not confirmed; the assignment stays in place.',
                          'الناقل لم يُرجع الشحنة. الإلغاء غير مؤكد وما زالت مرتبطة بالطلب.',
                        )
                      : undefined
                  }
                >
                  {omsOperationalStageLabel(stage, isArabic)}
                </StatusPill>
              );
            },
          },
        ]
      : []),
    {
      key: 'contents',
      label: t('Contents', 'محتوى الشحنة'),
      render: (row) => {
        const items = row.contents ?? [];
        if (items.length === 0) return <span className="ed-muted">—</span>;
        const full = items.map((c) => `${c.quantity ?? ''}× ${c.name ?? c.sku ?? ''}`).join('\n');
        const shown = items.slice(0, 2).map((c) => `${c.quantity ?? ''}× ${c.name ?? c.sku ?? ''}`);
        return (
          <span className="ed-truncate" title={full}>
            {shown.join(', ')}
            {items.length > 2 ? ` +${items.length - 2}` : ''}
          </span>
        );
      },
    },
    {
      key: 'lastCarrier',
      label: t('Last carrier status', 'آخر حالة لدى الناقل'),
      render: (row) => {
        const ev = row.lastCarrierEvent;
        if (!ev?.text) return <span className="ed-muted">—</span>;
        const when = ev.at ? new Date(ev.at).toLocaleString() : '';
        return (
          <span className="ed-cell-stack" title={`${ev.text}${ev.location ? ` · ${ev.location}` : ''}${when ? ` · ${when}` : ''}`}>
            <span className="ed-truncate">{ev.text}</span>
            {ev.at ? <span className="ed-cell-sub ed-num">{relativeTime(ev.at, isArabic)}</span> : null}
          </span>
        );
      },
    },
  ];

  const rowActions = (row: OmsOrderListItem): RowMenuItem[] => {
    const outboundId = row.outboundOrderId ?? row.linkedOutboundOrder?.id;
    const outboundStatus = row.linkedOutboundOrder?.status;
    const actionItems: RowMenuItem[] = [];

    // 1. Waiting for confirmation: Confirm & Cancel
    if (row.status === 'waiting_for_confirmation') {
      actionItems.push(
        { key: 'confirm', icon: 'check', label: t('Confirm', 'تأكيد الطلب'), onClick: () => confirmSingleMut.mutate(row.id) },
        { key: 'cancel', icon: 'ban', label: t('Cancel', 'إلغاء الطلب'), danger: true, onClick: () => setSingleCancelOrder(row) },
      );
    }

    // 2. Confirmed waiting for admin approval: Approve (if not needsInfo) & Cancel
    if (
      row.status === 'confirmed_waiting_for_admin_approval' ||
      row.status === 'pending_approval' ||
      row.status === 'pending'
    ) {
      if (!row.needsInformation && !row.needsMeasuring?.length) {
        actionItems.push({ key: 'approve', icon: 'stamp', label: t('Approve', 'اعتماد الطلب'), onClick: () => approveSingleMut.mutate(row.id) });
      }
      actionItems.push({ key: 'cancel', icon: 'ban', label: t('Cancel', 'إلغاء الطلب'), danger: true, onClick: () => setSingleCancelOrder(row) });
    }

    // 3. Processing: print worker instructions, then stage actions
    if (mapOmsCommercialDisplayStatus(row.status) === 'processing') {
      actionItems.push({
        key: 'instructionsPdf',
        icon: 'file-text',
        label: t('Instructions PDF', 'تعليمات التنفيذ PDF'),
        onClick: () => void handleDownloadInstructions(row),
      });
    }

    if (row.status === 'processing' && outboundId) {
      if (
        outboundStatus === 'picking' ||
        outboundStatus === 'draft' ||
        outboundStatus === 'allocated' ||
        outboundStatus === 'pending_approval' ||
        outboundStatus === 'confirmed' ||
        outboundStatus === 'pending_stock'
      ) {
        actionItems.push({
          key: 'completePicking',
          icon: 'package-check',
          label: t('Mark picking as complete', 'إكمال مرحلة الالتقاط'),
          onClick: () => completePickingSingleMut.mutate(outboundId),
        });
      } else if (outboundStatus === 'packing') {
        actionItems.push({
          key: 'completePacking',
          icon: 'package-check',
          label: t('Mark packing as complete', 'إكمال مرحلة التعبئة'),
          onClick: () => completePackingSingleMut.mutate(outboundId),
        });
      }
    }

    // 4. Shipment step: one action, the same rule as the bulk bar (oms-shipping-actions.ts).
    // The order is "Processing" or already "Ready to ship" here, so its own status does not decide.
    const shippingAction = outboundId ? rowShippingAction(row) : null;
    if (shippingAction === 'confirmShipping') {
      actionItems.push({
        key: 'confirmShippingComplete',
        icon: 'check-check',
        label: t('Confirm shipping complete', 'تأكيد اكتمال الشحن'),
        onClick: () => completeShippingDetailsSingleMut.mutate(outboundId!),
      });
    } else if (shippingAction === 'shippingDetails') {
      actionItems.push({
        key: 'completeShipping',
        icon: 'truck',
        label: t('Complete shipping details', 'إكمال تفاصيل الشحن'),
        onClick: () => setSingleShippingOrder(row),
      });
    }

    // 5. Ready to ship: Mark Dispatch Complete
    if (canCompleteDispatch(row) && outboundId) {
      actionItems.push({
        key: 'completeDispatch',
        icon: 'send',
        label: t('Mark dispatch as complete', 'إكمال الإرسال والخروج للتسليم'),
        onClick: () => completeDispatchSingleMut.mutate(outboundId),
      });
    }

    // 6. Out for delivery (legacy shipped / failed_delivery rows are Out for delivery too)
    if (canRecordFailedAttempt(row.status)) {
      actionItems.push(
        { key: 'markDelivered', icon: 'check', label: t('Mark as delivered', 'تم التسليم بنجاح'), onClick: () => markDeliveredSingleMut.mutate(row.id) },
        { key: 'recordFailedAttempt', icon: 'alert', label: t('Record failed attempt', 'تسجيل محاولة فاشلة'), danger: true, onClick: () => setFailedAttemptOrder(row) },
        { key: 'markReturned', icon: 'rotate-ccw', label: t('Return pending receipt', 'مرتجع بانتظار الاستلام'), danger: true, onClick: () => markReturnedSingleMut.mutate(row.id) },
      );
    } else if (row.status === 'return_pending_receipt') {
      actionItems.push({ key: 'confirmReceipt', icon: 'package-open', label: t('Confirm return receipt', 'تأكيد استلام المرتجع'), onClick: () => setReceiptOrder(row) });
    }

    // Generic cancellable fallback (for processing or other cancellable stages)
    if (
      isOmsAdminSingleCancellableStatus(row.status) &&
      row.status !== 'cancelled' &&
      row.status !== 'waiting_for_confirmation' &&
      row.status !== 'confirmed_waiting_for_admin_approval' &&
      row.status !== 'pending_approval' &&
      row.status !== 'pending'
    ) {
      actionItems.push({ key: 'cancel', icon: 'ban', label: t('Cancel', 'إلغاء الطلب'), danger: true, onClick: () => setSingleCancelOrder(row) });
    }

    // Edit
    actionItems.push({ key: 'edit', icon: 'pencil', label: t('Edit', 'تعديل'), onClick: () => setEditOrderId(row.id) });

    // Waybill: only when the server says it can be printed now (M2-07).
    if (canPrintWaybill(row)) {
      actionItems.push({
        key: 'waybill',
        icon: 'printer',
        label: t('Shipping waybill (print / PDF)', 'بوليصة الشحن (طباعة / PDF)'),
        onClick: () => setWaybillOrderId(row.id),
      });
    }

    if (canArrangeReturn(row.status)) {
      actionItems.push({ key: 'arrangeReturn', icon: 'rotate-ccw', label: t('Arrange return', 'ترتيب مرتجع'), onClick: () => setArrangeReturnOrder(row) });
    }

    if (row.status === 'delivered' || row.status === 'completed') {
      actionItems.push({
        key: 'shippingFee',
        icon: 'dollar',
        label: t('Specify shipping fee', 'تحديد رسوم الشحن'),
        onClick: () => navigate(`/orders/oms/${row.id}`, { state: { openShippingFee: true } }),
      });
    }

    if (showPermanentDelete(row.status, user?.role)) {
      actionItems.push({ key: 'delete', icon: 'trash', label: t('Delete permanently', 'حذف نهائي'), danger: true, onClick: () => setDeleteOrder(row) });
    }

    return actionItems;
  };

  // Bulk actions for the selected rows. Destructive ones use the danger style and come last.
  const bulkActions = (
    <>
      <Button
        size="sm"
        icon="layers"
        onClick={() => {
          if (blockBatchOver1000('You can create a batch with up to 1000 orders at once.', 'يمكن إنشاء مجموعة من حتى 1000 طلب في المرة الواحدة.')) return;
          setCreateBatchOpen(true);
        }}
      >
        {t('Create batch', 'إنشاء مجموعة')}
      </Button>
      <Button
        size="sm"
        icon="folder-plus"
        onClick={() => {
          if (blockBatchOver1000('You can add up to 1000 orders to a batch at once.', 'يمكن إضافة حتى 1000 طلب إلى مجموعة في المرة الواحدة.')) return;
          setAddToBatchOpen(true);
        }}
      >
        {t('Add to existing batch', 'إضافة إلى مجموعة موجودة')}
      </Button>
      {removeOptions.length > 0 && (
        <Button size="sm" tone="warning" icon="x" disabled={!!loadingAction} onClick={() => startBatchAction('remove')}>
          {t(`Remove from batch (${batchedSelectedOrders.length})`, `إزالة من المجموعة (${batchedSelectedOrders.length})`)}
        </Button>
      )}
      {listOptions.length > 0 && (
        <ButtonGroup label={t('Batch lists', 'قوائم المجموعة')}>
          <Button
            size="sm"
            icon="file-text"
            disabled={!!loadingAction}
            title={t('For the whole batch', 'للمجموعة كاملة')}
            onClick={() => startBatchAction('picking')}
          >
            {t('Batch picking list', 'قائمة التقاط المجموعة')}
          </Button>
          <Button
            size="sm"
            icon="file-text"
            disabled={!!loadingAction}
            title={t('For the whole batch', 'للمجموعة كاملة')}
            onClick={() => startBatchAction('packing')}
          >
            {t('Batch packing list', 'قائمة تعبئة المجموعة')}
          </Button>
        </ButtonGroup>
      )}
      {canEditShippingFee && (
        <Button id="btn-edit-shipping-fee-bulk" size="sm" tone="violet" icon="dollar" onClick={() => setEditShippingFeeOpen(true)}>
          {t('Edit shipping fee', 'تعديل رسوم الشحن')}
        </Button>
      )}
      {SHOW_LEGACY_BULK_STAGE_ACTIONS && (
        <>
          {waitingConfirmOrders.length > 0 && (
            <Button size="sm" tone="success" icon="check-check" disabled={!!loadingAction} onClick={() => void handleBulkConfirm()}>
              {t(`Confirm all (${waitingConfirmOrders.length})`, `تأكيد الكل (${waitingConfirmOrders.length})`)}
            </Button>
          )}
          {waitingApprovalOrders.length > 0 && (
            <Button size="sm" tone="success" icon="stamp" disabled={!!loadingAction} onClick={() => void handleBulkApprove()}>
              {t(`Approve all (${waitingApprovalOrders.length})`, `اعتماد الكل (${waitingApprovalOrders.length})`)}
            </Button>
          )}
          {pickingEligibleOrders.length > 0 && (
            <Button size="sm" tone="blue" icon="package-check" disabled={!!loadingAction} onClick={() => void handleBulkCompletePicking()}>
              {t(`Complete picking (${pickingEligibleOrders.length})`, `إكمال الالتقاط (${pickingEligibleOrders.length})`)}
            </Button>
          )}
          {packingEligibleOrders.length > 0 && (
            <Button size="sm" tone="blue" icon="package-check" disabled={!!loadingAction} onClick={() => void handleBulkCompletePacking()}>
              {t(`Complete packing (${packingEligibleOrders.length})`, `إكمال التعبئة (${packingEligibleOrders.length})`)}
            </Button>
          )}
          {shippingDetailsEligibleOrders.length > 0 && (
            <Button size="sm" tone="warning" icon="truck" disabled={!!loadingAction} onClick={handleBulkShippingDetails}>
              {t(`Shipping details (${shippingDetailsEligibleOrders.length})`, `تفاصيل الشحن (${shippingDetailsEligibleOrders.length})`)}
            </Button>
          )}
          {shippingConfirmEligibleOrders.length > 0 && (
            <Button size="sm" tone="teal" icon="check-check" disabled={isBulkCompletingShipping || !!loadingAction} onClick={() => void handleBulkConfirmShippingComplete()}>
              {t(`Confirm shipping (${shippingConfirmEligibleOrders.length})`, `تأكيد اكتمال الشحن (${shippingConfirmEligibleOrders.length})`)}
            </Button>
          )}
          {dispatchEligibleOrders.length > 0 && (
            <Button size="sm" tone="info" icon="send" disabled={!!loadingAction} onClick={() => void handleBulkCompleteDispatch()}>
              {t(`Complete dispatch (${dispatchEligibleOrders.length})`, `إكمال الإرسال (${dispatchEligibleOrders.length})`)}
            </Button>
          )}
          {deliveryEligibleOrders.length > 0 && (
            <Button size="sm" tone="success" icon="circle-check" disabled={!!loadingAction} onClick={() => void handleBulkDelivered()}>
              {t(`Mark delivered (${deliveryEligibleOrders.length})`, `تم التسليم (${deliveryEligibleOrders.length})`)}
            </Button>
          )}
          {pendingReceiptEligibleOrders.length > 0 && (
            <Button size="sm" tone="fuchsia" icon="package-open" disabled={!!loadingAction} onClick={() => void handleBulkConfirmReceipt()}>
              {t(`Confirm return receipt (${pendingReceiptEligibleOrders.length})`, `تأكيد استلام المرتجع (${pendingReceiptEligibleOrders.length})`)}
            </Button>
          )}
          {instructionEligibleOrders.length > 0 && (
            <ButtonGroup label={t('Worker instructions', 'تعليمات التنفيذ')}>
              <Button size="sm" icon="file-text" disabled={!!downloadingInstructions} onClick={() => void handleDownloadInstructionBulk('pdf')}>
                {t(`Instructions PDF (${instructionEligibleOrders.length})`, `تعليمات PDF (${instructionEligibleOrders.length})`)}
              </Button>
              <Button size="sm" icon="file-archive" disabled={!!downloadingInstructions} onClick={() => void handleDownloadInstructionBulk('zip')}>
                ZIP
              </Button>
            </ButtonGroup>
          )}
          {waybillEligibleOrders.length > 0 && (
            <ButtonGroup label={t('Waybills', 'البوالص')}>
              <Button size="sm" icon="download" disabled={exportingWaybills} onClick={() => void handleWaybillsPdf('download')}>
                {t(`Download waybills (${waybillEligibleOrders.length})`, `تحميل البوالص (${waybillEligibleOrders.length})`)}
              </Button>
              <Button size="sm" icon="printer" disabled={exportingWaybills} onClick={() => void handleWaybillsPdf('print')}>
                {t('Print', 'طباعة')}
              </Button>
            </ButtonGroup>
          )}
          {deliveryEligibleOrders.length > 0 && (
            <>
              <Button size="sm" tone="danger" icon="alert" disabled={!!loadingAction} onClick={() => setBulkFailedAttemptOpen(true)}>
                {t(`Record failed attempt (${deliveryEligibleOrders.length})`, `تسجيل محاولة فاشلة (${deliveryEligibleOrders.length})`)}
              </Button>
              <Button size="sm" tone="danger" icon="rotate-ccw" disabled={!!loadingAction} onClick={() => void handleBulkReturned()}>
                {t(`Return pending receipt (${deliveryEligibleOrders.length})`, `مرتجع بانتظار الاستلام (${deliveryEligibleOrders.length})`)}
              </Button>
            </>
          )}
          {shippingConfirmEligibleOrders.length > 0 && (
            <Button size="sm" tone="danger" icon="ban" disabled={!!loadingAction} onClick={() => setBulkCancelShipmentsConfirmOpen(true)}>
              {t(`Cancel shipments (${shippingConfirmEligibleOrders.length})`, `إلغاء الشحنات (${shippingConfirmEligibleOrders.length})`)}
            </Button>
          )}
          {cancellableSelectedOrders.length > 0 && (
            <Button size="sm" tone="danger" icon="ban" disabled={!!loadingAction} onClick={() => setBulkCancelConfirmOpen(true)}>
              {t(`Cancel all (${cancellableSelectedOrders.length})`, `إلغاء الكل (${cancellableSelectedOrders.length})`)}
            </Button>
          )}
        </>
      )}
      <span className="ed-bulkbar-end">
        <Button size="sm" variant="ghost" icon="x" onClick={() => setSelectedIds(new Set())}>
          {t('Clear selection', 'إلغاء التحديد')}
        </Button>
      </span>
    </>
  );

  const pageSizeControl = (
    <span className="ed-row" style={{ gap: 'var(--ed-space-2)' }}>
      <label htmlFor="oms-orders-page-size" className="ed-toolbar-label">
        {t('Rows per page', 'عدد الصفوف في الصفحة')}
      </label>
      <Select id="oms-orders-page-size" size="sm" value={pageSizeChoice} onChange={(e) => changePageSize(e.target.value)}>
        {PAGE_SIZE_PRESETS.map((size) => (
          <option key={size} value={size}>
            {size}
          </option>
        ))}
        <option value="custom">{t('Custom', 'مخصص')}</option>
      </Select>
      {pageSizeChoice === 'custom' ? (
        <Input
          size="sm"
          type="number"
          min={1}
          max={MAX_PAGE_SIZE}
          inputMode="numeric"
          value={customPageSize}
          onChange={(e) => onCustomPageSizeChange(e.target.value)}
          placeholder={`1-${MAX_PAGE_SIZE}`}
          aria-label={t('Custom rows per page (1-1000)', 'عدد صفوف مخصص (1-1000)')}
          style={{ width: 96 }}
        />
      ) : null}
    </span>
  );

  const tableToolbar = (
    <>
      {pageSizeControl}
      <span className="ed-toolbar-sep" aria-hidden="true" />
      <span className="ed-toolbar-label">{t('Group by', 'تجميع حسب')}</span>
      {Array.from({ length: groupDropdownCount(groupLevels) }).map((_, level) => (
        <Select
          key={level}
          size="sm"
          id={level === 0 ? 'oms-group-by' : undefined}
          data-testid={`oms-group-by-${level}`}
          aria-label={isArabic ? `مستوى التجميع ${level + 1}` : `Group level ${level + 1}`}
          value={groupLevels[level] ?? 'none'}
          onChange={(e) => setGroupLevels((prev) => setGroupLevel(prev, level, e.target.value))}
        >
          <option value="none">{t('None', 'بدون')}</option>
          {groupLevelOptions(groupLevels, level).map((k) => (
            <option key={k} value={k}>
              {isArabic ? OMS_GROUP_LABEL[k].ar : OMS_GROUP_LABEL[k].en}
            </option>
          ))}
        </Select>
      ))}
      {appliedFilters.batchId && !isFixedReadOnly && batchTotal > 0 ? (
        <Button size="sm" icon="check-check" disabled={batchRowsQuery.isFetching} onClick={() => void selectWholeBatch()}>
          {t(`Select all ${batchTotal.toLocaleString('en-US')} orders`, `تحديد كل الطلبات (${batchTotal.toLocaleString('en-US')})`)}
        </Button>
      ) : null}
      {sortsOwnPage ? (
        <span className="ed-help">
          {t(
            `Over ${OMS_GROUP_SORT_MAX} orders: grouping applies to the rows on this page`,
            `أكثر من ${OMS_GROUP_SORT_MAX} طلب: التجميع على الصفحة المعروضة حالياً`,
          )}
        </span>
      ) : null}
      {/* M1-06 (D-136 d): status changes by QR are writes; hidden for the fixed read-only roles. */}
      {!isFixedReadOnly && (
      <div data-testid="oms-qr-status-actions" className="ed-toolbar-end">
        {/* Owner (2026-12-07): no Confirm / Approve by QR. The waybill is printed only after the order is
            approved, so a waybill scan never meets an order waiting for confirmation or approval.
            Confirm and Approve stay as row and bulk actions. */}
        <span
          className="ed-toolbar-label"
          title={t(
            'Choose an action, then scan the order waybill. Only the next valid transition for the current status is allowed.',
            'اختر الإجراء ثم امسح بوليصة الطلب. يُسمح فقط بالانتقال التالي الصحيح للحالة الحالية.',
          )}
        >
          <Icon name="scan" />
          {t('Update by scan', 'تحديث بالمسح')}
        </span>
        <div className="ed-btn-row" role="group" aria-label={t('Update status by scanning the waybill QR', 'تحديث الحالة بمسح QR البوليصة')}>
          <Button size="sm" tone="teal" icon="package-check" onClick={() => setStatusScan('ready')}>
            {t('Ready to ship', 'جاهز للشحن')}
          </Button>
          <Button size="sm" tone="info" icon="truck" onClick={() => setStatusScan('handover')}>
            {t('Handover', 'تسليم')}
          </Button>
          <Button size="sm" tone="success" icon="circle-check" onClick={() => setStatusScan('delivered')}>
            {t('Delivered', 'تم التسليم')}
          </Button>
          <Button size="sm" tone="danger" icon="alert" onClick={() => setStatusScan('failed')}>
            {t('Failed attempt', 'محاولة فاشلة')}
          </Button>
        </div>
      </div>
      )}
    </>
  );

  // M1-06 (D-136 c): the fixed read-only roles get no row selection and no row actions (they write).
  const tableRows =
    // The server sorts the whole list by the levels; above OMS_GROUP_SORT_MAX it does not, so the
    // page sorts its own rows.
    !sortsOwnPage
      ? pagination.rows
      : [...pagination.rows].sort((a, b) =>
          groupLevels
            .map((k) => omsGroupLabel(a, k))
            .join('\u001f')
            .localeCompare(groupLevels.map((k) => omsGroupLabel(b, k)).join('\u001f')),
        );

  const fid = (s: string) => `oms-filter-${s}`;

  return (
    <Page>
      <PageHead
        title={t('OMS orders', 'طلبات OMS')}
        subtitle={t('Manage ecommerce and OMS fulfillment orders.', 'إدارة طلبات المتاجر الإلكترونية وتنفيذ طلبات OMS.')}
        actions={pageActions}
      />
      <SectionSubNavCard isArabic={isArabic} />

      <FilterBar
        search={{
          value: draftFilters.orderSearch,
          onChange: (v) => setDraft({ orderSearch: v }),
          placeholder: t('Search order, client, customer or phone', 'بحث: رقم الطلب، العميل، الزبون، الهاتف'),
          label: t('Quick search', 'بحث سريع'),
        }}
        quick={
          <>
            <Select
              aria-label={t('Client', 'العميل')}
              value={draftFilters.companyId}
              onChange={(e) => setDraft({ companyId: e.target.value })}
            >
              {clientOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.value ? o.label : t('Client: all', 'العميل: الكل')}
                </option>
              ))}
            </Select>
            <Select
              aria-label={t('Carrier', 'شركة الشحن')}
              value={draftFilters.carrier}
              onChange={(e) => setDraft({ carrier: e.target.value })}
            >
              {carrierOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.value ? o.label : t('Carrier: all', 'شركة الشحن: الكل')}
                </option>
              ))}
            </Select>
            <OmsBatchFilter label={shownBatchLabel} isArabic={isArabic} onPick={showBatch} />
          </>
        }
        moreLabel={t('More filters', 'فلاتر أخرى')}
        moreCount={advancedActiveCount || undefined}
        onMore={() => setAdvancedOpen(true)}
        right={
          <Button icon="qr" onClick={() => setScanSearchOpen(true)} title={t('Scan waybill QR to search', 'مسح QR بوليصة الشحن للبحث')}>
            {t('Scan QR', 'مسح QR')}
          </Button>
        }
        chips={filterChips}
        resetLabel={t('Reset all', 'إعادة تعيين الكل')}
        onResetAll={resetAllFilters}
        resultCount={resultCount}
        removeLabel={(label) => t(`Remove ${label} filter`, `إزالة فلتر ${label}`)}
      />

      {scannedCodes.length > 0 ? (
        <div className="ed-chips" style={{ borderTop: 0, paddingTop: 0 }}>
          <span className="ed-toolbar-label">
            {t(`Scanned (${scannedCodes.length})`, `الطلبات الممسوحة (${scannedCodes.length})`)}
          </span>
          {scannedCodes.map((code) => (
            <span key={code} className="ed-chip">
              <b className="ed-mono">{code}</b>
              <button
                type="button"
                className="ed-chip-x"
                aria-label={t(`Remove ${code}`, `إزالة ${code}`)}
                onClick={() => {
                  const next = scannedCodes.filter((c) => c !== code);
                  setScannedCodes(next);
                  applyPatch({ orderSearch: next.join(', ') });
                }}
              >
                <Icon name="x" />
              </button>
            </span>
          ))}
          <button
            type="button"
            className="ed-textbtn"
            onClick={() => {
              setScannedCodes([]);
              applyPatch({ orderSearch: '' });
            }}
          >
            {t('Clear list', 'مسح القائمة')}
          </button>
        </div>
      ) : null}

      <OmsOrdersStatusNav
        isArabic={isArabic}
        status={appliedFilters.status}
        operationalStage={appliedFilters.operationalStage}
        failedAttempt={appliedFilters.failedAttempt}
        counts={navCountsQuery.data}
        onStatusChange={(status) => {
          applyPatch({ status, operationalStage: '', failedAttempt: false });
          syncStatusToUrl(status, false);
        }}
        onStageChange={(operationalStage) => applyPatch({ operationalStage })}
        onFailedAttemptChange={(failedAttempt) => {
          applyPatch({ failedAttempt });
          syncStatusToUrl('shipped', failedAttempt);
        }}
      />

      {pagination.isError ? (
        <Alert tone="danger">
          {(pagination.error as Error)?.message || t('Failed to load orders.', 'تعذر تحميل الطلبات.')}
        </Alert>
      ) : null}

      <DataTable
        columns={columns}
        rows={tableRows}
        rowKey={(row) => row.id}
        rowLabel={(row) => row.orderNumber}
        selection={
          isFixedReadOnly
            ? undefined
            : { selected: selectedIds, onToggle: toggleOne, onToggleAll: toggleAllPage }
        }
        rowMenu={isFixedReadOnly ? undefined : rowActions}
        onRowClick={(row) => navigate(`/orders/oms/${row.id}`)}
        groupBy={
          groupLevels.length > 0
            ? (row) =>
                groupLevels.map((k) =>
                  k === 'batch' && !row.groupBatch ? t('Not in a batch', 'بدون مجموعة') : omsGroupLabel(row, k),
                )
            : undefined
        }
        groupHeader={(row, level) => {
          const batch = row.groupBatch;
          if (!batch || groupLevels[level] !== 'batch') return undefined;
          return {
            // The count covers the whole filtered list, so it fits only a top-level batch group.
            total: level === 0 ? batch.matchingCount : undefined,
            action:
              appliedFilters.batchId === batch.id ? undefined : (
                <button type="button" className="ed-textbtn" onClick={() => showBatch(batch.id)}>
                  {t('Show only this batch', 'عرض هذه المجموعة فقط')}
                </button>
              ),
          };
        }}
        loading={pagination.isInitialLoading}
        empty={
          <EmptyState
            icon="package"
            title={t('No OMS orders match the filters.', 'لا توجد طلبات تطابق الفلاتر.')}
            text={filterChips.length ? t('Remove a filter or reset them all.', 'أزل فلتراً أو أعد تعيين الكل.') : undefined}
            action={
              filterChips.length ? (
                <Button size="sm" icon="rotate-ccw" onClick={resetAllFilters}>
                  {t('Reset all', 'إعادة تعيين الكل')}
                </Button>
              ) : undefined
            }
          />
        }
        toolbar={tableToolbar}
        bulk={bulkActions}
        pager={pagination.serverPagination}
        labels={tableLabels}
      />

      {/* Selection bar that stays in view while the list scrolls. */}
      {selectedIds.size > 0 && (
        <FloatBar label={t('Selected orders', 'الطلبات المحددة')}>
          <span className="ed-bulkbar-count">{tableLabels.selected(selectedIds.size)}</span>
          {/* Owner 2026-12-12: "Edit shipping fee" lives in the bulk toolbar only (it was shown twice). */}
          <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
            {t('Clear', 'إلغاء')}
          </Button>
        </FloatBar>
      )}

      <Sheet
        open={advancedOpen}
        title={t('More filters', 'فلاتر أخرى')}
        onClose={() => setAdvancedOpen(false)}
        closeLabel={t('Close', 'إغلاق')}
        footer={
          <>
            <Button variant="ghost" onClick={resetAllFilters}>
              {t('Reset all', 'إعادة تعيين الكل')}
            </Button>
            <Button onClick={() => setAdvancedOpen(false)}>{t('Done', 'تم')}</Button>
          </>
        }
      >
        <Field label={t('Order ID', 'رقم الطلب')} htmlFor={fid('order-id')}>
          <Input id={fid('order-id')} value={draftFilters.orderId} onChange={(e) => setDraft({ orderId: e.target.value })} placeholder={t('Order # or reference', 'رقم الطلب أو المرجع')} />
        </Field>
        <div className="ed-grid-2">
          <Field label={t('Start order no.', 'رقم طلب البداية')} htmlFor={fid('start')}>
            <Input id={fid('start')} value={draftFilters.startOrderNo} invalid={Boolean(draftRangeError)} onChange={(e) => setDraft({ startOrderNo: e.target.value })} placeholder="OMS-2026-03700" />
          </Field>
          <Field label={t('End order no.', 'رقم طلب النهاية')} htmlFor={fid('end')} error={draftRangeError || undefined}>
            <Input id={fid('end')} value={draftFilters.endOrderNo} invalid={Boolean(draftRangeError)} onChange={(e) => setDraft({ endOrderNo: e.target.value })} placeholder="OMS-2026-03800" />
          </Field>
        </div>
        <div className="ed-grid-2">
          <Field label={t('Customer', 'الزبون')} htmlFor={fid('customer')}>
            <Input id={fid('customer')} value={draftFilters.customer} onChange={(e) => setDraft({ customer: e.target.value })} placeholder={t('Customer name', 'اسم الزبون')} />
          </Field>
          <Field label={t('Phone', 'الهاتف')} htmlFor={fid('phone')}>
            <Input id={fid('phone')} value={draftFilters.phone} onChange={(e) => setDraft({ phone: e.target.value })} inputMode="tel" />
          </Field>
        </div>
        <div className="ed-grid-2">
          <Field label={t('City', 'المدينة')} htmlFor={fid('city')}>
            <Input id={fid('city')} value={draftFilters.city} onChange={(e) => setDraft({ city: e.target.value })} />
          </Field>
          <Field label={t('Shipping payer', 'دافع الشحن')} htmlFor={fid('payer')}>
            <Select
              id={fid('payer')}
              value={draftFilters.shippingPayer}
              onChange={(e) => setDraft({ shippingPayer: e.target.value as typeof draftFilters.shippingPayer })}
            >
              <option value="">{t('All', 'الكل')}</option>
              <option value="sender">{t('Emdad pays', 'إمداد تتحمل تكلفة الشحن')}</option>
              <option value="receiver">{t('Recipient pays', 'المستلم يتحمل تكلفة الشحن')}</option>
            </Select>
          </Field>
        </div>
        <label htmlFor={fid('needs-measuring')} className="flex items-center gap-2 text-sm text-text-strong">
          <input
            id={fid('needs-measuring')}
            type="checkbox"
            checked={draftFilters.needsMeasuring}
            onChange={(e) => setDraft({ needsMeasuring: e.target.checked })}
          />
          <span>{t('Waiting for measurements only', 'بانتظار القياس فقط')}</span>
        </label>
        <Field label={t('Date basis', 'نوع التاريخ')} htmlFor={fid('date-mode')}>
          <Select id={fid('date-mode')} value={draftFilters.dateMode} onChange={(e) => setDraft({ dateMode: e.target.value as OmsOrderDateMode })}>
            <option value="created">{t('Creation date', 'تاريخ الإنشاء')}</option>
            <option value="closed">{t('Closing date', 'تاريخ الإغلاق')}</option>
          </Select>
        </Field>
        <div className="ed-grid-2">
          <Field label={t('From', 'من')} htmlFor={fid('from')}>
            <Input id={fid('from')} type="date" value={draftFilters.createdFrom} onChange={(e) => setDraft({ createdFrom: e.target.value })} />
          </Field>
          <Field label={t('To', 'إلى')} htmlFor={fid('to')}>
            <Input id={fid('to')} type="date" value={draftFilters.createdTo} onChange={(e) => setDraft({ createdTo: e.target.value })} />
          </Field>
        </div>
        <div className="ed-grid-2">
          <Field label={t('Total / cost', 'الإجمالي / التكلفة')} htmlFor={fid('total-op')}>
            <Select id={fid('total-op')} value={draftFilters.totalOp || 'gte'} onChange={(e) => setDraft({ totalOp: e.target.value as OmsTotalOperator })}>
              {OMS_TOTAL_OPERATOR_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('Amount', 'القيمة')} htmlFor={fid('total')}>
            <Input id={fid('total')} type="number" min={0} step="0.01" inputMode="decimal" value={draftFilters.totalValue} onChange={(e) => setDraft({ totalValue: e.target.value })} placeholder="0" />
          </Field>
        </div>
      </Sheet>

      {editOrderId ? (
        <OmsOrderFormModal
          open
          mode="edit"
          initial={editDetailQuery.data ?? null}
          onClose={() => setEditOrderId(null)}
          onSaved={() => {
            setEditOrderId(null);
            void qc.invalidateQueries({ queryKey: QK.omsOrders });
          }}
        />
      ) : null}

      <OmsWaybillModal
        open={Boolean(waybillOrderId)}
        orderId={waybillOrderId}
        onClose={() => setWaybillOrderId(null)}
        isArabic={isArabic}
      />

      <OmsOrdersImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => {
          void qc.invalidateQueries({ queryKey: QK.omsOrders });
        }}
      />

      <OmsOrdersExportModal
        open={exportOpen}
        onClose={() => {
          if (!exporting) setExportOpen(false);
        }}
        columns={exportColumns}
        exporting={exporting}
        onExport={(payload) => void onExportSubmit(payload)}
        isArabic={isArabic}
      />

      {/* ─── Bulk Process Modal ───────────────────────────────────────────────── */}
      <OmsBulkExecutionPlanModal
        open={processModalOpen}
        selectedOrders={selectedOrders}
        onClose={() => setProcessModalOpen(false)}
        onConfirm={(items) => void handleProcessConfirm(items)}
        loading={loadingAction === 'process'}
      />

      {/* ─── Single Shipping Modal ───────────────────────────────────────────── */}
      <OmsSingleShippingModal
        open={Boolean(singleShippingOrder)}
        order={singleShippingOrder}
        onClose={() => setSingleShippingOrder(null)}
        onSuccess={() => {
          setSingleShippingOrder(null);
          void qc.invalidateQueries({ queryKey: QK.omsOrders });
        }}
        isArabic={isArabic}
      />

      {/* ─── Bulk Shipping Details Modal ─────────────────────────────────────── */}
      {pickBatchFor ? (
        <OmsPickBatchModal
          title={
            pickBatchFor === 'remove'
              ? t('Remove from which batch?', 'الإزالة من أي مجموعة؟')
              : pickBatchFor === 'picking'
                ? t('Picking list of which batch?', 'قائمة التقاط أي مجموعة؟')
                : t('Packing list of which batch?', 'قائمة تعبئة أي مجموعة؟')
          }
          text={
            pickBatchFor === 'remove'
              ? t(
                  'The selected orders are in several batches. They stay in the batches you do not pick.',
                  'الطلبات المحددة موجودة في عدة مجموعات. ستبقى في المجموعات التي لا تختارها.',
                )
              : t('The selected orders are together in several batches.', 'الطلبات المحددة موجودة معاً في عدة مجموعات.')
          }
          options={pickBatchFor === 'remove' ? removeOptions : listOptions}
          isArabic={isArabic}
          onPick={(batchId) => runBatchAction(pickBatchFor, batchId)}
          onClose={() => setPickBatchFor(null)}
        />
      ) : null}
      <OmsCreateBatchModal
        open={createBatchOpen}
        selectedIds={Array.from(selectedIds)}
        isArabic={isArabic}
        onClose={() => setCreateBatchOpen(false)}
        onCreated={onBatchSaved}
      />
      <OmsAddToBatchModal
        open={addToBatchOpen}
        selectedIds={Array.from(selectedIds)}
        isArabic={isArabic}
        onClose={() => setAddToBatchOpen(false)}
        onAdded={onBatchSaved}
      />
      <OmsEditShippingFeeModal
        open={editShippingFeeOpen}
        orders={selectedOrders}
        onClose={() => {
          setEditShippingFeeOpen(false);
          setSelectedIds(new Set());
          void pagination.refetch();
          void qc.invalidateQueries({ queryKey: QK.omsOrders });
        }}
        onSuccess={() => {
          void pagination.refetch();
          void qc.invalidateQueries({ queryKey: QK.omsOrders });
        }}
        isArabic={isArabic}
      />
      <OmsBulkShippingDetailsModal
        // Owner 2026-12-11: rows removed in the window (✕) leave the selection too.
        onRemoveOrders={(ids) =>
          setSelectedIds((prev) => {
            const next = new Set(prev);
            for (const id of ids) next.delete(id);
            return next;
          })
        }
        open={shippingDetailsModalOpen}
        selectedOrders={shippingWindowOrders}
        onClose={() => setShippingDetailsModalOpen(false)}
        onSuccess={() => {
          setShippingDetailsModalOpen(false);
          void qc.invalidateQueries({ queryKey: QK.omsOrders });
        }}
        isArabic={isArabic}
      />

      {/* ─── Bulk Ship Modal (reuses BulkShippingProcessingModal) ───────────── */}
      <BulkShippingProcessingModal
        open={shipModalOpen}
        outboundOrderIds={shipOutboundIds}
        onClose={() => {
          setShipModalOpen(false);
          void qc.invalidateQueries({ queryKey: QK.omsOrders });
        }}
      />

      {/* ─── Bulk Result Modal ───────────────────────────────────────────────── */}
      {bulkResult && (
        <BulkActionResultModal
          open
          title={bulkResult.title}
          result={bulkResult.result}
          onClose={() => setBulkResult(null)}
        />
      )}

      <DeleteOrderPermanentlyModal
        open={!!deleteOrder}
        order={deleteOrder ? { id: deleteOrder.id, orderNumber: deleteOrder.orderNumber } : null}
        onClose={() => setDeleteOrder(null)}
        onDeleted={onDeletedPermanently}
        isArabic={isArabic}
      />

      {/* ─── Single Order Cancel Confirmation Modal ──────────────────────────── */}
      <ReturnReceiptModal
        orderId={receiptOrder?.id ?? null}
        orderNumber={receiptOrder?.orderNumber}
        onClose={() => setReceiptOrder(null)}
      />
      <ArrangeReturnModal order={arrangeReturnOrder} onClose={() => setArrangeReturnOrder(null)} />
      <RecordFailedAttemptModal
        open={Boolean(failedAttemptOrder)}
        count={1}
        busy={recordFailedAttemptSingleMut.isPending}
        onClose={() => setFailedAttemptOrder(null)}
        onConfirm={(comment) =>
          failedAttemptOrder &&
          recordFailedAttemptSingleMut.mutate({ orderId: failedAttemptOrder.id, comment })
        }
        isArabic={isArabic}
      />
      <RecordFailedAttemptModal
        open={bulkFailedAttemptOpen}
        count={deliveryEligibleOrders.length}
        busy={loadingAction === 'failedAttempt'}
        onClose={() => setBulkFailedAttemptOpen(false)}
        onConfirm={(comment) => void handleBulkRecordFailedAttempt(comment)}
        isArabic={isArabic}
      />
      <CancelOrderModal
        open={Boolean(singleCancelOrder)}
        orders={singleCancelOrder ? [singleCancelOrder] : []}
        onClose={() => setSingleCancelOrder(null)}
        onDone={onSingleCancelled}
        isArabic={isArabic}
      />

      {/* ─── Bulk Cancel (reason required, D-090) ────────────────────────────── */}
      <CancelOrderModal
        open={bulkCancelConfirmOpen}
        orders={cancellableSelectedOrders}
        onClose={() => setBulkCancelConfirmOpen(false)}
        onDone={onBulkCancelled}
        isArabic={isArabic}
      />

      {/* ─── Bulk Cancel Shipments Modal ──────────────────────────────────────── */}
      <ConfirmModal
        open={bulkCancelShipmentsConfirmOpen}
        title={
          isArabic
            ? `إلغاء الشحنات لـ ${shippingConfirmEligibleOrders.length} طلب؟`
            : `Cancel carrier shipments for ${shippingConfirmEligibleOrders.length} order(s)?`
        }
        confirmLabel={isArabic ? 'إلغاء الشحنات' : 'Cancel Shipments'}
        cancelLabel={isArabic ? 'تراجع' : 'Keep shipments'}
        danger
        loading={loadingAction === 'cancelShipment'}
        onClose={() => loadingAction !== 'cancelShipment' && setBulkCancelShipmentsConfirmOpen(false)}
        onConfirm={() => void handleBulkCancelShipments()}
      >
        <div className="space-y-2 text-sm">
          <p>
            {isArabic
              ? `سيتم إرسال طلب إلغاء مستقل لكل شحنة مع شركة الشحن المحددة لها. الطلبات التي يتم تأكيد إلغاء شحنتها ستعود لمرحلة "تفاصيل الشحن".`
              : `Each shipment will be cancelled independently with its carrier. Orders with confirmed cancellation will return to "Shipping Details".`}
          </p>
          <p className="text-xs text-text-muted">
            {isArabic
              ? 'ملاحظة: الشركات التي لا تدعم الإلغاء البرمجي (مثل بابل أو سينا) ستبقى شحناتها كما هي ولن تُحرر الطلبات.'
              : 'Note: Carriers without API cancellation support will remain unchanged and their orders will not be released.'}
          </p>
        </div>
      </ConfirmModal>

      {/* ─── Search by QR Code Modal ─────────────────────────────────────────── */}
      <OmsOrderScanSearchModal
        open={scanSearchOpen}
        onClose={() => setScanSearchOpen(false)}
        isArabic={isArabic}
        keepOpen
        onScan={(code) => {
          setScannedCodes((prev) => {
            if (prev.some((c) => c.toLowerCase() === code.toLowerCase())) return prev;
            const next = [...prev, code];
            applyPatch({ orderSearch: next.join(', ') });
            return next;
          });
          // The scan window shows this full screen (owner 2026-12-16), so no toast underneath it.
          return {
            ok: true,
            message: code,
            headline: isArabic ? 'أُضيف إلى البحث' : 'Added to the search',
            code,
            detail: isArabic ? 'ستظهر الطلبات الممسوحة في القائمة عند الانتهاء.' : 'The scanned orders show in the list when you finish.',
          };
        }}
      />
      <ScanThenReview
        open={statusScan != null}
        isArabic={isArabic}
        title={statusScanCopy(statusScan, isArabic).title}
        hint={`${statusScanCopy(statusScan, isArabic).hint} ${
          isArabic ? 'لا يتغير شيء حتى تراجع القائمة وتضغط «تطبيق».' : 'Nothing changes until you check the list and press Apply.'
        }`}
        submitLabel={isArabic ? 'إضافة' : 'Add'}
        targetLabel={statusScanTarget(statusScan, isArabic)}
        onClose={() => setStatusScan(null)}
        lookup={(code) => orderReviewLookup(code, statusScan ?? 'confirm', isArabic)}
        apply={(entry) => orderReviewApply(entry, statusScan ?? 'confirm')}
        onApplied={() => {
          void qc.invalidateQueries({ queryKey: QK.omsOrders });
        }}
      />
    </Page>
  );
}
