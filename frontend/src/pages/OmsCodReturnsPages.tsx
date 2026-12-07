import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import {
  Badge,
  AdvancedFilterSection,
  countNonEmptyFilters,
  Alert,
  StatusCardNav,
  STATUS_CARD_TONES,
  type StatusCardItem,
} from '@ds';
import type { Tone } from '@ds';
import { useAuth } from '../auth/AuthContext';
import { isFixedReadOnlyRole } from '../lib/rbac';
import { getReturnStatusOptions, getReturnStatusDisplay, RETURN_STATUS_TONE } from '../lib/oms-return-status';
import { CompaniesApi } from '../api/companies';
import { COD_STATUS_LABELS, type CodRecord, type CodRecordStatus, type OmsReturn } from '../api/oms';
import { CodApi, OmsReturnsApi } from '../api/oms';
import { AdminListPageShell } from '../components/AdminListPageShell';
import { Button } from '../components/Button';
import { Combobox } from '../components/Combobox';
import { Modal } from '../components/Modal';
import { QK } from '../constants/query-keys';
import { companyFilterComboboxOptions } from '../lib/company-filter-options';
import { buildCodListParams } from '../lib/oms-cod-list-params';
import { exportCaption, withExportSelection } from '../lib/export-selection';
import { ConfirmReturnByScanModal } from '../components/ConfirmReturnByScanModal';
import { CreateOmsReturnModal } from '../components/oms/CreateOmsReturnModal';
import { ExpressReturnModal } from '../components/oms/ExpressReturnModal';
import { ScanThenReview } from '../components/scanner/ScanThenReview';
import { COD_SCAN_STATUSES, codReviewApply, codReviewLookup, codStatusLabel } from '../lib/oms-cod-scan-review';
import {
  availableConfirmationText,
  hasFinanceLevel,
  isStaffCodStatus,
  needsAvailableConfirmation,
} from '../lib/finance-access';
import { Column, DataTable } from '../components/DataTable';
import { useToast } from '../components/ToastProvider';
import {
  CHUNK_SIZE_STANDARD,
  useChunkedServerPagination,
} from '../hooks/useChunkedServerPagination';
import { useFilters } from '../hooks/useFilters';
import { useCachedState } from '../hooks/useCachedState';
import {
  FILTER_COMPACT_SEARCH_CLASS,
  FILTER_COMPACT_SELECT_CLASS,
  FILTER_FIELD_CONTROL_CLASS,
  FILTER_FIELD_LABEL_CLASS,
  FILTER_FIELD_LABEL_GAP_CLASS,
} from '../components/filter-panel-styles';

function codStatusScanCopy(
  status: CodRecordStatus | null,
  isArabic: boolean,
): { title: string; hint: string; button: string; label: string } {
  if (!status) {
    return { title: '', hint: '', button: '', label: '' };
  }
  const label = codStatusLabel(status, isArabic);
  return {
    title: isArabic ? `${label} بالـ QR` : `${label} by QR`,
    hint: isArabic
      ? `امسح QR البوالص واحدة تلو الأخرى. لا يتغير شيء حتى تراجع القائمة وتضغط «تطبيق»؛ الطلبات التي حالتها «${label}» مسبقاً لن تتغير.`
      : `Scan the waybill QRs one after another. Nothing changes until you check the list and press Apply; orders already “${label}” stay as they are.`,
    button: isArabic ? `${label} بالـ QR` : `${label} by QR`,
    label,
  };
}

function useIsArabic(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.localStorage.getItem('wms-ui-language') === 'AR' ||
    document.documentElement.dir === 'rtl'
  );
}

function fmtMoney(value: string | null | undefined, currency?: string | null): string {
  if (!value) return '—';
  return `${value}${currency ? ` ${currency}` : ''}`;
}

const COD_RECORD_STATUS_OPTIONS: { value: CodRecordStatus; label: string }[] = [
  { value: 'pending', label: 'Pending' },
  { value: 'available', label: 'Available' },
  { value: 'paid_out', label: COD_STATUS_LABELS.paid_out.en },
  { value: 'returned', label: 'Returned' },
  { value: 'invalidated', label: COD_STATUS_LABELS.invalidated.en },
  { value: 'settled', label: 'Settled' },
];

/** FIN-0043: the only statuses staff can choose (single, bulk, scan). */
const STAFF_COD_STATUS_OPTIONS = COD_RECORD_STATUS_OPTIONS.filter((o) => isStaffCodStatus(o.value));

const COD_STATUS_FILTER_OPTIONS = [
  { value: '', label: 'All statuses' },
  ...COD_RECORD_STATUS_OPTIONS,
];

const COD_STATUS_TONE: Record<CodRecordStatus, Tone> = {
  pending: 'warning',
  available: 'brand',
  paid_out: 'success',
  returned: 'danger',
  invalidated: 'neutral',
  settled: 'success',
};

const COD_STATUS_SELECT_CLASS: Record<CodRecordStatus, string> = {
  pending:
    'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-100',
  available:
    'border-brand-300 bg-brand-50 text-brand-900 dark:border-brand-700/50 dark:bg-brand-950/40 dark:text-brand-100',
  paid_out:
    'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700/60 dark:bg-emerald-950/40 dark:text-emerald-100',
  returned:
    'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-700/60 dark:bg-rose-950/40 dark:text-rose-100',
  invalidated:
    'border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-600 dark:bg-slate-800/60 dark:text-slate-200',
  settled:
    'border-teal-300 bg-teal-50 text-teal-900 dark:border-teal-700/60 dark:bg-teal-950/40 dark:text-teal-100',
};



/** Returns that can still be confirmed (not yet terminal). */
function isConfirmableReturn(r: OmsReturn): boolean {
  return r.status === 'requested' || r.status === 'approved';
}

/** Standalone OMS COD page — not under Reporting Center. */
export function OmsCodPage() {
  const isArabic = useIsArabic();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const [statusScan, setStatusScan] = useState<CodRecordStatus | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkStatus, setBulkStatus] = useState<CodRecordStatus>('available');
  const { user } = useAuth();
  /** FIN-0002: viewers read only; writers and operators switch Pending / Available. */
  const canChangeStatus = hasFinanceLevel(user?.role, 'cod-status');

  const { draftFilters, appliedFilters, setDraft, applyFilters, applyPatch, resetFilters } =
    useFilters({
      search: '',
      status: '',
      companyId: '',
      createdFrom: '',
      createdTo: '',
      amountMin: '',
      amountMax: '',
    });
  const [advancedOpen, setAdvancedOpen] = useCachedState('oms-cod:advanced-filters-open', false);
  const [exportingKind, setExportingKind] = useState<'xlsx' | 'csv' | 'pdf' | null>(null);

  const companiesQuery = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
  });
  const clientOptions = useMemo(
    () =>
      companyFilterComboboxOptions(
        companiesQuery.data,
        isArabic ? 'كل العملاء' : 'All Clients',
      ),
    [companiesQuery.data, isArabic],
  );

  const listParams = useMemo(() => buildCodListParams(appliedFilters), [appliedFilters]);

  const pagination = useChunkedServerPagination<CodRecord>({
    chunkSize: CHUNK_SIZE_STANDARD,
    filterKey: listParams,
    fetchChunk: (offset, limit) => CodApi.list({ ...listParams, offset, limit }),
    rtQueryKeyPrefix: ['oms-cod-records'],
    chunkQueryKeyPrefix: 'oms-cod-records-chunk',
  });

  /** FIN-0210: real counts per status for the current filters (the status filter is ignored). */
  const countsQuery = useQuery({
    queryKey: ['oms-cod-records', 'status-counts', listParams],
    queryFn: () => CodApi.statusCounts(listParams as Record<string, string | number | undefined>),
  });
  const counts = countsQuery.data;

  const codStatusItems: StatusCardItem[] = useMemo(
    () => [
      {
        value: '',
        label: isArabic ? 'كل الحالات' : 'All statuses',
        count: counts?.all,
        // FIN-0128 (D-103): the total leaves Invalid COD out.
        description: counts?.amounts?.allValid != null ? `${isArabic ? 'الإجمالي بدون غير الصالح' : 'Valid total'} ${counts.amounts.allValid}` : undefined,
        ...STATUS_CARD_TONES.slate,
      },
      {
        value: 'pending',
        label: isArabic ? 'معلق' : 'Pending',
        count: counts?.pending,
        description: counts?.amounts?.pending ?? undefined,
        ...STATUS_CARD_TONES.amber,
      },
      {
        value: 'available',
        label: isArabic ? 'متاح' : 'Available',
        count: counts?.available,
        description: counts?.amounts?.available ?? undefined,
        ...STATUS_CARD_TONES.cyan,
      },
      {
        value: 'paid_out',
        label: isArabic ? COD_STATUS_LABELS.paid_out.ar : COD_STATUS_LABELS.paid_out.en,
        count: counts?.paid_out,
        ...STATUS_CARD_TONES.emerald,
      },
      {
        value: 'returned',
        label: isArabic ? 'مرتجع' : 'Returned',
        count: counts?.returned,
        ...STATUS_CARD_TONES.rose,
      },
      {
        value: 'invalidated',
        label: isArabic ? COD_STATUS_LABELS.invalidated.ar : COD_STATUS_LABELS.invalidated.en,
        count: counts?.invalidated,
        description: isArabic ? 'غير محسوب في الإجمالي' : 'Not counted in totals',
        ...STATUS_CARD_TONES.slate,
      },
      {
        value: 'settled',
        label: isArabic ? 'مسوّى' : 'Settled',
        count: counts?.settled,
        description: counts?.amounts?.settled != null ? counts.amounts.settled : undefined,
        ...STATUS_CARD_TONES.emerald,
      },
    ],
    [counts, isArabic],
  );

  // FIN-0121: the finance dashboard opens this page filtered (?status=).
  const [searchParams] = useSearchParams();
  useEffect(() => {
    const fromUrl = searchParams.get('status');
    if (fromUrl) {
      applyPatch({ status: fromUrl });
      setDraft((prev) => ({ ...prev, status: fromUrl }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const handleSelectCodStatus = (newStatus: string) => {
    applyPatch({ status: newStatus });
    setDraft((prev) => ({ ...prev, status: newStatus }));
  };

  const statusMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: CodRecordStatus }) =>
      CodApi.setStatus(id, status),
    onSuccess: () => {
      toast.success('COD status updated.');
      void qc.invalidateQueries({ queryKey: ['oms-cod-records'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const bulkStatusMut = useMutation({
    mutationFn: async (ids: string[]) => {
      const results: Array<{ id: string; ok: boolean; error?: string }> = [];
      for (const id of ids) {
        try {
          await CodApi.setStatus(id, bulkStatus);
          results.push({ id, ok: true });
        } catch (err) {
          results.push({ id, ok: false, error: err instanceof Error ? err.message : 'Failed' });
        }
      }
      return results;
    },
    onSuccess: (results) => {
      const ok = results.filter((r) => r.ok).length;
      const failed = results.length - ok;
      const msg = isArabic
        ? `تم تحديث ${ok}${failed ? `، فشل ${failed}` : ''}.`
        : `Updated ${ok}${failed ? `, ${failed} failed` : ''}.`;
      if (failed) toast.error(msg);
      else toast.success(msg);
      setSelectedIds(new Set());
      void qc.invalidateQueries({ queryKey: ['oms-cod-records'] });
    },
  });

  const pageIds = pagination.rows.map((row) => row.id);
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));

  function toggleRow(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const columns: Column<CodRecord>[] = [
    {
      header: (
        <input
          type="checkbox"
          aria-label={isArabic ? 'تحديد الكل' : 'Select all on page'}
          checked={allPageSelected}
          onChange={() => {
            setSelectedIds((prev) => {
              const next = new Set(prev);
              if (allPageSelected) pageIds.forEach((id) => next.delete(id));
              else pageIds.forEach((id) => next.add(id));
              return next;
            });
          }}
          onClick={(e) => e.stopPropagation()}
        />
      ),
      accessor: (row) => (
        <input
          type="checkbox"
          aria-label={row.omsOrder?.orderNumber ?? row.id}
          checked={selectedIds.has(row.id)}
          onChange={() => toggleRow(row.id)}
          onClick={(e) => e.stopPropagation()}
        />
      ),
    },
    {
      header: 'Order',
      accessor: (row) =>
        row.omsOrder ? (
          <Link
            to={`/orders/oms/${row.omsOrderId}`}
            className="font-medium text-brand-700 hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            {row.omsOrder.orderNumber}
          </Link>
        ) : (
          row.omsOrderId.slice(0, 8)
        ),
    },
    {
      header: 'Client',
      accessor: (row) => row.company?.name ?? '—',
    },
    {
      header: 'Recipient',
      accessor: (row) => row.omsOrder?.recipientName?.trim() || '—',
    },
    {
      header: 'Status',
      accessor: (row) => (
        <div className="flex flex-col gap-0.5">
          <Badge tone={COD_STATUS_TONE[row.status]} size="xs" dot className="w-fit max-w-max">
            {COD_RECORD_STATUS_OPTIONS.find((o) => o.value === row.status)?.label ?? row.status}
          </Badge>
          {/* FIN-0128: settled COD links to its settlement; Invalid COD is flagged. */}
          {row.status === 'settled' && row.settlement && (
            <Link
              to={`/finance/settlements/${row.settlement.id}`}
              className="text-xs text-brand-600 underline"
              data-testid="cod-settlement-link"
              onClick={(e) => e.stopPropagation()}
            >
              {row.settlement.number}
            </Link>
          )}
          {row.status === 'invalidated' && (
            <span className="text-xs font-semibold text-red-700" data-testid="cod-invalid-flag" title={row.invalidationReason ?? undefined}>
              {isArabic ? 'غير صالح · غير محسوب' : 'Invalid · not counted'}
            </span>
          )}
        </div>
      ),
    },
    {
      header: 'Original',
      accessor: (row) => fmtMoney(row.originalAmount, row.currency),
    },
    {
      header: 'Current',
      accessor: (row) => fmtMoney(row.currentAmount, row.currency),
    },
    {
      header: 'Created',
      accessor: (row) => new Date(row.createdAt).toLocaleString(),
    },
    {
      header: 'Actions',
      accessor: (row) =>
        !canChangeStatus || !isStaffCodStatus(row.status) ? (
          <span className="text-xs text-text-muted">—</span>
        ) : (
        <div
          className="w-[7.75rem]"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <select
            aria-label="Change COD status"
            name={`cod-status-${row.id}`}
            value={row.status}
            disabled={statusMut.isPending}
            className={`input-premium w-full rounded-md border px-2 py-1 text-xs font-semibold ${COD_STATUS_SELECT_CLASS[row.status]}`}
            onChange={(e) => {
              const next = e.target.value as CodRecordStatus;
              if (next === row.status) return;
              if (
                needsAvailableConfirmation(row.status, next) &&
                !window.confirm(availableConfirmationText(1, isArabic))
              ) {
                e.target.value = row.status;
                return;
              }
              statusMut.mutate({ id: row.id, status: next });
            }}
          >
            {STAFF_COD_STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        ),
    },
  ];

  return (
    <AdminListPageShell
      icon="fa-money-bill"
      title={isArabic ? 'الدفع عند الاستلام' : 'COD'}
      subtitle={
        isArabic
          ? 'سجلات COD مع حالة التحصيل والصرف'
          : 'COD records with collection and payout status'
      }
      isArabic={isArabic}
      showSectionNav
    >
      <div className="mb-4">
        <StatusCardNav
          items={codStatusItems}
          value={appliedFilters.status}
          onChange={handleSelectCodStatus}
        />
        {/* FIN-0128 (D-103): the cards count records; the money totals leave Invalid COD out. */}
        {counts?.amounts && (
          <div className="text-xs text-text-muted" data-testid="cod-amounts-line">
            {isArabic ? 'إجمالي التحصيل الصالح' : 'Valid COD total'}: {counts.amounts.allValid}
            {' · '}
            {isArabic ? 'غير الصالح (غير محسوب في الإجمالي)' : 'Invalid (not counted in totals)'}: {counts.amounts.invalidated ?? '0.00'}
            {' · '}
            {isArabic ? 'مسوّى' : 'Settled'}: {counts.amounts.settled ?? '0.00'}
          </div>
        )}
      </div>

      <AdvancedFilterSection
        advancedOpen={advancedOpen}
        onAdvancedOpenChange={setAdvancedOpen}
        isArabic={isArabic}
        loading={pagination.isFetching}
        activeCount={countNonEmptyFilters(appliedFilters, [
          'status',
          'companyId',
          'createdFrom',
          'createdTo',
          'amountMin',
          'amountMax',
        ])}
        onApply={applyFilters}
        onReset={() => {
          resetFilters();
          setAdvancedOpen(false);
        }}
        compact={
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative min-w-0 flex-1 sm:max-w-sm">
              <i
                className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-xs text-text-faint"
                aria-hidden
              />
              <input
                value={draftFilters.search ?? ''}
                onChange={(e) => setDraft({ search: e.target.value })}
                placeholder={
                  isArabic
                    ? 'بحث: الطلب، العميل، المستلم…'
                    : 'Search order, client, recipient…'
                }
                aria-label={isArabic ? 'بحث' : 'Search'}
                className={FILTER_COMPACT_SEARCH_CLASS}
              />
            </div>
            <select
              value={draftFilters.status}
              onChange={(e) => setDraft({ status: e.target.value })}
              aria-label={isArabic ? 'الحالة' : 'Status'}
              className={FILTER_COMPACT_SELECT_CLASS}
            >
              {COD_STATUS_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value || 'all'} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <div className="min-w-[12rem] flex-1 sm:max-w-xs">
              <Combobox
                label={isArabic ? 'العميل' : 'Client'}
                value={draftFilters.companyId ?? ''}
                onChange={(value) => setDraft({ companyId: value })}
                options={clientOptions}
                placeholder={isArabic ? 'كل العملاء' : 'All Clients'}
              />
            </div>
            <button
              type="button"
              disabled={exportingKind !== null}
              className="rounded-lg border border-border px-3 py-2 text-sm font-medium disabled:opacity-60"
              onClick={() => {
                setExportingKind('xlsx');
                void Promise.resolve()
                  .then(() => CodApi.exportExcel(withExportSelection(listParams, selectedIds, isArabic)))
                  .catch((err: Error) => toast.error(err.message))
                  .finally(() => setExportingKind(null));
              }}
            >
              {exportingKind === 'xlsx'
                ? isArabic
                  ? 'جاري التصدير…'
                  : 'Exporting…'
                : exportCaption(isArabic ? 'تصدير Excel' : 'Export Excel', selectedIds.size, isArabic)}
            </button>
            <button
              type="button"
              disabled={exportingKind !== null}
              className="rounded-lg border border-border px-3 py-2 text-sm font-medium disabled:opacity-60"
              onClick={() => {
                setExportingKind('csv');
                void Promise.resolve()
                  .then(() => CodApi.exportExcel({ ...withExportSelection(listParams, selectedIds, isArabic), format: 'csv' }))
                  .catch((err: Error) => toast.error(err.message))
                  .finally(() => setExportingKind(null));
              }}
            >
              {exportingKind === 'csv'
                ? isArabic
                  ? 'جاري التصدير…'
                  : 'Exporting…'
                : exportCaption(isArabic ? 'تصدير CSV' : 'Export CSV', selectedIds.size, isArabic)}
            </button>
            <button
              type="button"
              disabled={exportingKind !== null}
              className="rounded-lg border border-border px-3 py-2 text-sm font-medium disabled:opacity-60"
              onClick={() => {
                setExportingKind('pdf');
                void Promise.resolve()
                  .then(() => CodApi.exportPdf(withExportSelection(listParams, selectedIds, isArabic)))
                  .catch((err: Error) => toast.error(err.message))
                  .finally(() => setExportingKind(null));
              }}
            >
              {exportingKind === 'pdf'
                ? isArabic
                  ? 'جاري التصدير…'
                  : 'Exporting…'
                : exportCaption(isArabic ? 'تصدير PDF' : 'Export PDF', selectedIds.size, isArabic)}
            </button>
          </div>
        }
      >
        <div className="min-w-0">
          <label className={`${FILTER_FIELD_LABEL_CLASS} ${FILTER_FIELD_LABEL_GAP_CLASS}`}>
            {isArabic ? 'بحث' : 'Search'}
          </label>
          <input
            value={draftFilters.search ?? ''}
            onChange={(e) => setDraft({ search: e.target.value })}
            placeholder={
              isArabic
                ? 'بحث: الطلب، العميل، المستلم…'
                : 'Search order, client, recipient…'
            }
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <label className={`${FILTER_FIELD_LABEL_CLASS} ${FILTER_FIELD_LABEL_GAP_CLASS}`}>
            {isArabic ? 'الحالة' : 'Status'}
          </label>
          <select
            value={draftFilters.status}
            onChange={(e) => setDraft({ status: e.target.value })}
            className={FILTER_FIELD_CONTROL_CLASS}
          >
            {COD_STATUS_FILTER_OPTIONS.map((opt) => (
              <option key={opt.value || 'all'} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <Combobox
            label={isArabic ? 'العميل' : 'Client'}
            value={draftFilters.companyId ?? ''}
            onChange={(value) => setDraft({ companyId: value })}
            options={clientOptions}
            placeholder={isArabic ? 'كل العملاء' : 'All Clients'}
          />
        </div>
        <div className="min-w-0">
          <label className={`${FILTER_FIELD_LABEL_CLASS} ${FILTER_FIELD_LABEL_GAP_CLASS}`}>
            {isArabic ? 'من تاريخ' : 'Created from'}
          </label>
          <input
            type="date"
            value={draftFilters.createdFrom ?? ''}
            onChange={(e) => setDraft({ createdFrom: e.target.value })}
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <label className={`${FILTER_FIELD_LABEL_CLASS} ${FILTER_FIELD_LABEL_GAP_CLASS}`}>
            {isArabic ? 'إلى تاريخ' : 'Created to'}
          </label>
          <input
            type="date"
            value={draftFilters.createdTo ?? ''}
            onChange={(e) => setDraft({ createdTo: e.target.value })}
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <label className={`${FILTER_FIELD_LABEL_CLASS} ${FILTER_FIELD_LABEL_GAP_CLASS}`}>
            {isArabic ? 'المبلغ من' : 'Amount from'}
          </label>
          <input
            type="number"
            min={0}
            value={draftFilters.amountMin ?? ''}
            onChange={(e) => setDraft({ amountMin: e.target.value })}
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <label className={`${FILTER_FIELD_LABEL_CLASS} ${FILTER_FIELD_LABEL_GAP_CLASS}`}>
            {isArabic ? 'المبلغ إلى' : 'Amount to'}
          </label>
          <input
            type="number"
            min={0}
            value={draftFilters.amountMax ?? ''}
            onChange={(e) => setDraft({ amountMax: e.target.value })}
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
      </AdvancedFilterSection>

      {canChangeStatus ? (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border-subtle bg-surface px-3 py-2">
        {COD_SCAN_STATUSES.map((value) => (
          <Button
            key={value}
            type="button"
            variant="primary"
            size="sm"
            onClick={() => setStatusScan(value)}
            className="gap-1.5"
          >
            <i className="fa-solid fa-qrcode text-xs" aria-hidden="true" />
            <span>{codStatusScanCopy(value, isArabic).button}</span>
          </Button>
        ))}
        <select
          aria-label={isArabic ? 'حالة التحديد' : 'Bulk status'}
          value={bulkStatus}
          onChange={(e) => setBulkStatus(e.target.value as CodRecordStatus)}
          className={FILTER_COMPACT_SELECT_CLASS}
        >
          {STAFF_COD_STATUS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={selectedIds.size === 0 || bulkStatusMut.isPending}
          onClick={() => {
            if (
              bulkStatus === 'available' &&
              !window.confirm(availableConfirmationText(selectedIds.size, isArabic))
            ) {
              return;
            }
            bulkStatusMut.mutate([...selectedIds]);
          }}
        >
          {isArabic ? `تغيير ${selectedIds.size}` : `Set ${selectedIds.size} selected`}
        </Button>
        <span className="text-xs text-text-muted">
          {isArabic
            ? 'اختر الحالة ثم امسح البوالص. راجع القائمة واضغط «تطبيق»؛ لا يتغير شيء قبل ذلك.'
            : 'Choose a status, then scan the waybills. Check the list and press Apply; nothing changes before that.'}
        </span>
      </div>
      ) : null}

      <DataTable
        columns={columns}
        rows={pagination.rows}
        rowKey={(row) => row.id}
        serverPagination={pagination.serverPagination}
        loading={pagination.isInitialLoading}
        empty="No COD records match the filters."
        onRowClick={(row) => navigate(`/oms/cod/${row.id}`)}
      />

      <ScanThenReview
        open={statusScan != null}
        isArabic={isArabic}
        title={codStatusScanCopy(statusScan, isArabic).title}
        hint={codStatusScanCopy(statusScan, isArabic).hint}
        submitLabel={isArabic ? 'إضافة' : 'Add'}
        targetLabel={codStatusScanCopy(statusScan, isArabic).label}
        onClose={() => setStatusScan(null)}
        lookup={(code) => codReviewLookup(code, statusScan ?? 'pending', isArabic)}
        apply={(entry) => codReviewApply(entry, statusScan ?? 'pending')}
        onApplied={() => void qc.invalidateQueries({ queryKey: ['oms-cod-records'] })}
      />
    </AdminListPageShell>
  );
}

/** Standalone OMS returns page — not under Reporting Center. */
export function OmsReturnsPage() {
  const isArabic = useIsArabic();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [expressOpen, setExpressOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);

  const { user } = useAuth();
  const canRollback =
    user?.role === 'super_admin' || user?.role === 'wh_manager' || user?.role === 'wh_operator';
  // M1-06 (D-136 d): OMS read-only reads returns only (no export, scan, create or selection).
  const isFixedReadOnly = isFixedReadOnlyRole(user?.role);
  const [rollbackTarget, setRollbackTarget] = useState<OmsReturn | null>(null);

  const statusOptions = useMemo(() => getReturnStatusOptions(isArabic), [isArabic]);

  // ─── Row selection ──────────────────────────────────────────────────────────
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const { draftFilters, appliedFilters, setDraft, applyFilters, applyPatch, resetFilters } =
    useFilters({
      search: '',
      status: '',
      createdFrom: '',
      createdTo: '',
    });
  const [advancedOpen, setAdvancedOpen] = useCachedState(
    'oms-returns:advanced-filters-open',
    false,
  );
  const [exporting, setExporting] = useState(false);

  const listParams = useMemo(
    () => ({
      search: (appliedFilters.search ?? '').trim() || undefined,
      status: (appliedFilters.status.trim() || undefined) as OmsReturn['status'] | undefined,
      createdFrom: appliedFilters.createdFrom || undefined,
      createdTo: appliedFilters.createdTo || undefined,
    }),
    [appliedFilters],
  );

  const pagination = useChunkedServerPagination<OmsReturn>({
    chunkSize: CHUNK_SIZE_STANDARD,
    filterKey: listParams,
    fetchChunk: (offset, limit) => OmsReturnsApi.list({ ...listParams, offset, limit }),
    rtQueryKeyPrefix: ['oms-returns'],
    chunkQueryKeyPrefix: 'oms-returns-chunk',
  });

  const returnsStatusItems: StatusCardItem[] = useMemo(
    () => [
      {
        value: '',
        label: isArabic ? 'كل المرتجعات' : 'All returns',
        count: pagination.total,
        ...STATUS_CARD_TONES.slate,
      },
      {
        value: 'pending',
        label: isArabic ? 'قيد الانتظار' : 'Pending',
        ...STATUS_CARD_TONES.amber,
      },
      {
        value: 'completed',
        label: isArabic ? 'مستلم' : 'Received',
        ...STATUS_CARD_TONES.emerald,
      },
      {
        value: 'rejected',
        label: isArabic ? 'مرفوض' : 'Rejected',
        ...STATUS_CARD_TONES.rose,
      },
      {
        value: 'cancelled',
        label: isArabic ? 'ملغي' : 'Cancelled',
        ...STATUS_CARD_TONES.purple,
      },
    ],
    [pagination.total, isArabic],
  );

  const handleSelectReturnStatus = (newStatus: string) => {
    applyPatch({ status: newStatus });
    setDraft((prev) => ({ ...prev, status: newStatus }));
  };

  // ─── Mutations ──────────────────────────────────────────────────────────────
  const confirmMut = useMutation({
    mutationFn: (id: string) => OmsReturnsApi.confirmReturn(id),
    onSuccess: () => {
      toast.success(isArabic ? 'تم تأكيد الإرجاع بنجاح.' : 'Return confirmed successfully.');
      void qc.invalidateQueries({ queryKey: ['oms-returns'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const rollbackMut = useMutation({
    mutationFn: ({ id, targetStatus }: { id: string; targetStatus: 'out_for_delivery' | 'ready_to_ship' }) =>
      OmsReturnsApi.rollbackReturn(id, { targetStatus }),
    onSuccess: (data) => {
      toast.success(data.message || (isArabic ? 'تم التراجع عن استلام المرتجع بنجاح.' : 'Return receipt rolled back successfully.'));
      setRollbackTarget(null);
      void qc.invalidateQueries({ queryKey: ['oms-returns'] });
      void qc.invalidateQueries({ queryKey: ['oms-orders'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const bulkConfirmMut = useMutation({
    mutationFn: (ids: string[]) => OmsReturnsApi.confirmReturnsBulk(ids),
    onSuccess: (result) => {
      const msg = isArabic
        ? `تم تأكيد ${result.confirmed} إرجاع${result.skipped > 0 ? `، تجاوز ${result.skipped} (مكتمل)` : ''}${result.failed > 0 ? `، فشل ${result.failed}` : ''}.`
        : `Confirmed ${result.confirmed}${result.skipped > 0 ? `, skipped ${result.skipped} (already done)` : ''}${result.failed > 0 ? `, ${result.failed} failed` : ''}.`;
      if (result.failed > 0) {
        toast.error(msg);
      } else {
        toast.success(msg);
      }
      setSelectedIds(new Set());
      void qc.invalidateQueries({ queryKey: ['oms-returns'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ─── Selection helpers ──────────────────────────────────────────────────────
  const pageIds = pagination.rows.map((r) => r.id);
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
  const somePageSelected = pageIds.some((id) => selectedIds.has(id)) && !allPageSelected;

  function toggleRow(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (allPageSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        pageIds.forEach((id) => next.delete(id));
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        pageIds.forEach((id) => next.add(id));
        return next;
      });
    }
  }

  const selectedOrders = useMemo(
    () => pagination.rows.filter((r) => selectedIds.has(r.id)),
    [pagination.rows, selectedIds],
  );

  const confirmableSelected = useMemo(
    () => selectedOrders.filter(isConfirmableReturn),
    [selectedOrders],
  );

  const columns: Column<OmsReturn>[] = [
    {
      header: (
        <input
          type="checkbox"
          aria-label={isArabic ? 'تحديد الكل' : 'Select all on page'}
          checked={allPageSelected}
          ref={(el) => {
            if (el) el.indeterminate = somePageSelected;
          }}
          onChange={toggleAll}
          className="h-4 w-4 cursor-pointer rounded border-border accent-brand-600"
          onClick={(e) => e.stopPropagation()}
        />
      ),
      accessor: (row) => (
        <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            aria-label={`Select ${row.returnNumber}`}
            checked={selectedIds.has(row.id)}
            onChange={() => toggleRow(row.id)}
            className="h-4 w-4 cursor-pointer rounded border-border accent-brand-600"
          />
        </div>
      ),
      width: '2.5rem',
    },
    {
      header: isArabic ? 'رقم المرتجع' : 'Return #',
      accessor: (row) => (
        <Link
          to={`/oms/returns/${row.id}`}
          className="font-medium text-brand-700 hover:underline"
          onClick={(e) => e.stopPropagation()}
        >
          {row.returnNumber}
        </Link>
      ),
    },
    {
      header: isArabic ? 'الطلب' : 'Order',
      accessor: (row) =>
        row.omsOrder ? (
          <Link
            to={`/orders/oms/${row.omsOrderId}`}
            className="font-medium text-brand-700 hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            {row.omsOrder.orderNumber}
          </Link>
        ) : (
          '—'
        ),
    },
    {
      header: isArabic ? 'العميل' : 'Client',
      accessor: (row) => row.company?.name ?? '—',
    },
    {
      header: isArabic ? 'الحالة' : 'Status',
      accessor: (row) => (
        <Badge tone={RETURN_STATUS_TONE[row.status] || 'neutral'} size="xs" dot className="w-fit max-w-max">
          {getReturnStatusDisplay(row.status, isArabic)}
        </Badge>
      ),
    },
    {
      header: isArabic ? 'السبب' : 'Reason',
      accessor: (row) => row.reason ?? '—',
    },
    {
      header: isArabic ? 'تاريخ الإنشاء' : 'Created',
      accessor: (row) => new Date(row.createdAt).toLocaleString(),
    },
    {
      header: isArabic ? 'الإجراءات' : 'Actions',
      accessor: (row) => (
        <div
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          className="flex items-center gap-2"
        >
          {isConfirmableReturn(row) ? (
            <button
              type="button"
              disabled={confirmMut.isPending}
              onClick={() => confirmMut.mutate(row.id)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              aria-label={`Confirm return ${row.returnNumber}`}
            >
              <i className="fa-solid fa-check text-[10px]" aria-hidden />
              {isArabic ? 'تأكيد الاستلام' : 'Confirm'}
            </button>
          ) : row.status === 'completed' ? (
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                {isArabic ? 'مرتجع مستلم' : 'Received'}
              </span>
              {canRollback ? (
                <button
                  type="button"
                  onClick={() => setRollbackTarget(row)}
                  className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 transition hover:bg-rose-100 hover:text-rose-800 dark:border-rose-800/50 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-900/60"
                  title={isArabic ? 'التراجع عن الاستلام وإعادة دورة الشحن' : 'Rollback receipt and restore shipping'}
                >
                  <i className="fa-solid fa-rotate-left text-[9px]" aria-hidden />
                  {isArabic ? 'تراجع' : 'Rollback'}
                </button>
              ) : null}
            </div>
          ) : (
            <span className="text-xs text-text-faint">—</span>
          )}
        </div>
      ),
    },
  ];
  // M1-06: the selection column only feeds bulk writes.
  const visibleColumns = isFixedReadOnly ? columns.slice(1) : columns;

  const selectionCount = selectedIds.size;

  return (
    <AdminListPageShell
      icon="fa-rotate-left"
      title={isArabic ? 'مرتجعات OMS' : 'OMS Returns'}
      subtitle={
        isArabic ? 'طلبات الإرجاع التجارية لطلبات OMS' : 'Commercial return requests for OMS orders'
      }
      isArabic={isArabic}
      showSectionNav
      actions={
        isFixedReadOnly ? undefined : (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            disabled={exporting}
            onClick={() => {
              setExporting(true);
              void Promise.resolve()
                .then(() => OmsReturnsApi.exportExcel(withExportSelection(listParams, selectedIds, isArabic)))
                .catch((e: Error) => toast.error(e.message))
                .finally(() => setExporting(false));
            }}
          >
            <i className="fa-solid fa-file-excel mr-1.5" aria-hidden />
            {exporting
              ? isArabic
                ? 'جاري التصدير…'
                : 'Exporting…'
              : exportCaption(isArabic ? 'تصدير إكسل' : 'Export Excel', selectedIds.size, isArabic)}
          </Button>
          <Button
            variant="secondary"
            disabled={exporting}
            onClick={() => {
              setExporting(true);
              void Promise.resolve()
                .then(() => OmsReturnsApi.exportExcel({ ...withExportSelection(listParams, selectedIds, isArabic), format: 'csv' }))
                .catch((e: Error) => toast.error(e.message))
                .finally(() => setExporting(false));
            }}
          >
            <i className="fa-solid fa-file-csv mr-1.5" aria-hidden />
            {exportCaption(isArabic ? 'تصدير CSV' : 'Export CSV', selectedIds.size, isArabic)}
          </Button>
          <Button
            variant="secondary"
            onClick={() => setScanOpen(true)}
            className="border-emerald-600/40 bg-emerald-50/50 text-emerald-800 hover:bg-emerald-100 hover:text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-950/30 dark:text-emerald-300 dark:hover:bg-emerald-900/50"
          >
            <i className="fa-solid fa-qrcode mr-1.5 text-emerald-600 dark:text-emerald-400" aria-hidden />
            {isArabic ? 'تأكيد عبر المسح (QR)' : 'Confirm by Scan (QR)'}
          </Button>
          <Button variant="primary" onClick={() => setCreateOpen(true)}>
            {isArabic ? 'إنشاء مرتجع' : 'Create Return'}
          </Button>
          <Button variant="primary" onClick={() => setExpressOpen(true)}>
            {isArabic ? 'مرتجع سريع' : 'Express Return'}
          </Button>
        </div>
        )
      }
    >
      <ConfirmReturnByScanModal
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        isArabic={isArabic}
        onRefreshNeeded={() => {
          void qc.invalidateQueries({ queryKey: ['oms-returns'] });
          pagination.refetch?.();
        }}
      />
      <CreateOmsReturnModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        isArabic={isArabic}
        onSuccess={() => {
          pagination.refetch?.();
        }}
      />
      <ExpressReturnModal
        open={expressOpen}
        onClose={() => setExpressOpen(false)}
        isArabic={isArabic}
        onSuccess={() => {
          pagination.refetch?.();
        }}
      />

      {/* Confirmation Modal for Rollback */}
      <Modal
        open={Boolean(rollbackTarget)}
        onClose={() => setRollbackTarget(null)}
        title={isArabic ? 'تأكيد التراجع عن استلام المرتجع (Rollback)' : 'Confirm Return Rollback'}
      >
        {rollbackTarget ? (
          <div className="space-y-4 text-sm text-text-strong">
            <Alert
              variant="warning"
              title={
                isArabic
                  ? 'تنبيه: سيتم عكس المخزون وإلغاء الاستلام'
                  : 'Warning: Inventory will be reversed and return cancelled'
              }
            >
              {isArabic
                ? `سيتم سحب كامل الكمية المستلمة في المرتجع (${rollbackTarget.returnNumber}) من موقع المرتجعات بحركة تعويضية في السجل، وإعادة الطلب (${rollbackTarget.omsOrder?.orderNumber ?? rollbackTarget.omsOrderId}) لدورة الشحن.`
                : `The received quantities for return (${rollbackTarget.returnNumber}) will be deducted from the Returns location with a compensating ledger entry, and the order (${rollbackTarget.omsOrder?.orderNumber ?? rollbackTarget.omsOrderId}) will return to the shipping workflow.`}
            </Alert>
            <p className="text-text-muted">
              {isArabic
                ? 'يرجى التأكد من أن البضاعة ما زالت موجودة في موقع المرتجعات ولم يتم نقلها أو صرفها لطلب آخر.'
                : 'Please ensure that the inventory is still untouched in the Returns location and has not been transferred or allocated to another order.'}
            </p>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setRollbackTarget(null)}>
                {isArabic ? 'إلغاء' : 'Cancel'}
              </Button>
              <Button
                variant="primary"
                className="bg-blue-600 hover:bg-blue-700 text-white"
                loading={rollbackMut.isPending}
                onClick={() =>
                  rollbackMut.mutate({
                    id: rollbackTarget.id,
                    targetStatus: 'out_for_delivery',
                  })
                }
              >
                <i className="fa-solid fa-truck-fast mr-1.5" aria-hidden />
                {isArabic ? 'إعادة الإرسال مع الناقل (خارج للتسليم)' : 'Reship (Out for Delivery)'}
              </Button>
              <Button
                variant="primary"
                className="bg-indigo-600 hover:bg-indigo-700 text-white"
                loading={rollbackMut.isPending}
                onClick={() =>
                  rollbackMut.mutate({
                    id: rollbackTarget.id,
                    targetStatus: 'ready_to_ship',
                  })
                }
              >
                <i className="fa-solid fa-box-archive mr-1.5" aria-hidden />
                {isArabic ? 'إعادة لتجهيز الشحن (جاهز للشحن)' : 'Ready to Ship'}
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* ─── Bulk action bar ─────────────────────────────────────────────────── */}
      {selectionCount > 0 && (
        <div className="sticky top-14 z-20 mb-3 flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 shadow-sm dark:border-emerald-800/40 dark:bg-emerald-950/30">
          <span className="text-sm font-medium text-emerald-900 dark:text-emerald-100">
            {isArabic
              ? `${selectionCount} مرتجع${selectionCount === 1 ? '' : 'ات'} محددة`
              : `${selectionCount} return${selectionCount === 1 ? '' : 's'} selected`}
            {confirmableSelected.length < selectionCount && (
              <span className="ml-1.5 text-xs font-normal text-emerald-700 dark:text-emerald-300">
                ({isArabic
                  ? `${confirmableSelected.length} قابل للتأكيد`
                  : `${confirmableSelected.length} confirmable`})
              </span>
            )}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="rounded-lg px-2.5 py-1 text-xs font-medium text-emerald-700 transition hover:bg-emerald-100 dark:text-emerald-300 dark:hover:bg-emerald-900/40"
            >
              {isArabic ? 'إلغاء التحديد' : 'Clear selection'}
            </button>
            <button
              type="button"
              disabled={confirmableSelected.length === 0 || bulkConfirmMut.isPending}
              onClick={() => bulkConfirmMut.mutate(confirmableSelected.map((r) => r.id))}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {bulkConfirmMut.isPending ? (
                <>
                  <i className="fa-solid fa-spinner fa-spin text-[10px]" aria-hidden />
                  {isArabic ? 'جاري التأكيد…' : 'Confirming…'}
                </>
              ) : (
                <>
                  <i className="fa-solid fa-check-double text-[10px]" aria-hidden />
                  {isArabic
                    ? `تأكيد ${confirmableSelected.length} مرتجع`
                    : `Confirm ${confirmableSelected.length} return${confirmableSelected.length === 1 ? '' : 's'}`}
                </>
              )}
            </button>
          </div>
        </div>
      )}

      <div className="mb-4">
        <StatusCardNav
          items={returnsStatusItems}
          value={appliedFilters.status}
          onChange={handleSelectReturnStatus}
        />
      </div>

      <AdvancedFilterSection
        advancedOpen={advancedOpen}
        onAdvancedOpenChange={setAdvancedOpen}
        isArabic={isArabic}
        loading={pagination.isFetching}
        activeCount={countNonEmptyFilters(appliedFilters, [
          'status',
          'createdFrom',
          'createdTo',
        ])}
        onApply={applyFilters}
        onReset={() => {
          resetFilters();
          setAdvancedOpen(false);
        }}
        compact={
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative min-w-0 flex-1 sm:max-w-sm">
              <i
                className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-xs text-text-faint"
                aria-hidden
              />
              <input
                value={draftFilters.search ?? ''}
                onChange={(e) => setDraft({ search: e.target.value })}
                placeholder={
                  isArabic
                    ? 'بحث: المرتجع، الطلب، العميل…'
                    : 'Search return #, order, client…'
                }
                aria-label={isArabic ? 'بحث' : 'Search'}
                className={FILTER_COMPACT_SEARCH_CLASS}
              />
            </div>
            <label className="flex items-center gap-1.5 text-xs text-text-muted">
              <span>{isArabic ? 'من' : 'From'}</span>
              <input
                type="date"
                value={draftFilters.createdFrom ?? ''}
                onChange={(e) => setDraft({ createdFrom: e.target.value })}
                className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm"
                aria-label={isArabic ? 'من تاريخ' : 'Created from'}
              />
            </label>
            <label className="flex items-center gap-1.5 text-xs text-text-muted">
              <span>{isArabic ? 'إلى' : 'To'}</span>
              <input
                type="date"
                value={draftFilters.createdTo ?? ''}
                onChange={(e) => setDraft({ createdTo: e.target.value })}
                className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm"
                aria-label={isArabic ? 'إلى تاريخ' : 'Created to'}
              />
            </label>
            <select
              value={draftFilters.status}
              onChange={(e) => setDraft({ status: e.target.value })}
              aria-label={isArabic ? 'الحالة' : 'Status'}
              className={FILTER_COMPACT_SELECT_CLASS}
            >
              {statusOptions.map((opt) => (
                <option key={opt.value || 'all'} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        }
      >
        <div className="min-w-0">
          <label className={`${FILTER_FIELD_LABEL_CLASS} ${FILTER_FIELD_LABEL_GAP_CLASS}`}>
            {isArabic ? 'بحث' : 'Search'}
          </label>
          <input
            value={draftFilters.search ?? ''}
            onChange={(e) => setDraft({ search: e.target.value })}
            placeholder={
              isArabic
                ? 'بحث: المرتجع، الطلب، العميل…'
                : 'Search return #, order, client…'
            }
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <label className={`${FILTER_FIELD_LABEL_CLASS} ${FILTER_FIELD_LABEL_GAP_CLASS}`}>
            {isArabic ? 'الحالة' : 'Status'}
          </label>
          <select
            value={draftFilters.status}
            onChange={(e) => setDraft({ status: e.target.value })}
            className={FILTER_FIELD_CONTROL_CLASS}
          >
            {statusOptions.map((opt) => (
              <option key={opt.value || 'all'} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </AdvancedFilterSection>

      <DataTable
        columns={visibleColumns}
        rows={pagination.rows}
        rowKey={(row) => row.id}
        serverPagination={pagination.serverPagination}
        loading={pagination.isInitialLoading}
        empty="No OMS returns match the filters."
        onRowClick={(row) => navigate(`/oms/returns/${row.id}`)}
      />
    </AdminListPageShell>
  );
}
