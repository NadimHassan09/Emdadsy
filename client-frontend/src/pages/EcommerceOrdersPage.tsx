import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { moneyCell } from '../lib/client-order-money';
import { useMutation, useQuery, keepPreviousData } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';

import {
  Card,
  TableFooterPagination,
  Alert,
  Button,
  EmptyState,
  ListPageHeader,
  Skeleton,
  StatusBadge,
  countNonEmptyFilters,
  FILTER_FIELD_CONTROL_CLASS,
  normalizeStatusKey,
  statusMeta,
} from '@ds';
import {
  CHUNK_SIZE_STANDARD,
  useChunkedServerPagination,
} from '../hooks/useChunkedServerPagination';
import { useFilters } from '../hooks/useFilters';
import type { FilterChip } from '@ds5';
import { ClientListFilters, useApplyOnChange } from '../components/ClientListFilters';

import { StorePillTabs } from '../design-v2/StorePillTabs';
import { ClientOrderImportModal } from '../components/ClientOrderImportModal';
import { ClientOmsOrdersExportModal } from '../components/ClientOmsOrdersExportModal';
import { ClientOmsOrdersStatusNav } from '../components/ClientOmsOrdersStatusNav';
import { resolveOutForDeliveryFilter } from '../lib/client-oms-failed-attempt';
import { useClientOperationalAccess } from '../hooks/useClientOperationalAccess';
import {
  clientOmsCommercialStatusBadgeKey,
  clientOmsCommercialStatusLabel,
  mapClientOmsCommercialDisplayStatus,
} from '../lib/client-oms-commercial-status';
import {
  contentsSummary,
  latestMovementRelative,
  latestMovementText,
  latestMovementTime,
  latestMovementTone,
} from '../lib/client-order-columns';
import { isClientArabic } from '../lib/client-ui-language';
import { isProductionClientPortal } from '../lib/production-client-portal';
import {
  cancelClientOmsOrdersBulk,
  confirmClientOmsOrdersBulk,
  fetchClientOmsNavCounts,
  fetchClientOmsOrders,
  type ClientOmsOperationalStage,
  type ClientOmsOrderListItem,
  type ClientOmsOrderStatus,
  type ClientOmsTotalOp,
} from '../services/clientOmsOrdersService';
import {
  CLIENT_OMS_EXPORT_COLUMNS,
  downloadClientOrdersExport,
} from '../services/clientOrdersExport';

function labelText(label: string, isArabic: boolean): string {
  if (!isArabic) return label;
  const ar: Record<string, string> = {
    'Online orders': 'الطلبات الإلكترونية',
    'Orders from your store channels': 'طلبات من قنوات متجرك',
    'Create order': 'إنشاء طلب',
    Import: 'استيراد',
    'Confirm orders': 'تأكيد الطلبات',
    'Incomplete Order': 'طلب غير مكتمل',
    'Search order number...': 'ابحث برقم الطلب...',
    'All statuses': 'كل الحالات',
    'Order #': 'رقم الطلب',
    Status: 'الحالة',
    Recipient: 'المستلم',
    City: 'المدينة',
    Channel: 'القناة',
    Total: 'الإجمالي',
    COD: 'الدفع عند الاستلام',
    Created: 'تاريخ الإنشاء',
    Contents: 'محتوى الشحنة',
    'Latest movement': 'آخر حركة',
    'No online orders yet': 'لا توجد طلبات إلكترونية بعد',
    'Create an order from your store channel to track it here.':
      'أنشئ طلباً من قناة متجرك لتتبعه هنا.',
    'No online orders match the filters.': 'لا توجد طلبات إلكترونية مطابقة للفلاتر.',
    'Create first order': 'إنشاء أول طلب',
    'Could not load online orders': 'تعذر تحميل الطلبات الإلكترونية',
    Retry: 'إعادة المحاولة',
    'Select order': 'اختر الطلب',
    'Select all confirmable orders': 'تحديد كل الطلبات القابلة للتأكيد',
    'Only orders waiting for confirmation can be confirmed.':
      'يمكن تأكيد الطلبات في حالة بانتظار التأكيد فقط.',
    'Confirmed successfully.': 'تم التأكيد بنجاح.',
    'Some orders could not be confirmed.': 'تعذر تأكيد بعض الطلبات.',
    Cancel: 'إلغاء',
    Export: 'تصدير',
    'Export CSV': 'تصدير CSV',
    'Cancelled successfully.': 'تم الإلغاء بنجاح.',
    'Some orders could not be cancelled.': 'تعذر إلغاء بعض الطلبات.',
    'Select all on this page': 'تحديد الكل في هذه الصفحة',
    selected: 'محدد',
    Customer: 'الزبون',
    'Customer name…': 'اسم الزبون…',
    Phone: 'الهاتف',
    'Phone number…': 'رقم الهاتف…',
    'City…': 'المدينة…',
    'Start Order No.': 'رقم طلب البداية',
    'End Order No.': 'رقم طلب النهاية',
    'Total operator': 'مقارنة الإجمالي',
    'Total value': 'قيمة الإجمالي',
    'Operational stage': 'المرحلة التشغيلية',
    'All stages': 'كل المراحل',
    Picking: 'الالتقاط',
    Packing: 'التعبئة',
    'Shipping details': 'تفاصيل الشحن',
    'Shipping confirmation': 'تأكيد الشحن',
    'Created from': 'تاريخ الإنشاء من',
    'Created to': 'تاريخ الإنشاء إلى',
    'Closed from': 'تاريخ الإغلاق من',
    'Closed to': 'تاريخ الإغلاق إلى',
    'Shipped from': 'تاريخ الشحن من',
    'Shipped to': 'تاريخ الشحن إلى',
    'Date type': 'نوع التاريخ',
    'Creation date': 'تاريخ الإنشاء',
    'Closing date': 'تاريخ الإغلاق',
    'Shipping date': 'تاريخ الشحن',
    From: 'من',
    To: 'إلى',
    'Equals (=)': 'يساوي (=)',
    'Greater than (>)': 'أكبر من (>)',
    'At least (≥)': 'على الأقل (≥)',
    'Less than (<)': 'أقل من (<)',
    'At most (≤)': 'على الأكثر (≤)',
    'Start order number must not be after the end order number.':
      'رقم طلب البداية يجب ألا يكون بعد رقم النهاية.',
  };
  return ar[label] ?? label;
}

function isConfirmableOrder(row: ClientOmsOrderListItem): boolean {
  if (row.needsInformation) return false;
  const commercial = mapClientOmsCommercialDisplayStatus(row.status);
  return row.status === 'waiting_for_confirmation' || commercial === 'waiting_for_confirmation';
}

function isCancellableOrder(row: ClientOmsOrderListItem): boolean {
  const commercial = mapClientOmsCommercialDisplayStatus(row.status);
  // D-015 / D-097: the same stages as a single client cancel (before admin approval).
  return (
    row.status === 'waiting_for_confirmation' ||
    row.status === 'confirmed_waiting_for_admin_approval' ||
    row.status === 'pending_approval' ||
    commercial === 'waiting_for_confirmation'
  );
}

type EcommerceListFilters = {
  search: string;
  status: string;
  customer: string;
  phone: string;
  city: string;
  startOrderNo: string;
  endOrderNo: string;
  totalOp: string;
  totalValue: string;
  operationalStage: string;
  /** M1-01 (D-127): Out for delivery orders with at least one failed attempt. */
  failedAttempt: boolean;
  /** Owner 2026-12-13: which date From / To apply to (the admin's "Date type"). */
  dateMode: 'created' | 'closed' | 'shipped';
  createdFrom: string;
  createdTo: string;
};

const ECOMMERCE_LIST_FILTERS: EcommerceListFilters = {
  search: '',
  status: '',
  customer: '',
  phone: '',
  city: '',
  startOrderNo: '',
  endOrderNo: '',
  totalOp: 'eq',
  totalValue: '',
  operationalStage: '',
  failedAttempt: false,
  dateMode: 'created',
  createdFrom: '',
  createdTo: '',
};

const TOTAL_OP_OPTIONS: Array<{ value: ClientOmsTotalOp; label: string }> = [
  { value: 'eq', label: 'Equals (=)' },
  { value: 'gt', label: 'Greater than (>)' },
  { value: 'gte', label: 'At least (≥)' },
  { value: 'lt', label: 'Less than (<)' },
  { value: 'lte', label: 'At most (≤)' },
];

const STAGE_OPTIONS: Array<{ value: ClientOmsOperationalStage; label: string }> = [
  { value: 'picking', label: 'Picking' },
  { value: 'packing', label: 'Packing' },
  { value: 'shipping_details', label: 'Shipping details' },
  { value: 'shipping_confirmation', label: 'Shipping confirmation' },
];

function trimmed(value: string | undefined): string | undefined {
  const v = (value ?? '').trim();
  return v || undefined;
}

export function EcommerceOrdersPage(): ReactElement {
  const navigate = useNavigate();
  const {
    draftFilters: draftFiltersRaw,
    appliedFilters: appliedFiltersRaw,
    setDraft,
    applyFilters,
    applyPatch,
    resetFilters,
  } = useFilters<EcommerceListFilters>(ECOMMERCE_LIST_FILTERS);
  // Older cached filter entries only had search/status — fill missing keys.
  const draftFilters = useMemo<EcommerceListFilters>(
    () => ({ ...ECOMMERCE_LIST_FILTERS, ...draftFiltersRaw }),
    [draftFiltersRaw],
  );
  const appliedFilters = useMemo<EcommerceListFilters>(
    () => ({ ...ECOMMERCE_LIST_FILTERS, ...appliedFiltersRaw }),
    [appliedFiltersRaw],
  );
  const isArabic = isClientArabic();
  const t = (label: string) => labelText(label, isArabic);
  const billingAccess = useClientOperationalAccess(isArabic);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const hideImportUi = isProductionClientPortal();
  /** Selection / import / export / bulk APIs — Staging Client Portal only. */
  const allowBulkActions = !isProductionClientPortal();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);

  const draftRangeError = useMemo(() => {
    const start = draftFilters.startOrderNo.trim();
    const end = draftFilters.endOrderNo.trim();
    if (start && end && start.localeCompare(end, undefined, { numeric: true }) > 0) {
      return t('Start order number must not be after the end order number.');
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftFilters.startOrderNo, draftFilters.endOrderNo, isArabic]);

  useApplyOnChange(draftFilters, appliedFilters, applyFilters, Boolean(draftRangeError));

  const filterKey = useMemo(() => {
    const totalValue = trimmed(appliedFilters.totalValue);
    const outForDelivery = resolveOutForDeliveryFilter(appliedFilters.status, appliedFilters.failedAttempt);
    const createdFrom = trimmed(appliedFilters.createdFrom);
    const createdTo = trimmed(appliedFilters.createdTo);
    return {
      orderSearch: trimmed(appliedFilters.search),
      status: (outForDelivery.status || undefined) as ClientOmsOrderStatus | undefined,
      customer: trimmed(appliedFilters.customer),
      phone: trimmed(appliedFilters.phone),
      city: trimmed(appliedFilters.city),
      startOrderNo: trimmed(appliedFilters.startOrderNo),
      endOrderNo: trimmed(appliedFilters.endOrderNo),
      totalOp: totalValue ? ((appliedFilters.totalOp || 'eq') as ClientOmsTotalOp) : undefined,
      totalValue,
      operationalStage: (appliedFilters.operationalStage || undefined) as
        | ClientOmsOperationalStage
        | undefined,
      failedAttempt: outForDelivery.failedAttempt,
      createdFrom,
      createdTo,
      // Closing / shipping date only with a date: on its own the server would hide every other order.
      dateMode:
        appliedFilters.dateMode !== 'created' && (createdFrom || createdTo) ? appliedFilters.dateMode : undefined,
    };
  }, [appliedFilters]);

  /** Nav counts ignore status/stage so cards stay stable while switching status. */
  const navCountParams = useMemo(() => {
    const { status: _status, operationalStage: _stage, failedAttempt: _failed, ...rest } = filterKey;
    return rest;
  }, [filterKey]);

  const navCountsQuery = useQuery({ placeholderData: keepPreviousData,
    queryKey: ['client', 'ecommerce-orders', 'nav-counts', navCountParams],
    queryFn: () => fetchClientOmsNavCounts(navCountParams),
  });

  const pagination = useChunkedServerPagination<ClientOmsOrderListItem>({
    chunkSize: CHUNK_SIZE_STANDARD,
    filterKey,
    fetchChunk: (offset, limit) => fetchClientOmsOrders({ ...filterKey, offset, limit }),
    rtQueryKeyPrefix: ['client', 'ecommerce-orders'],
    chunkQueryKeyPrefix: 'client-ecommerce-orders-chunk',
  });

  const rows = pagination.rows as ClientOmsOrderListItem[];
  const pageIds = useMemo(() => rows.map((r) => r.id), [rows]);

  useEffect(() => {
    setSelectedIds(new Set());
    setBulkMessage(null);
    setBulkError(null);
  }, [JSON.stringify(filterKey), pagination.page]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedConfirmableIds = useMemo(
    () =>
      rows
        .filter((r) => selectedIds.has(r.id) && isConfirmableOrder(r))
        .map((r) => r.id),
    [rows, selectedIds],
  );
  const selectedCancellableIds = useMemo(
    () =>
      rows
        .filter((r) => selectedIds.has(r.id) && isCancellableOrder(r))
        .map((r) => r.id),
    [rows, selectedIds],
  );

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

  const confirmBulkMut = useMutation({
    mutationFn: () => confirmClientOmsOrdersBulk(selectedConfirmableIds),
    onSuccess: (result) => {
      setSelectedIds(new Set());
      void pagination.refetch();
      void navCountsQuery.refetch();
      if (result.failed > 0) {
        const first = result.failures[0];
        setBulkError(
          `${t('Some orders could not be confirmed.')} ${
            first
              ? `${first.orderNumber ?? first.id}: ${first.error}`
              : `(${result.failed}/${result.requested})`
          }`,
        );
        setBulkMessage(
          result.confirmed > 0
            ? `${t('Confirmed successfully.')} ${result.confirmed}/${result.requested}`
            : null,
        );
      } else {
        setBulkError(null);
        setBulkMessage(
          `${t('Confirmed successfully.')} ${result.confirmed}/${result.requested}`,
        );
      }
    },
    onError: (err: Error) => {
      setBulkMessage(null);
      setBulkError(err.message);
    },
  });

  const cancelBulkMut = useMutation({
    mutationFn: () => cancelClientOmsOrdersBulk(selectedCancellableIds),
    onSuccess: (result) => {
      setSelectedIds(new Set());
      void pagination.refetch();
      void navCountsQuery.refetch();
      if (result.failed > 0) {
        const first = result.failures[0];
        setBulkError(
          `${t('Some orders could not be cancelled.')} ${
            first
              ? `${first.orderNumber ?? first.id}: ${first.error}`
              : `(${result.failed}/${result.requested})`
          }`,
        );
        setBulkMessage(
          result.cancelled > 0
            ? `${t('Cancelled successfully.')} ${result.cancelled}/${result.requested}`
            : null,
        );
      } else {
        setBulkError(null);
        setBulkMessage(
          `${t('Cancelled successfully.')} ${result.cancelled}/${result.requested}`,
        );
      }
    },
    onError: (err: Error) => {
      setBulkMessage(null);
      setBulkError(err.message);
    },
  });

  const onExportSubmit = async (payload: { columnIds: string[]; arabicHeaders: boolean; format?: 'xlsx' | 'csv' }) => {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    try {
      const ids = selectedIds.size > 0 ? Array.from(selectedIds) : undefined;
      // M1-01 (D-127): the export follows the "With a failed attempt" sub-filter; sent only when on.
      const { failedAttempt, ...rest } = filterKey;
      const exportFilters = failedAttempt ? { ...rest, failedAttempt: true } : rest;
      await downloadClientOrdersExport('oms', {
        ...payload,
        ids,
        ...(ids ? {} : exportFilters),
      });
      setExportOpen(false);
      setBulkMessage(null);
      setBulkError(null);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  const hasActiveFilters = countNonEmptyFilters(appliedFilters, [
    'search',
    'status',
    'customer',
    'phone',
    'city',
    'startOrderNo',
    'endOrderNo',
    'totalValue',
    'operationalStage',
    'createdFrom',
    'createdTo',
  ]) > 0;

  const filterChips: FilterChip[] = (
    [
      ['search', 'Order #'],
      ['startOrderNo', 'Start Order No.'],
      ['endOrderNo', 'End Order No.'],
      ['customer', 'Customer'],
      ['phone', 'Phone'],
      ['city', 'City'],
      ['totalValue', 'Total value'],
      ['operationalStage', 'Operational stage'],
      ['createdFrom', 'Created from'],
      ['createdTo', 'Created to'],
    ] as const
  )
    .filter(([key]) => String(appliedFilters[key] ?? '').trim())
    .map(([key, label]) => {
      const raw = String(appliedFilters[key]).trim();
      const stage = key === 'operationalStage' ? STAGE_OPTIONS.find((o) => o.value === raw) : undefined;
      const op =
        key === 'totalValue' ? TOTAL_OP_OPTIONS.find((o) => o.value === appliedFilters.totalOp) : undefined;
      const dateType = { created: 'Created', closed: 'Closed', shipped: 'Shipped' }[appliedFilters.dateMode];
      const dateLabel =
        key === 'createdFrom' ? `${dateType} from` : key === 'createdTo' ? `${dateType} to` : label;
      return {
        key,
        label: t(dateLabel),
        value: stage ? t(stage.label) : op ? `${t(op.label)} ${raw}` : raw,
        onRemove: () => applyPatch({ [key]: '' }),
      };
    });

  const createButton = (
    <div className="flex flex-wrap items-center gap-2">
      {allowBulkActions ? (
        <Button
          variant="secondary"
          size="md"
          disabled={exporting}
          onClick={() => {
            setExportError(null);
            setExportOpen(true);
          }}
          startIcon={<i className="fa-solid fa-file-export text-xs" aria-hidden="true" />}
        >
          {t('Export')}
        </Button>
      ) : null}
      {!hideImportUi ? (
        <Button
          variant="secondary"
          size="md"
          disabled={!billingAccess.operationalAllowed}
          title={billingAccess.operationalAllowed ? undefined : billingAccess.actionBlockedReason}
          onClick={() => setImportOpen(true)}
          startIcon={<i className="fa-solid fa-file-import text-xs" aria-hidden="true" />}
        >
          {t('Import')}
        </Button>
      ) : null}
      <Button
        variant="primary"
        size="md"
        disabled={!billingAccess.operationalAllowed}
        title={billingAccess.operationalAllowed ? undefined : billingAccess.actionBlockedReason}
        onClick={() => navigate('/ecommerce-orders/new')}
        startIcon={<i className="fa-solid fa-plus text-xs" aria-hidden="true" />}
      >
        {t('Create order')}
      </Button>
    </div>
  );

  return (
    <div className="space-y-5 animate-enter">
      <ListPageHeader
        icon="fa-cart-shopping"
        title={t('Online orders')}
        subtitle={t('Orders from your store channels')}
        actions={createButton}
      />

      {!hideImportUi ? (
        <ClientOrderImportModal
          kind="oms"
          open={importOpen}
          onClose={() => setImportOpen(false)}
          onImported={() => pagination.refetch()}
          disabled={!billingAccess.operationalAllowed}
          disabledReason={billingAccess.actionBlockedReason}
        />
      ) : null}

      {allowBulkActions ? (
        <ClientOmsOrdersExportModal
          open={exportOpen}
          onClose={() => {
            if (!exporting) setExportOpen(false);
          }}
          columns={CLIENT_OMS_EXPORT_COLUMNS}
          exporting={exporting}
          onExport={(payload) => void onExportSubmit(payload)}
          isArabic={isArabic}
          errorMessage={exportError}
        />
      ) : null}

      <StorePillTabs isArabic={isArabic} />

      {pagination.isError ? (
        <Alert variant="error" title={t('Could not load online orders')}>
          <Alert.Action variant="error" onClick={() => pagination.refetch()}>
            {t('Retry')}
          </Alert.Action>
        </Alert>
      ) : null}

      {bulkError ? <Alert variant="error">{bulkError}</Alert> : null}
      {bulkMessage ? <Alert variant="success">{bulkMessage}</Alert> : null}

      <ClientListFilters
        isArabic={isArabic}
        search={{
          value: draftFilters.search,
          onChange: (search) => setDraft({ search }),
          placeholder: t('Search order number...'),
          label: t('Order #'),
        }}
        chips={filterChips}
        moreCount={filterChips.filter((chip) => chip.key !== 'search').length}
        onReset={resetFilters}
      >
        <div className="min-w-0">
          <label className="mb-1 block text-xs font-semibold text-text-muted">{t('Start Order No.')}</label>
          <input
            value={draftFilters.startOrderNo}
            onChange={(e) => setDraft({ startOrderNo: e.target.value })}
            placeholder="OMS-2026-03700"
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <label className="mb-1 block text-xs font-semibold text-text-muted">{t('End Order No.')}</label>
          <input
            value={draftFilters.endOrderNo}
            onChange={(e) => setDraft({ endOrderNo: e.target.value })}
            placeholder="OMS-2026-03800"
            className={FILTER_FIELD_CONTROL_CLASS}
          />
          {draftRangeError ? (
            <p className="mt-1 text-xs text-status-error-fg">{draftRangeError}</p>
          ) : null}
        </div>
        <div className="min-w-0">
          <label className="mb-1 block text-xs font-semibold text-text-muted">{t('Customer')}</label>
          <input
            value={draftFilters.customer}
            onChange={(e) => setDraft({ customer: e.target.value })}
            placeholder={t('Customer name…')}
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <label className="mb-1 block text-xs font-semibold text-text-muted">{t('Phone')}</label>
          <input
            value={draftFilters.phone}
            onChange={(e) => setDraft({ phone: e.target.value })}
            placeholder={t('Phone number…')}
            inputMode="tel"
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <label className="mb-1 block text-xs font-semibold text-text-muted">{t('City')}</label>
          <input
            value={draftFilters.city}
            onChange={(e) => setDraft({ city: e.target.value })}
            placeholder={t('City…')}
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <label className="mb-1 block text-xs font-semibold text-text-muted">{t('Total value')}</label>
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2">
            <select
              value={draftFilters.totalOp}
              onChange={(e) => setDraft({ totalOp: e.target.value })}
              aria-label={t('Total operator')}
              className={FILTER_FIELD_CONTROL_CLASS}
            >
              {TOTAL_OP_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {t(opt.label)}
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
              aria-label={t('Total value')}
              className={FILTER_FIELD_CONTROL_CLASS}
            />
          </div>
        </div>
        <div className="min-w-0">
          <label className="mb-1 block text-xs font-semibold text-text-muted">{t('Operational stage')}</label>
          <select
            value={draftFilters.operationalStage}
            onChange={(e) => setDraft({ operationalStage: e.target.value })}
            className={FILTER_FIELD_CONTROL_CLASS}
          >
            <option value="">{t('All stages')}</option>
            {STAGE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(opt.label)}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="client-orders-date-mode" className="mb-1 block text-xs font-semibold text-text-muted">
            {t('Date type')}
          </label>
          <select
            id="client-orders-date-mode"
            value={draftFilters.dateMode}
            onChange={(e) => setDraft({ dateMode: e.target.value as EcommerceListFilters['dateMode'] })}
            className={FILTER_FIELD_CONTROL_CLASS}
          >
            <option value="created">{t('Creation date')}</option>
            <option value="shipped">{t('Shipping date')}</option>
            <option value="closed">{t('Closing date')}</option>
          </select>
        </div>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2">
          <div className="min-w-0">
            <label htmlFor="client-orders-date-from" className="mb-1 block text-xs font-semibold text-text-muted">{t('From')}</label>
            <input
              id="client-orders-date-from"
              type="date"
              value={draftFilters.createdFrom}
              onChange={(e) => setDraft({ createdFrom: e.target.value })}
              className={FILTER_FIELD_CONTROL_CLASS}
            />
          </div>
          <div className="min-w-0">
            <label htmlFor="client-orders-date-to" className="mb-1 block text-xs font-semibold text-text-muted">{t('To')}</label>
            <input
              id="client-orders-date-to"
              type="date"
              value={draftFilters.createdTo}
              onChange={(e) => setDraft({ createdTo: e.target.value })}
              className={FILTER_FIELD_CONTROL_CLASS}
            />
          </div>
        </div>
      </ClientListFilters>

      <ClientOmsOrdersStatusNav
        isArabic={isArabic}
        status={filterKey.status ?? ''}
        counts={navCountsQuery.data}
        failedAttempt={filterKey.failedAttempt === true}
        onFailedAttemptChange={(failedAttempt) => applyPatch({ failedAttempt })}
        onStatusChange={(status) => applyPatch({ status, failedAttempt: false })}
      />

      <Card padding="none" className="overflow-hidden">
        {pagination.isInitialLoading ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface-card-muted text-xs text-text-muted font-medium">
                <tr>
                  {allowBulkActions ? <th className="w-10 px-3 py-3" /> : null}
                  <th className="px-5 py-3 text-start">{t('Order #')}</th>
                  <th className="px-5 py-3 text-start">{t('Status')}</th>
                  <th className="px-5 py-3 text-start">{t('Recipient')}</th>
                  <th className="px-5 py-3 text-start">{t('City')}</th>
                  <th className="px-5 py-3 text-start">{t('Contents')}</th>
                  <th className="px-5 py-3 text-start">{t('Latest movement')}</th>
                  <th className="px-5 py-3 text-start">{t('COD')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {Array.from({ length: 6 }).map((_, rowIdx) => (
                  <tr key={`sk-${rowIdx}`}>
                    {Array.from({ length: allowBulkActions ? 8 : 7 }).map((__, colIdx) => (
                      <td key={colIdx} className="px-5 py-3.5">
                        <Skeleton height={14} width={colIdx === 0 ? '70%' : '55%'} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : pagination.rows.length === 0 ? (
          <EmptyState
            icon={<i className="fa-solid fa-cart-shopping text-2xl" aria-hidden="true" />}
            title={
              hasActiveFilters ? t('No online orders match the filters.') : t('No online orders yet')
            }
            description={
              hasActiveFilters
                ? undefined
                : t('Create an order from your store channel to track it here.')
            }
            action={
              !hasActiveFilters && billingAccess.operationalAllowed ? (
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => navigate('/ecommerce-orders/new')}
                  startIcon={<i className="fa-solid fa-plus text-xs" aria-hidden="true" />}
                >
                  {t('Create first order')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            {allowBulkActions && selectedIds.size > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-surface-card-muted/60 px-4 py-3">
                <p className="text-sm text-text-muted">
                  {isArabic
                    ? `${selectedIds.size} طلب محدد`
                    : `${selectedIds.size} selected`}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="md"
                    disabled={exporting}
                    onClick={() => {
                      setExportError(null);
                      setExportOpen(true);
                    }}
                    startIcon={<i className="fa-solid fa-file-export text-xs" aria-hidden="true" />}
                  >
                    {t('Export')}
                  </Button>
                  <Button
                    variant="secondary"
                    size="md"
                    disabled={
                      !billingAccess.operationalAllowed ||
                      cancelBulkMut.isPending ||
                      confirmBulkMut.isPending ||
                      selectedCancellableIds.length === 0
                    }
                    title={
                      selectedCancellableIds.length === 0
                        ? t('Only orders waiting for confirmation can be confirmed.')
                        : billingAccess.operationalAllowed
                          ? undefined
                          : billingAccess.actionBlockedReason
                    }
                    loading={cancelBulkMut.isPending}
                    onClick={() => {
                      // FIN-0187: "Are you sure?" before a client bulk cancel.
                      if (!window.confirm(isArabic ? 'هل أنت متأكد من إلغاء الطلبات المحددة؟' : 'Are you sure you want to cancel the selected orders?')) return;
                      cancelBulkMut.mutate();
                    }}
                    startIcon={<i className="fa-solid fa-xmark text-xs" aria-hidden="true" />}
                  >
                    {t('Cancel')}
                  </Button>
                  <Button
                    variant="primary"
                    size="md"
                    disabled={
                      !billingAccess.operationalAllowed ||
                      confirmBulkMut.isPending ||
                      cancelBulkMut.isPending ||
                      selectedConfirmableIds.length === 0
                    }
                    title={
                      selectedConfirmableIds.length === 0
                        ? t('Only orders waiting for confirmation can be confirmed.')
                        : billingAccess.operationalAllowed
                          ? undefined
                          : billingAccess.actionBlockedReason
                    }
                    loading={confirmBulkMut.isPending}
                    onClick={() => {
                      // FIN-0192: "Are you sure?" before the client confirms the selected orders.
                      if (!window.confirm(isArabic ? 'هل أنت متأكد من تأكيد الطلبات المحددة؟' : 'Are you sure you want to confirm the selected orders?')) return;
                      confirmBulkMut.mutate();
                    }}
                    startIcon={<i className="fa-solid fa-check text-xs" aria-hidden="true" />}
                  >
                    {t('Confirm orders')}
                  </Button>
                </div>
              </div>
            ) : null}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-surface-card-muted text-xs text-text-muted font-medium">
                  <tr>
                    {allowBulkActions ? (
                      <th className="w-10 px-3 py-3 text-start">
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-border-strong text-brand-600 focus:ring-brand-500 disabled:opacity-40"
                          checked={allPageSelected}
                          ref={(el) => {
                            if (el) el.indeterminate = somePageSelected;
                          }}
                          disabled={
                            pageIds.length === 0 ||
                            confirmBulkMut.isPending ||
                            cancelBulkMut.isPending
                          }
                          title={t('Select all on this page')}
                          aria-label={t('Select all on this page')}
                          onChange={(e) => toggleAllPage(e.target.checked)}
                        />
                      </th>
                    ) : null}
                    <th className="px-5 py-3 text-start">{t('Order #')}</th>
                    <th className="px-5 py-3 text-start">{t('Status')}</th>
                    <th className="px-5 py-3 text-start">{t('Recipient')}</th>
                    <th className="px-5 py-3 text-start">{t('City')}</th>
                    <th className="px-5 py-3 text-start">{t('Contents')}</th>
                    <th className="px-5 py-3 text-start">{t('Latest movement')}</th>
                    <th className="px-5 py-3 text-start">{t('COD')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {rows.map((row) => {
                    const checked = selectedIds.has(row.id);
                    const summary = contentsSummary(row.contents, isArabic);
                    const contents = summary.full;
                    const movement = latestMovementText(row.latestMovement, isArabic);
                    const movementAt = latestMovementTime(row.latestMovement, isArabic);
                    const movementAgo = latestMovementRelative(row.latestMovement, isArabic);
                    const movementDot = (
                      statusMeta[normalizeStatusKey(latestMovementTone(row.latestMovement))] ??
                      statusMeta.draft
                    ).dot;
                    return (
                      <tr
                        key={row.id}
                        onClick={() => navigate(`/ecommerce-orders/${row.id}`)}
                        className="hover:bg-surface-hover transition-colors cursor-pointer"
                      >
                        {allowBulkActions ? (
                          <td
                            className="w-10 px-3 py-3.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              className="h-4 w-4 rounded border-border-strong text-brand-600 focus:ring-brand-500 disabled:opacity-40"
                              checked={checked}
                              disabled={confirmBulkMut.isPending || cancelBulkMut.isPending}
                              title={t('Select order')}
                              aria-label={`${t('Select order')} ${row.orderNumber || row.id}`}
                              onChange={(e) => toggleOne(row.id, e.target.checked)}
                            />
                          </td>
                        ) : null}
                        <td className="px-5 py-3.5 font-semibold text-text-strong font-mono">
                          <div className="flex flex-col gap-0.5">
                            <span>{row.orderNumber || '—'}</span>
                            <time className="text-xs font-normal text-text-muted" dateTime={row.createdAt}>
                              {new Date(row.createdAt).toLocaleString()}
                            </time>
                          </div>
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge
                              status={clientOmsCommercialStatusBadgeKey(row.status)}
                              isArabic={isArabic}
                            >
                              {clientOmsCommercialStatusLabel(row.status, isArabic)}
                            </StatusBadge>
                            {row.needsInformation ? (
                              <StatusBadge status="failed delivery" isArabic={isArabic}>
                                {t('Incomplete Order')}
                              </StatusBadge>
                            ) : null}
                            {row.needsFollowUp ? (
                              <StatusBadge status="failed delivery" isArabic={isArabic}>
                                <span data-testid="needs-follow-up">{isArabic ? 'يحتاج متابعة' : 'Needs follow-up'}</span>
                              </StatusBadge>
                            ) : null}
                            {row.partiallyDelivered ? (
                              <StatusBadge status="pending" isArabic={isArabic}>
                                {isArabic ? 'سُلّم جزئياً' : 'Partially delivered'}
                              </StatusBadge>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-5 py-3.5 text-text-body">{row.recipientName || '—'}</td>
                        <td className="px-5 py-3.5 text-text-body">{row.city?.trim() || '—'}</td>
                        <td className="max-w-xs px-5 py-3.5" title={contents}>
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-text-body" dir="auto">{summary.first}</span>
                            {summary.firstQty ? (
                              <span className="shrink-0 text-xs tabular-nums text-text-muted">
                                ×{summary.firstQty}
                              </span>
                            ) : null}
                            {summary.more > 0 ? (
                              <span className="shrink-0 rounded-full border border-status-neutral-border bg-status-neutral-bg px-1.5 text-xs font-semibold tabular-nums text-status-neutral-fg">
                                +{summary.more}
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="max-w-xs px-5 py-3.5">
                          <div className="flex min-w-0 items-start gap-2">
                            {row.latestMovement ? (
                              <span
                                className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${movementDot}`}
                                aria-hidden="true"
                              />
                            ) : null}
                            <div className="flex min-w-0 flex-col gap-0.5">
                              <span className="truncate text-text-body" dir="auto" title={movement}>
                                {movement}
                              </span>
                              {movementAgo ? (
                                <time
                                  className="text-xs tabular-nums text-text-muted"
                                  dateTime={row.latestMovement?.at ?? undefined}
                                  title={movementAt}
                                >
                                  {movementAgo}
                                </time>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 font-medium text-text-strong tabular-nums" data-testid="client-order-cod">
                          <bdi>{moneyCell(row.codAmount, row.currency || 'USD', isArabic)}</bdi>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TableFooterPagination pagination={pagination.serverPagination} isArabic={isArabic} />
          </>
        )}
      </Card>
    </div>
  );
}
