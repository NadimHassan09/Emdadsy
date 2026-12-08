import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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

import { AdvancedFilterSection, Button, Card } from '@ds';
import { CompaniesApi } from '../api/companies';
import type { OmsOrderListItem } from '../api/oms';
import { OmsApi } from '../api/oms';
import { OutboundApi } from '../api/outbound';
import { ShippingApi } from '../api/shipping';
import { AdminListPageShell } from '../components/AdminListPageShell';
import { Combobox } from '../components/Combobox';
import { OmsOrderFormModal } from '../components/oms/OmsOrderFormModal';
import { OmsOrdersImportModal } from '../components/oms/OmsOrdersImportModal';
import { OmsOrdersExportModal } from '../components/oms/OmsOrdersExportModal';
import { OmsWaybillModal } from '../components/oms/OmsWaybillModal';
import { OmsBulkExecutionPlanModal } from '../components/oms/OmsBulkExecutionPlanModal';
import { OmsBulkShippingDetailsModal } from '../components/oms/OmsBulkShippingDetailsModal';
import { OmsCreateBatchModal } from '../components/oms/OmsCreateBatchModal';
import { OmsAddToBatchModal } from '../components/oms/OmsAddToBatchModal';
import { OmsOrderScanSearchModal } from '../components/oms/OmsOrderScanSearchModal';
import { ScanThenReview } from '../components/scanner/ScanThenReview';
import { OmsSingleShippingModal } from '../components/oms/OmsSingleShippingModal';
import { BulkActionResultModal } from '../components/oms/BulkActionResultModal';
import { BulkShippingProcessingModal } from '../components/shipping/BulkShippingProcessingModal';
import { OmsEditShippingFeeModal } from '../components/oms/OmsEditShippingFeeModal';
import { canSeeMoney, isFixedReadOnlyRole, isViewerRole } from '../lib/rbac';
import { useAuth } from '../auth/AuthContext';
import { ConfirmModal } from '../components/ConfirmModal';
import { Column, DataTable } from '../components/DataTable';
import { FILTER_PRIMARY_BUTTON_CLASS } from '../components/FilterPanel';
import {
  FILTER_COMPACT_SEARCH_CLASS,
  FILTER_FIELD_CONTROL_CLASS,
  FILTER_FIELD_LABEL_CLASS,
  FILTER_FIELD_LABEL_GAP_CLASS,
} from '../components/filter-panel-styles';
import { RowActionsMenu } from '../components/RowActionsMenu';
import { OmsStatusBadge } from '../components/oms/OmsStatusBadge';
import { OmsStageBadge } from '../components/oms/OmsStageBadge';
import { OmsOrdersStatusNav } from '../components/oms/OmsOrdersStatusNav';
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
import { isOmsAdminCancellableStatus, isOmsAdminSingleCancellableStatus } from '../lib/oms-order-cancel';
import { CancelOrderModal } from '../components/oms/CancelOrderModal';
import { RecordFailedAttemptModal } from '../components/oms/RecordFailedAttemptModal';
import { ArrangeReturnModal, ReturnReceiptModal } from '../components/oms/ReturnReceiptModals';
import { canArrangeReturn } from '../lib/m1-05-return-receipt';
import { canRecordFailedAttempt } from '../lib/oms-failed-attempt';
import { OmsCancelledLiveShipmentsBanner } from '../components/oms/OmsCancelledLiveShipmentsBanner';
import { mapOmsCommercialDisplayStatus } from '../lib/oms-commercial-status';
import {
  orderOperationalStage,
  orderMainStatus,
  shouldShowOmsStageColumn,
} from '../lib/oms-operational-stage';
import {
  buildOmsAppliedFilterSummary,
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
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium bg-surface-sunken text-text-muted border border-border-subtle shadow-xs whitespace-nowrap"
        title={isArabic ? 'قيد التحديد / لم يحدد بعد' : 'To Be Determined'}
      >
        <i className="fa-regular fa-clock text-[11px] text-text-faint" aria-hidden="true" />
        <span>{isArabic ? 'قيد التحديد' : 'To Be Determined'}</span>
      </span>
    );
  }

  if (isExplicitManual) {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60 shadow-xs whitespace-nowrap"
        title={isArabic ? 'شحن يدوي' : 'Manual Shipping'}
      >
        <i className="fa-solid fa-boxes-packing text-[11px] text-amber-600 dark:text-amber-400" aria-hidden="true" />
        <span>Manual Shipping</span>
      </span>
    );
  }

  const config = getCarrierConfig(trimmedCarrier);

  if (!config) {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold bg-surface-panel text-text-strong border border-border-subtle shadow-xs whitespace-nowrap"
        title={trimmedCarrier}
      >
        <i className="fa-solid fa-truck-fast text-[11px] text-primary" aria-hidden="true" />
        <span className="truncate max-w-[120px]">{trimmedCarrier}</span>
      </span>
    );
  }

  return (
    <span
      className="inline-flex items-center gap-2 rounded-md bg-white dark:bg-surface-panel px-2.5 py-1 text-xs font-semibold text-text-strong border border-border-subtle shadow-xs hover:border-border-strong transition-colors whitespace-nowrap"
      title={trimmedCarrier}
    >
      <img
        src={config.logo}
        alt={trimmedCarrier}
        className={
          config.isSquare
            ? 'h-5 w-5 rounded object-cover border border-slate-200/80 bg-white shrink-0'
            : 'h-4 max-w-[60px] object-contain shrink-0'
        }
        loading="lazy"
      />
      <span className="truncate max-w-[120px] font-medium">{trimmedCarrier}</span>
    </span>
  );
}

function FilterFieldLabel({ children }: { children: string }) {
  return (
    <label className={`${FILTER_FIELD_LABEL_CLASS} ${FILTER_FIELD_LABEL_GAP_CLASS}`}>
      {children}
    </label>
  );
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
  }
}

export function OmsOrdersListPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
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
  const [advancedOpen, setAdvancedOpen] = useCachedState(
    'oms-orders:advanced-filters-open',
    false,
  );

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

  const navCountsQuery = useQuery({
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
  const appliedSummary = useMemo(
    () =>
      buildOmsAppliedFilterSummary(appliedFilters, {
        clientName,
        isArabic,
      }),
    [appliedFilters, clientName, isArabic],
  );

  const draftRangeError = useMemo(
    () =>
      validateOmsOrderRange(
        draftFilters.startOrderNo,
        draftFilters.endOrderNo,
        isArabic,
      ),
    [draftFilters.startOrderNo, draftFilters.endOrderNo, isArabic],
  );

  const onApplyFilters = () => {
    if (draftRangeError) return;
    if (advancedOpen) {
      applyPatch({
        ...draftFilters,
        orderSearch: '',
      });
      return;
    }
    applyFilters();
  };

  const onResetFilters = () => {
    resetFilters();
    setAdvancedOpen(false);
  };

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
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
  const somePageSelected = pageIds.some((id) => selectedIds.has(id)) && !allPageSelected;

  const toggleOne = (id: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const toggleAllPage = (checked: boolean) => {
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
    () => pagination.rows.filter((r) => selectedIds.has(r.id)),
    [pagination.rows, selectedIds],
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
        return (
          (o.status === 'ready_to_ship' || orderMainStatus(o) === 'ready_to_ship') &&
          orderOperationalStage(o) === 'shipping_details'
        );
      }),
    [selectedOrders],
  );

  const shippingConfirmEligibleOrders = useMemo(
    () =>
      selectedOrders.filter((o) => {
        return (
          (o.status === 'ready_to_ship' || orderMainStatus(o) === 'ready_to_ship') &&
          orderOperationalStage(o) === 'shipping_confirmation'
        );
      }),
    [selectedOrders],
  );

  const dispatchEligibleOrders = useMemo(
    () =>
      selectedOrders.filter(
        (o) =>
          o.status === 'ready_to_ship' ||
          o.linkedOutboundOrder?.status === 'ready_to_ship' ||
          o.linkedOutboundOrder?.status === 'packed',
      ),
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

  const handleBulkConfirm = async () => {
    const ids = waitingConfirmOrders.map((o) => o.id);
    if (!ids.length) return;
    setLoadingAction('confirm');
    try {
      const result = await OmsApi.confirmBulk(ids);
      setBulkResult({ title: isArabic ? 'نتائج تأكيد الطلبات' : 'Bulk Confirm Results', result });
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk confirm failed.');
    } finally {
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
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk approve failed.');
    } finally {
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
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk shipment cancellation failed.');
    } finally {
      setLoadingAction(null);
    }
  };

  const handleProcessConfirm = async (items: Parameters<typeof OutboundApi.bulkProcess>[0]) => {
    setLoadingAction('process');
    try {
      const result = await OutboundApi.bulkProcess(items);
      setProcessModalOpen(false);
      setBulkResult({ title: 'Bulk Process Results', result });
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk process failed.');
    } finally {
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
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk complete picking failed.');
    } finally {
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
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk complete packing failed.');
    } finally {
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
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk complete dispatch failed.');
    } finally {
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
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk delivered failed.');
    } finally {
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
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      void qc.invalidateQueries({ queryKey: ['oms-returns'] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Bulk return failed.');
    } finally {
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
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Recording the failed attempts failed.');
    } finally {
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
      const ids = selectedIds.size > 0 ? Array.from(selectedIds) : undefined;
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

  const navActions = (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {!isViewer && (
        <Button variant="secondary" size="md" onClick={() => setImportOpen(true)}>
          {isArabic ? 'استيراد' : 'Import'}
        </Button>
      )}
      {/* M1-06 (D-136 d): the API refuses exports to the fixed read-only roles. */}
      {!isFixedReadOnly && (
        <Button
          variant="secondary"
          size="md"
          loading={exporting}
          disabled={exporting}
          onClick={() => setExportOpen(true)}
        >
          {isArabic ? 'تصدير CSV' : 'Export CSV'}
        </Button>
      )}
      {!isViewer && (
        <Button
          variant="primary"
          size="md"
          onClick={() => navigate('/orders/oms/new')}
          className={FILTER_PRIMARY_BUTTON_CLASS}
        >
          {isArabic ? 'إنشاء طلب OMS' : 'Create OMS Order'}
        </Button>
      )}
    </div>
  );

  const columns: Column<OmsOrderListItem>[] = [
    {
      header: (
        <input
          type="checkbox"
          className="h-4 w-4 rounded border-border-strong text-brand focus:ring-brand"
          checked={allPageSelected}
          ref={(el) => {
            if (el) el.indeterminate = somePageSelected;
          }}
          aria-label={isArabic ? 'تحديد الكل في الصفحة' : 'Select all on page'}
          onChange={(e) => toggleAllPage(e.target.checked)}
          onClick={(e) => e.stopPropagation()}
        />
      ),
      width: '2.5rem',
      accessor: (row) => (
        <input
          type="checkbox"
          className="h-4 w-4 rounded border-border-strong text-brand focus:ring-brand"
          checked={selectedIds.has(row.id)}
          aria-label={`Select ${row.orderNumber}`}
          onChange={(e) => toggleOne(row.id, e.target.checked)}
          onClick={(e) => e.stopPropagation()}
        />
      ),
    },
    {
      header: isArabic ? 'رقم الطلب' : 'Order #',
      accessor: (row) => (
        <div className="flex flex-col gap-0.5">
          <span className="font-medium text-text-strong">{row.orderNumber}</span>
          <time
            className="text-xs tabular-nums text-text-muted"
            dateTime={row.createdAt}
          >
            {isArabic ? 'تاريخ الإنشاء: ' : 'Created: '}
            {new Date(row.createdAt).toLocaleString()}
          </time>
        </div>
      ),
    },
    {
      header: isArabic ? 'العميل' : 'Client',
      accessor: (row) => row.company?.name?.trim() || '—',
    },
    {
      header: isArabic ? 'الزبون' : 'Customer',
      accessor: (row) => row.recipientName?.trim() || '—',
    },
    {
      header: isArabic ? 'الهاتف' : 'Phone',
      accessor: (row) => row.recipientPhone?.trim() || '—',
    },
    {
      header: isArabic ? 'المدينة' : 'City',
      accessor: (row) => row.city?.trim() || '—',
    },
    {
      header: isArabic ? 'شركة الشحن' : 'Carrier',
      accessor: (row) => (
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
          {
            header: isArabic ? 'الإجمالي' : 'Total',
            accessor: (row: OmsOrderListItem) =>
              row.total ? `${row.total}${row.currency ? ` ${row.currency}` : ''}` : '—',
          },
        ]
      : []),
    {
      header: isArabic ? 'الحالة' : 'Status',
      accessor: (row) => (
        <OmsStatusBadge
          status={orderMainStatus(row)}
          isArabic={isArabic}
          needsInformation={row.needsInformation}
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
            header: isArabic ? 'سبب الإلغاء' : 'Cancellation reason',
            accessor: (row: OmsOrderListItem) => (
              <span className="block max-w-[240px] truncate text-sm" title={row.cancellationReason ?? ''} data-testid="cancellation-reason-cell">
                {row.status === 'cancelled' ? (row.cancellationReason ?? (isArabic ? 'السبب غير مسجّل' : 'Reason not recorded')) : '—'}
              </span>
            ),
          },
        ]
      : []),
    ...(shouldShowOmsStageColumn(appliedFilters.status)
      ? [
          {
            header: isArabic ? 'المرحلة' : 'Stage',
            accessor: (row: OmsOrderListItem) => {
              const stage = orderOperationalStage(row);
              if (!stage) return <span className="text-text-muted">—</span>;
              return <OmsStageBadge order={row} isArabic={isArabic} />;
            },
          },
        ]
      : []),
    {
      header: isArabic ? 'محتوى الشحنة' : 'Contents',
      accessor: (row) => {
        const items = row.contents ?? [];
        if (items.length === 0) return <span className="text-text-muted">—</span>;
        const full = items.map((c) => `${c.quantity ?? ''}× ${c.name ?? c.sku ?? ''}`).join('\n');
        const shown = items.slice(0, 2).map((c) => `${c.quantity ?? ''}× ${c.name ?? c.sku ?? ''}`);
        return (
          <span className="block max-w-[220px] text-sm" title={full}>
            {shown.join(', ')}
            {items.length > 2 ? ` +${items.length - 2}` : ''}
          </span>
        );
      },
    },
    {
      header: isArabic ? 'آخر حالة لدى الناقل' : 'Last carrier status',
      accessor: (row) => {
        const ev = row.lastCarrierEvent;
        if (!ev?.text) return <span className="text-text-muted">—</span>;
        const when = ev.at ? new Date(ev.at).toLocaleString() : '';
        return (
          <span className="block max-w-[240px] text-sm" title={`${ev.text}${ev.location ? ` · ${ev.location}` : ''}${when ? ` · ${when}` : ''}`}>
            <span className="block truncate">{ev.text}</span>
            {when ? <span className="block text-xs text-text-muted">{when}</span> : null}
          </span>
        );
      },
    },
    {
      header: isArabic ? 'الإجراءات' : 'Actions',
      accessor: (row) => {
        const outboundId = row.outboundOrderId ?? row.linkedOutboundOrder?.id;
        const outboundStatus = row.linkedOutboundOrder?.status;

        const actionItems: Array<{
          key: string;
          label: string;
          onClick: () => void;
          danger?: boolean;
        }> = [];

        // 1. Waiting for confirmation: Confirm & Cancel
        if (row.status === 'waiting_for_confirmation') {
          actionItems.push(
            {
              key: 'confirm',
              label: isArabic ? 'تأكيد الطلب' : 'Confirm',
              onClick: () => confirmSingleMut.mutate(row.id),
            },
            {
              key: 'cancel',
              label: isArabic ? 'إلغاء الطلب' : 'Cancel',
              danger: true,
              onClick: () => setSingleCancelOrder(row),
            },
          );
        }

        // 2. Confirmed waiting for admin approval: Approve (if not needsInfo) & Cancel
        if (
          row.status === 'confirmed_waiting_for_admin_approval' ||
          row.status === 'pending_approval' ||
          row.status === 'pending'
        ) {
          if (!row.needsInformation) {
            actionItems.push({
              key: 'approve',
              label: isArabic ? 'اعتماد الطلب' : 'Approve',
              onClick: () => approveSingleMut.mutate(row.id),
            });
          }
          actionItems.push({
            key: 'cancel',
            label: isArabic ? 'إلغاء الطلب' : 'Cancel',
            danger: true,
            onClick: () => setSingleCancelOrder(row),
          });
        }

        // 3. Processing: print worker instructions, then stage actions
        if (mapOmsCommercialDisplayStatus(row.status) === 'processing') {
          actionItems.push({
            key: 'instructionsPdf',
            label: isArabic ? 'تعليمات التنفيذ PDF' : 'Instructions PDF',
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
              label: isArabic ? 'إكمال مرحلة الالتقاط' : 'Mark Picking as Complete',
              onClick: () => completePickingSingleMut.mutate(outboundId),
            });
          } else if (outboundStatus === 'packing') {
            actionItems.push({
              key: 'completePacking',
              label: isArabic ? 'إكمال مرحلة التعبئة' : 'Mark Packing as Complete',
              onClick: () => completePackingSingleMut.mutate(outboundId),
            });
          } else if (
            outboundStatus === 'waiting_for_shipping_method' ||
            outboundStatus === 'waiting_for_shipping_details'
          ) {
            const hasShipmentSent = Boolean(
              row.trackingNumber?.trim() ||
              row.linkedOutboundOrder?.trackingNumber?.trim() ||
              row.linkedOutboundOrder?.hasCarrierShipment,
            );

            if (hasShipmentSent) {
              actionItems.push({
                key: 'confirmShippingComplete',
                label: isArabic ? 'تأكيد اكتمال الشحن' : 'Confirm Shipping Complete',
                onClick: () => completeShippingDetailsSingleMut.mutate(outboundId),
              });
            } else {
              actionItems.push({
                key: 'completeShipping',
                label: isArabic ? 'إكمال تفاصيل الشحن' : 'Complete Shipping Details',
                onClick: () => setSingleShippingOrder(row),
              });
            }
          }
        }

        // 4. Ready to ship: Mark Dispatch Complete
        if (row.status === 'ready_to_ship' && outboundId) {
          actionItems.push({
            key: 'completeDispatch',
            label: isArabic ? 'إكمال الإرسال والخروج للتسليم' : 'Mark Dispatch as Complete',
            onClick: () => completeDispatchSingleMut.mutate(outboundId),
          });
        }

        // 5. Out for delivery (legacy shipped / failed_delivery rows are Out for delivery too)
        if (canRecordFailedAttempt(row.status)) {
          actionItems.push(
            {
              key: 'markDelivered',
              label: isArabic ? 'تم التسليم بنجاح' : 'Mark as Delivered',
              onClick: () => markDeliveredSingleMut.mutate(row.id),
            },
            {
              key: 'recordFailedAttempt',
              label: isArabic ? 'تسجيل محاولة فاشلة' : 'Record failed attempt',
              danger: true,
              onClick: () => setFailedAttemptOrder(row),
            },
            {
              key: 'markReturned',
              label: isArabic ? 'مرتجع بانتظار الاستلام' : 'Return Pending Receipt',
              danger: true,
              onClick: () => markReturnedSingleMut.mutate(row.id),
            },
          );
        } else if (row.status === 'return_pending_receipt') {
          actionItems.push({
            key: 'confirmReceipt',
            label: isArabic ? 'تأكيد استلام المرتجع' : 'Confirm Return Receipt',
            onClick: () => setReceiptOrder(row),
          });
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
          actionItems.push({
            key: 'cancel',
            label: isArabic ? 'إلغاء الطلب' : 'Cancel',
            danger: true,
            onClick: () => setSingleCancelOrder(row),
          });
        }

        // Edit
        actionItems.push({
          key: 'edit',
          label: isArabic ? 'تعديل' : 'Edit',
          onClick: () => setEditOrderId(row.id),
        });

        // Waybill: only when the server says it can be printed now (M2-07).
        if (canPrintWaybill(row)) {
          actionItems.push({
            key: 'waybill',
            label: isArabic ? 'بوليصة الشحن (طباعة / PDF)' : 'Shipping Waybill (Print / PDF)',
            onClick: () => setWaybillOrderId(row.id),
          });
        }

        if (canArrangeReturn(row.status)) {
          actionItems.push({
            key: 'arrangeReturn',
            label: isArabic ? 'ترتيب مرتجع' : 'Arrange return',
            onClick: () => setArrangeReturnOrder(row),
          });
        }

        if (row.status === 'delivered' || row.status === 'completed') {
          actionItems.push({
            key: 'shippingFee',
            label: isArabic ? 'تحديد رسوم الشحن' : 'Specify shipping fee',
            onClick: () =>
              navigate(`/orders/oms/${row.id}`, { state: { openShippingFee: true } }),
          });
        }

        if (showPermanentDelete(row.status, user?.role)) {
          actionItems.push({
            key: 'delete',
            label: isArabic ? 'حذف نهائي' : 'Delete permanently',
            danger: true,
            onClick: () => setDeleteOrder(row),
          });
        }

        return (
          <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <RowActionsMenu ariaLabel="Open actions" items={actionItems} />
          </div>
        );
      },
    },
  ];

  return (
    <AdminListPageShell
      icon="fa-cart-shopping"
      title="OMS Orders"
      subtitle="Manage ecommerce and OMS fulfillment orders."
      isArabic={isArabic}
      navActions={navActions}
    >
      <AdvancedFilterSection
        advancedOpen={advancedOpen}
        onAdvancedOpenChange={setAdvancedOpen}
        activeCount={advancedActiveCount}
        summary={appliedSummary}
        isArabic={isArabic}
        loading={pagination.isFetching}
        applyDisabled={Boolean(draftRangeError)}
        onApply={onApplyFilters}
        onReset={onResetFilters}
        compact={
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative min-w-0 flex-1 sm:max-w-md">
              <i
                className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-xs text-text-faint"
                aria-hidden
              />
              <input
                value={draftFilters.orderSearch}
                onChange={(e) => setDraft({ orderSearch: e.target.value })}
                placeholder={
                  isArabic
                    ? 'بحث: رقم الطلب، العملاء، الزبائن، الهاتف…'
                    : 'Search orders, clients, customers, phone...'
                }
                aria-label={isArabic ? 'بحث سريع' : 'Quick search'}
                className={FILTER_COMPACT_SEARCH_CLASS}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setScanSearchOpen(true)}
              title={isArabic ? 'مسح QR بوليصة الشحن للبحث' : 'Scan Waybill QR to Search'}
              className="h-9 shrink-0 gap-1.5 border-brand-500/30 text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-950/40"
            >
              <i className="fa-solid fa-qrcode text-xs text-brand-600 dark:text-brand-400" aria-hidden="true" />
              <span>{isArabic ? 'مسح QR' : 'Scan QR'}</span>
            </Button>
          </div>
        }
      >
        <div className="min-w-0">
          <FilterFieldLabel>{isArabic ? 'رقم الطلب' : 'Order ID'}</FilterFieldLabel>
          <input
            value={draftFilters.orderId}
            onChange={(e) => setDraft({ orderId: e.target.value })}
            placeholder={isArabic ? 'رقم الطلب أو المرجع…' : 'Order # or reference…'}
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <FilterFieldLabel>{isArabic ? 'رقم طلب البداية' : 'Start Order No.'}</FilterFieldLabel>
          <input
            value={draftFilters.startOrderNo}
            onChange={(e) => setDraft({ startOrderNo: e.target.value })}
            placeholder="OMS-2026-03700"
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <FilterFieldLabel>{isArabic ? 'رقم طلب النهاية' : 'End Order No.'}</FilterFieldLabel>
          <input
            value={draftFilters.endOrderNo}
            onChange={(e) => setDraft({ endOrderNo: e.target.value })}
            placeholder="OMS-2026-03800"
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        {draftRangeError ? (
          <div className="col-span-full rounded-lg border border-status-error-border bg-status-error-bg p-2.5 text-xs font-medium text-status-error-fg flex items-center gap-2">
            <i className="fa-solid fa-circle-exclamation text-sm shrink-0" aria-hidden="true" />
            <span>{draftRangeError}</span>
          </div>
        ) : null}
        <div className="min-w-0">
          <Combobox
            label={isArabic ? 'العميل' : 'Client'}
            value={draftFilters.companyId}
            onChange={(value) => setDraft({ companyId: value })}
            options={clientOptions}
            placeholder={isArabic ? 'ابحث عن عميل…' : 'Search client…'}
          />
        </div>
        <div className="min-w-0">
          <FilterFieldLabel>{isArabic ? 'الزبون' : 'Customer'}</FilterFieldLabel>
          <input
            value={draftFilters.customer}
            onChange={(e) => setDraft({ customer: e.target.value })}
            placeholder={isArabic ? 'اسم الزبون…' : 'Customer name…'}
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <FilterFieldLabel>{isArabic ? 'الهاتف' : 'Phone'}</FilterFieldLabel>
          <input
            value={draftFilters.phone}
            onChange={(e) => setDraft({ phone: e.target.value })}
            placeholder={isArabic ? 'رقم الهاتف…' : 'Phone…'}
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <FilterFieldLabel>{isArabic ? 'المدينة' : 'City'}</FilterFieldLabel>
          <input
            value={draftFilters.city}
            onChange={(e) => setDraft({ city: e.target.value })}
            placeholder={isArabic ? 'المدينة…' : 'City…'}
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <FilterFieldLabel>{isArabic ? 'دافع الشحن' : 'Shipping payer'}</FilterFieldLabel>
          <select
            value={draftFilters.shippingPayer}
            onChange={(e) =>
              setDraft({
                shippingPayer: e.target.value as typeof draftFilters.shippingPayer,
              })
            }
            className={FILTER_FIELD_CONTROL_CLASS}
          >
            <option value="">{isArabic ? 'الكل' : 'All'}</option>
            <option value="sender">{isArabic ? 'إمداد تتحمل تكلفة الشحن' : 'Emdad Pays'}</option>
            <option value="receiver">{isArabic ? 'المستلم يتحمل تكلفة الشحن' : 'Recipient Pays'}</option>
          </select>
        </div>
        <div className="min-w-0">
          <FilterFieldLabel>{isArabic ? 'نوع التاريخ' : 'Date basis'}</FilterFieldLabel>
          <select
            value={draftFilters.dateMode}
            onChange={(e) => setDraft({ dateMode: e.target.value as OmsOrderDateMode })}
            aria-label={isArabic ? 'نوع التاريخ' : 'Date basis'}
            className={FILTER_FIELD_CONTROL_CLASS}
          >
            <option value="created">{isArabic ? 'تاريخ الإنشاء' : 'Creation date'}</option>
            <option value="closed">{isArabic ? 'تاريخ الإغلاق' : 'Closing date'}</option>
          </select>
        </div>
        <div className="min-w-0">
          <FilterFieldLabel>
            {draftFilters.dateMode === 'closed'
              ? isArabic
                ? 'تاريخ الإغلاق من'
                : 'Closed from'
              : isArabic
                ? 'تاريخ الإنشاء من'
                : 'Created from'}
          </FilterFieldLabel>
          <input
            type="date"
            value={draftFilters.createdFrom}
            onChange={(e) => setDraft({ createdFrom: e.target.value })}
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <FilterFieldLabel>
            {draftFilters.dateMode === 'closed'
              ? isArabic
                ? 'تاريخ الإغلاق إلى'
                : 'Closed to'
              : isArabic
                ? 'تاريخ الإنشاء إلى'
                : 'Created to'}
          </FilterFieldLabel>
          <input
            type="date"
            value={draftFilters.createdTo}
            onChange={(e) => setDraft({ createdTo: e.target.value })}
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <Combobox
            label={isArabic ? 'شركة الشحن' : 'Carrier'}
            value={draftFilters.carrier}
            onChange={(value) => setDraft({ carrier: value })}
            options={carrierOptions}
            placeholder={isArabic ? 'اختر شركة الشحن…' : 'Select carrier…'}
          />
        </div>
        <div className="min-w-0">
          <FilterFieldLabel>{isArabic ? 'الإجمالي / التكلفة' : 'Total / Cost'}</FilterFieldLabel>
          <div className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] gap-2">
            <select
              value={draftFilters.totalOp || 'gte'}
              onChange={(e) => setDraft({ totalOp: e.target.value as OmsTotalOperator })}
              aria-label={isArabic ? 'عامل الإجمالي' : 'Total operator'}
              className={FILTER_FIELD_CONTROL_CLASS}
            >
              {OMS_TOTAL_OPERATOR_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={0}
              step="0.01"
              inputMode="decimal"
              value={draftFilters.totalValue}
              onChange={(e) => setDraft({ totalValue: e.target.value })}
              placeholder="0"
              aria-label={isArabic ? 'قيمة الإجمالي' : 'Total value'}
              className={FILTER_FIELD_CONTROL_CLASS}
            />
          </div>
        </div>
      </AdvancedFilterSection>

      <OmsCancelledLiveShipmentsBanner isArabic={isArabic} />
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

      {/* M1-06 (D-136 d): status changes by QR are writes; hidden for the fixed read-only roles. */}
      {!isFixedReadOnly && (
      <div data-testid="oms-qr-status-actions" className="flex flex-wrap items-center gap-2 rounded-xl border border-border-subtle bg-surface px-3 py-2">
        {/* Owner (2026-12-07): no Confirm / Approve by QR. The waybill is printed only after the order is
            approved, so a waybill scan never meets an order waiting for confirmation or approval.
            Confirm and Approve stay as row and bulk actions. */}
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => setStatusScan('ready')}
          className="gap-1.5"
        >
          <i className="fa-solid fa-qrcode text-xs" aria-hidden="true" />
          <span>{isArabic ? 'جاهز للشحن بالـ QR' : 'Ready to ship by QR'}</span>
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={() => setStatusScan('handover')}
          className="gap-1.5"
        >
          <i className="fa-solid fa-qrcode text-xs" aria-hidden="true" />
          <span>{isArabic ? 'تسليم بالـ QR' : 'Handover by QR'}</span>
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={() => setStatusScan('delivered')}
          className="gap-1.5"
        >
          <i className="fa-solid fa-qrcode text-xs" aria-hidden="true" />
          <span>{isArabic ? 'تم التسليم بالـ QR' : 'Delivered by QR'}</span>
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => setStatusScan('failed')}
          className="gap-1.5 border-rose-300 text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/40"
        >
          <i className="fa-solid fa-qrcode text-xs" aria-hidden="true" />
          <span>{isArabic ? 'محاولة فاشلة بالـ QR' : 'Failed attempt by QR'}</span>
        </Button>
        <span className="text-xs text-text-muted">
          {isArabic
            ? 'اختر الإجراء ثم امسح بوليصة الطلب. يُسمح فقط بالانتقال التالي الصحيح للحالة الحالية.'
            : 'Choose an action, then scan the order waybill. Only the next valid transition for the current status is allowed.'}
        </span>
      </div>
      )}

      {/* ─── Selected Orders Bulk Quick Actions Toolbar (under status navbar) ─── */}
      {selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl bg-surface-sunken p-1.5 border border-border-subtle/70 shadow-xs animate-enter">
          <div className="flex items-center gap-2 px-2.5 py-1 text-sm font-medium text-text-strong">
            <span className="inline-flex h-5 min-w-[1.25rem] px-1.5 items-center justify-center rounded-full bg-primary text-white text-xs font-bold shadow-xs">
              {selectedIds.size}
            </span>
            <span className="whitespace-nowrap">
              {isArabic
                ? `تم تحديد ${selectedIds.size} طلب`
                : `${selectedIds.size} selected`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (selectedIds.size > 1000) {
                  toast.error(
                    isArabic
                      ? 'يمكن إنشاء مجموعة من حتى 1000 طلب في المرة الواحدة.'
                      : 'You can create a batch with up to 1000 orders at once.',
                  );
                  return;
                }
                setCreateBatchOpen(true);
              }}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-700 bg-white px-3.5 py-1.5 text-xs font-semibold text-emerald-800 shadow-xs"
            >
              <i className="fa-solid fa-layer-group text-[11px]" aria-hidden="true" />
              <span>{isArabic ? 'إنشاء مجموعة' : 'Create batch'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (selectedIds.size > 1000) {
                  toast.error(
                    isArabic
                      ? 'يمكن إضافة حتى 1000 طلب إلى مجموعة في المرة الواحدة.'
                      : 'You can add up to 1000 orders to a batch at once.',
                  );
                  return;
                }
                setAddToBatchOpen(true);
              }}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-700 bg-white px-3.5 py-1.5 text-xs font-semibold text-emerald-800 shadow-xs"
            >
              <i className="fa-solid fa-folder-plus text-[11px]" aria-hidden="true" />
              <span>{isArabic ? 'إضافة إلى مجموعة موجودة' : 'Add to existing batch'}</span>
            </button>
            {canEditShippingFee && (
              <button
                id="btn-edit-shipping-fee-bulk"
                type="button"
                onClick={() => setEditShippingFeeOpen(true)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-purple-600 hover:bg-purple-700 active:bg-purple-800 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs focus:outline-none focus:ring-2 focus:ring-purple-400/50 transition-all cursor-pointer"
              >
                <i className="fa-solid fa-dollar-sign text-[11px]" aria-hidden="true" />
                <span>{isArabic ? 'تعديل رسوم الشحن' : 'Edit Shipping Fee'}</span>
              </button>
            )}
            {SHOW_LEGACY_BULK_STAGE_ACTIONS && (
              <>
            {waitingConfirmOrders.length > 0 && (
              <button
                type="button"
                disabled={!!loadingAction}
                onClick={() => void handleBulkConfirm()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all shadow-xs bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
              >
                <i className="fa-solid fa-check-double text-[11px]" aria-hidden="true" />
                <span>
                  {isArabic
                    ? `تأكيد الكل (${waitingConfirmOrders.length})`
                    : `Confirm All (${waitingConfirmOrders.length})`}
                </span>
              </button>
            )}

            {waitingApprovalOrders.length > 0 && (
              <button
                type="button"
                disabled={!!loadingAction}
                onClick={() => void handleBulkApprove()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all shadow-xs bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
              >
                <i className="fa-solid fa-stamp text-[11px]" aria-hidden="true" />
                <span>
                  {isArabic
                    ? `اعتماد الكل (${waitingApprovalOrders.length})`
                    : `Approve All (${waitingApprovalOrders.length})`}
                </span>
              </button>
            )}

            {pickingEligibleOrders.length > 0 && (
              <button
                type="button"
                disabled={!!loadingAction}
                onClick={() => void handleBulkCompletePicking()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all shadow-xs bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
              >
                <i className="fa-solid fa-hand-holding-box text-[11px]" aria-hidden="true" />
                <span>
                  {isArabic
                    ? `إكمال الالتقاط (${pickingEligibleOrders.length})`
                    : `Complete Picking (${pickingEligibleOrders.length})`}
                </span>
              </button>
            )}

            {packingEligibleOrders.length > 0 && (
              <button
                type="button"
                disabled={!!loadingAction}
                onClick={() => void handleBulkCompletePacking()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all shadow-xs bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50"
              >
                <i className="fa-solid fa-box-open text-[11px]" aria-hidden="true" />
                <span>
                  {isArabic
                    ? `إكمال التعبئة (${packingEligibleOrders.length})`
                    : `Complete Packing (${packingEligibleOrders.length})`}
                </span>
              </button>
            )}

            {shippingDetailsEligibleOrders.length > 0 && (
              <button
                type="button"
                disabled={!!loadingAction}
                onClick={handleBulkShippingDetails}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-bold transition-all shadow-xs bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/60 dark:hover:bg-amber-900/60 border border-amber-300 dark:border-amber-700/80 text-amber-900 dark:text-amber-200 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <i className="fa-solid fa-truck-ramp-box text-[11px] text-amber-800 dark:text-amber-300" aria-hidden="true" />
                <span>
                  {isArabic
                    ? `تفاصيل الشحن (${shippingDetailsEligibleOrders.length})`
                    : `Shipping Details (${shippingDetailsEligibleOrders.length})`}
                </span>
              </button>
            )}

            {shippingConfirmEligibleOrders.length > 0 && (
              <button
                type="button"
                disabled={isBulkCompletingShipping || !!loadingAction}
                onClick={() => void handleBulkConfirmShippingComplete()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-bold transition-all shadow-xs bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
              >
                <i className="fa-solid fa-check-double text-[11px]" aria-hidden="true" />
                <span>
                  {isArabic
                    ? `تأكيد اكتمال الشحن (${shippingConfirmEligibleOrders.length})`
                    : `Confirm Shipping (${shippingConfirmEligibleOrders.length})`}
                </span>
              </button>
            )}

            {dispatchEligibleOrders.length > 0 && (
              <button
                type="button"
                disabled={!!loadingAction}
                onClick={() => void handleBulkCompleteDispatch()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all shadow-xs bg-violet-600 hover:bg-violet-700 text-white disabled:opacity-50"
              >
                <i className="fa-solid fa-truck-arrow-right text-[11px]" aria-hidden="true" />
                <span>
                  {isArabic
                    ? `إكمال الإرسال (${dispatchEligibleOrders.length})`
                    : `Complete Dispatch (${dispatchEligibleOrders.length})`}
                </span>
              </button>
            )}

            {deliveryEligibleOrders.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={!!loadingAction}
                  onClick={() => void handleBulkDelivered()}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all shadow-xs bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
                >
                  <i className="fa-solid fa-circle-check text-[11px]" aria-hidden="true" />
                  <span>
                    {isArabic
                      ? `تم التسليم (${deliveryEligibleOrders.length})`
                      : `Mark Delivered (${deliveryEligibleOrders.length})`}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={!!loadingAction}
                  onClick={() => setBulkFailedAttemptOpen(true)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all shadow-xs bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-50"
                >
                  <i className="fa-solid fa-triangle-exclamation text-[11px]" aria-hidden="true" />
                  <span>
                    {isArabic
                      ? `تسجيل محاولة فاشلة (${deliveryEligibleOrders.length})`
                      : `Record failed attempt (${deliveryEligibleOrders.length})`}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={!!loadingAction}
                  onClick={() => void handleBulkReturned()}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all shadow-xs bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50"
                >
                  <i className="fa-solid fa-rotate-left text-[11px]" aria-hidden="true" />
                  <span>
                    {isArabic
                      ? `مرتجع بانتظار الاستلام (${deliveryEligibleOrders.length})`
                      : `Return Pending Receipt (${deliveryEligibleOrders.length})`}
                  </span>
                </button>
              </>
            )}

            {pendingReceiptEligibleOrders.length > 0 && (
              <button
                type="button"
                disabled={!!loadingAction}
                onClick={() => void handleBulkConfirmReceipt()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all shadow-xs bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
              >
                <i className="fa-solid fa-box-open text-[11px]" aria-hidden="true" />
                <span>
                    {isArabic
                      ? `تأكيد استلام المرتجع (${pendingReceiptEligibleOrders.length})`
                      : `Confirm Return Receipt (${pendingReceiptEligibleOrders.length})`}
                </span>
              </button>
            )}

            {shippingConfirmEligibleOrders.length > 0 && (
              <button
                type="button"
                disabled={!!loadingAction}
                onClick={() => setBulkCancelShipmentsConfirmOpen(true)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all shadow-xs border border-rose-400 bg-white text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:bg-rose-950/20 dark:text-rose-300 dark:hover:bg-rose-950/40 disabled:opacity-50"
              >
                <i className="fa-solid fa-ban text-[11px]" aria-hidden="true" />
                <span>
                  {isArabic
                    ? `إلغاء الشحنات (${shippingConfirmEligibleOrders.length})`
                    : `Cancel Shipments (${shippingConfirmEligibleOrders.length})`}
                </span>
              </button>
            )}

            {cancellableSelectedOrders.length > 0 && (
              <button
                type="button"
                disabled={!!loadingAction}
                onClick={() => setBulkCancelConfirmOpen(true)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all shadow-xs border border-rose-300 text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/30 disabled:opacity-50"
              >
                <i className="fa-solid fa-ban text-[11px]" aria-hidden="true" />
                <span>
                  {isArabic
                    ? `إلغاء الكل (${cancellableSelectedOrders.length})`
                    : `Cancel All (${cancellableSelectedOrders.length})`}
                </span>
              </button>
            )}

            {instructionEligibleOrders.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={!!downloadingInstructions}
                  onClick={() => void handleDownloadInstructionBulk('pdf')}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all shadow-xs bg-slate-800 hover:bg-slate-900 text-white disabled:opacity-50"
                >
                  <i className="fa-solid fa-file-pdf text-[11px]" aria-hidden="true" />
                  <span>
                    {isArabic
                      ? `تنزيل تعليمات PDF (${instructionEligibleOrders.length})`
                      : `Download instructions PDF (${instructionEligibleOrders.length})`}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={!!downloadingInstructions}
                  onClick={() => void handleDownloadInstructionBulk('zip')}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all shadow-xs border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 disabled:opacity-50"
                >
                  <i className="fa-solid fa-file-zipper text-[11px]" aria-hidden="true" />
                  <span>
                    {isArabic
                      ? `تنزيل التعليمات ZIP (${instructionEligibleOrders.length})`
                      : `Download instructions ZIP (${instructionEligibleOrders.length})`}
                  </span>
                </button>
              </>
            )}

            {waybillEligibleOrders.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={exportingWaybills}
                  onClick={() => void handleWaybillsPdf('download')}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all shadow-xs bg-emerald-700 hover:bg-emerald-800 text-white disabled:opacity-50"
                >
                  <i className="fa-solid fa-file-pdf text-[11px]" aria-hidden="true" />
                  <span>
                    {isArabic
                      ? `تحميل البوالص (${waybillEligibleOrders.length})`
                      : `Download waybills (${waybillEligibleOrders.length})`}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={exportingWaybills}
                  onClick={() => void handleWaybillsPdf('print')}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all shadow-xs border border-emerald-700 bg-white text-emerald-800 disabled:opacity-50"
                >
                  <i className="fa-solid fa-print text-[11px]" aria-hidden="true" />
                  <span>{isArabic ? 'طباعة البوالص' : 'Print waybills'}</span>
                </button>
              </>
            )}

              </>
            )}

            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium text-text-muted hover:text-text-strong hover:bg-white/60 dark:hover:bg-surface-hover/60 transition-all"
            >
              <i className="fa-solid fa-xmark text-[11px]" aria-hidden="true" />
              <span>{isArabic ? 'إلغاء التحديد' : 'Clear selection'}</span>
            </button>
          </div>
        </div>
      )}

      {pagination.isError ? (
        <Card padding="md" className="mb-4 border-status-error-border bg-status-error-bg">
          <p className="text-sm text-status-error-fg">
            {(pagination.error as Error)?.message ||
              (isArabic ? 'تعذر تحميل الطلبات.' : 'Failed to load orders.')}
          </p>
        </Card>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2 text-xs text-text-muted">
        <label htmlFor="oms-orders-page-size" className="font-semibold">
          {isArabic ? 'عدد الصفوف في الصفحة' : 'Rows per page'}
        </label>
        <select
          id="oms-orders-page-size"
          value={pageSizeChoice}
          onChange={(e) => changePageSize(e.target.value)}
          className="h-8 rounded-lg border border-border-subtle bg-surface px-2 text-xs font-medium text-text-strong"
        >
          {PAGE_SIZE_PRESETS.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
          <option value="custom">{isArabic ? 'مخصص' : 'Custom'}</option>
        </select>
        {pageSizeChoice === 'custom' ? (
          <input
            type="number"
            min={1}
            max={MAX_PAGE_SIZE}
            inputMode="numeric"
            value={customPageSize}
            onChange={(e) => onCustomPageSizeChange(e.target.value)}
            placeholder={`1-${MAX_PAGE_SIZE}`}
            aria-label={isArabic ? 'عدد صفوف مخصص (1-1000)' : 'Custom rows per page (1-1000)'}
            className="h-8 w-24 rounded-lg border border-border-subtle bg-surface px-2 text-xs"
          />
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium text-text-strong">{isArabic ? 'تجميع حسب' : 'Group by'}</span>
        {Array.from({ length: groupDropdownCount(groupLevels) }).map((_, level) => (
          <select
            key={level}
            id={level === 0 ? 'oms-group-by' : undefined}
            data-testid={`oms-group-by-${level}`}
            aria-label={isArabic ? `مستوى التجميع ${level + 1}` : `Group level ${level + 1}`}
            className="rounded-lg border border-border bg-surface-panel px-2.5 py-1.5 text-sm"
            value={groupLevels[level] ?? 'none'}
            onChange={(e) => setGroupLevels((prev) => setGroupLevel(prev, level, e.target.value))}
          >
            <option value="none">{isArabic ? 'بدون' : 'None'}</option>
            {groupLevelOptions(groupLevels, level).map((k) => (
              <option key={k} value={k}>
                {isArabic ? OMS_GROUP_LABEL[k].ar : OMS_GROUP_LABEL[k].en}
              </option>
            ))}
          </select>
        ))}
        {groupLevels.length > 0 && pagination.serverPagination.total > OMS_GROUP_SORT_MAX ? (
          <span className="text-xs text-text-muted">
            {isArabic
              ? `أكثر من ${OMS_GROUP_SORT_MAX} طلب: التجميع على الصفحة المعروضة حالياً`
              : `Over ${OMS_GROUP_SORT_MAX} orders: grouping applies to the rows on this page`}
          </span>
        ) : null}
      </div>
      {scannedCodes.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-card px-3 py-2 text-sm">
          <span className="font-medium text-text-strong">
            {isArabic ? `الطلبات الممسوحة (${scannedCodes.length}):` : `Scanned (${scannedCodes.length}):`}
          </span>
          {scannedCodes.map((code) => (
            <span key={code} className="inline-flex items-center gap-1 rounded-full bg-surface-sunken px-2 py-0.5 font-mono text-xs">
              {code}
              <button
                type="button"
                aria-label={isArabic ? `إزالة ${code}` : `Remove ${code}`}
                className="text-text-muted hover:text-status-error-fg"
                onClick={() => {
                  const next = scannedCodes.filter((c) => c !== code);
                  setScannedCodes(next);
                  applyPatch({ orderSearch: next.join(', ') });
                }}
              >
                ×
              </button>
            </span>
          ))}
          <button
            type="button"
            className="ms-auto text-xs font-medium text-status-error-fg hover:underline"
            onClick={() => {
              setScannedCodes([]);
              applyPatch({ orderSearch: '' });
            }}
          >
            {isArabic ? 'مسح القائمة' : 'Clear list'}
          </button>
        </div>
      ) : null}
      <DataTable
        columns={
          // M1-06 (D-136 c): the fixed read-only roles get no row selection and no row actions (they write).
          isFixedReadOnly ? columns.filter((_, i) => i !== 0 && i !== columns.length - 1) : columns
        }
        rows={
          // The server sorts the whole list by the levels; above OMS_GROUP_SORT_MAX it does not, so the
          // page sorts its own rows.
          groupLevels.length === 0 || pagination.serverPagination.total <= OMS_GROUP_SORT_MAX
            ? pagination.rows
            : [...pagination.rows].sort((a, b) =>
                groupLevels
                  .map((k) => omsGroupLabel(a, k))
                  .join('\u001f')
                  .localeCompare(groupLevels.map((k) => omsGroupLabel(b, k)).join('\u001f')),
              )
        }
        groupBy={groupLevels.length === 0 ? undefined : (row) => groupLevels.map((k) => omsGroupLabel(row, k))}
        rowKey={(row) => row.id}
        serverPagination={pagination.serverPagination}
        loading={pagination.isInitialLoading}
        empty="No OMS orders match the filters."
        onRowClick={(row) => navigate(`/orders/oms/${row.id}`)}
      />

      {/* ─── Selected Orders Floating Bulk Action Bar (fixed bottom) ─── */}
      {selectedIds.size > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 rounded-2xl bg-surface-card/95 px-5 py-3 shadow-2xl border-2 border-primary/50 backdrop-blur-md animate-enter">
          <div className="flex items-center gap-2 text-sm font-bold text-text-strong">
            <span className="inline-flex h-6 min-w-[1.5rem] px-2 items-center justify-center rounded-full bg-primary text-white text-xs font-bold shadow-xs">
              {selectedIds.size}
            </span>
            <span className="whitespace-nowrap">
              {isArabic ? `تم تحديد ${selectedIds.size} طلب` : `${selectedIds.size} selected`}
            </span>
          </div>
          <div className="h-4 w-px bg-border-subtle" />
          {canEditShippingFee && (
            <button
              id="btn-edit-shipping-fee-floating"
              type="button"
              onClick={() => setEditShippingFeeOpen(true)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-purple-600 hover:bg-purple-700 active:bg-purple-800 px-4 py-2 text-xs font-bold text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-purple-400/50 transition-all cursor-pointer"
            >
              <i className="fa-solid fa-dollar-sign text-[11px]" aria-hidden="true" />
              <span>{isArabic ? 'تعديل رسوم الشحن' : 'Edit Shipping Fee'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="text-xs font-medium text-text-muted hover:text-text-strong px-2 py-1 cursor-pointer"
          >
            {isArabic ? 'إلغاء' : 'Clear'}
          </button>
        </div>
      )}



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
      <OmsCreateBatchModal
        open={createBatchOpen}
        selectedIds={Array.from(selectedIds)}
        loadedOrders={pagination.rows}
        isArabic={isArabic}
        onClose={() => setCreateBatchOpen(false)}
      />
      <OmsAddToBatchModal
        open={addToBatchOpen}
        selectedIds={Array.from(selectedIds)}
        isArabic={isArabic}
        onClose={() => setAddToBatchOpen(false)}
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
        open={shippingDetailsModalOpen}
        selectedOrders={shippingDetailsEligibleOrders}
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
          toast.success(isArabic ? `أُضيف إلى القائمة: ${code}` : `Added to the list: ${code}`);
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
    </AdminListPageShell>
  );
}
