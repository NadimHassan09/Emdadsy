import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { useAuth } from '../auth/AuthContext';
import { SectionSubNavCard } from '../components/SectionSubNavCard';
import { useClaimSectionNav } from '../components/section-nav-ownership';
import {
  Alert,
  Button,
  ButtonGroup,
  DATA_TABLE_LABELS_AR,
  DATA_TABLE_LABELS_EN,
  DataTable,
  EmptyState,
  Field,
  FilterBar,
  Icon,
  Input,
  Page,
  PageHead,
  Select,
  Sheet,
  StatusCards,
  StatusPill,
  relativeTime,
  type DataColumn,
  type FilterChip,
  type RowMenuItem,
  type StatusCardItem,
  type Tone,
} from '@ds5';
import { useStatusCounts } from '../hooks/useStatusCounts';
import { isFixedReadOnlyRole } from '../lib/rbac';
import { getReturnStatusOptions, getReturnStatusDisplay } from '../lib/oms-return-status';
import { CompaniesApi } from '../api/companies';
import { COD_STATUS_LABELS, type CodRecord, type CodRecordStatus, type OmsReturn } from '../api/oms';
import { CodApi, OmsReturnsApi } from '../api/oms';
import { MONEY_QK, MoneyApi } from '../api/money';
import { sumPerCurrency, totalTexts, type CurrencyAmount } from '../../../shared/lib/currency-totals';
import { moneyText } from '../../../shared/lib/money-text';
import { formCurrency } from '../../../shared/lib/order-form-currency';
import { Modal } from '../components/Modal';
import { QK } from '../constants/query-keys';
import { buildCodListParams } from '../lib/oms-cod-list-params';
import { COD_PDF_GROUPS, COD_PDF_SORTS, COD_PDF_STANDARD, type CodPdfLayout } from '../lib/pdf-layout';
import { PdfLayoutFields } from '../components/PdfLayoutFields';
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
import { useToast } from '../components/ToastProvider';
import {
  CHUNK_SIZE_STANDARD,
  useChunkedServerPagination,
} from '../hooks/useChunkedServerPagination';
import { useFilters } from '../hooks/useFilters';
import { useFiltersFromAddress } from '../hooks/useFiltersFromAddress';
import { useUrlFilters } from '../hooks/useUrlFilters';
import { ClientFilterSelect } from '../components/ClientFilterSelect';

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

/** "$45.50 and 3,000 SYP": each amount keeps its own reading direction. */
function Totals({ totals, isArabic }: { totals: readonly CurrencyAmount[]; isArabic: boolean }) {
  const texts = totalTexts(totals.length ? totals : [{ currency: 'USD', amount: 0 }], isArabic);
  return (
    <>
      {texts.map((text, i) => (
        <Fragment key={text}>
          {i > 0 ? (isArabic ? ' و ' : ' and ') : null}
          <bdi>{text}</bdi>
        </Fragment>
      ))}
    </>
  );
}

const COD_RECORD_STATUS_OPTIONS: { value: CodRecordStatus; label: string }[] = [
  { value: 'pending', label: 'Pending' },
  { value: 'available', label: 'Available' },
  { value: 'paid_out', label: COD_STATUS_LABELS.paid_out.en },
  { value: 'returned', label: 'Returned' },
  { value: 'invalidated', label: COD_STATUS_LABELS.invalidated.en },
  { value: 'settled', label: 'Settled' },
];

/** D-140 (owner 2026-12-16): the COD page lists only Delivered orders, so it has no Returned or Invalid filter. */
const COD_PAGE_HIDDEN_STATUSES: readonly CodRecordStatus[] = ['returned', 'invalidated'];
const COD_PAGE_FILTER_OPTIONS = COD_RECORD_STATUS_OPTIONS.filter((o) => !COD_PAGE_HIDDEN_STATUSES.includes(o.value));

/** FIN-0043: the only statuses staff can choose (single, bulk, scan). */
const STAFF_COD_STATUS_OPTIONS = COD_RECORD_STATUS_OPTIONS.filter((o) => isStaffCodStatus(o.value));


const COD_STATUS_TONE: Record<CodRecordStatus, Tone> = {
  pending: 'warning',
  available: 'info',
  paid_out: 'success',
  returned: 'danger',
  invalidated: 'neutral',
  settled: 'teal',
};





/** Returns that can still be confirmed (not yet terminal). */
function isConfirmableReturn(r: OmsReturn): boolean {
  return r.status === 'requested' || r.status === 'approved';
}

/** Standalone OMS COD page — not under Reporting Center. */
const COD_FILTER_DEFAULTS = {
  search: '',
  status: '',
  companyId: '',
  createdFrom: '',
  createdTo: '',
  amountMin: '',
  amountMax: '',
  amountCurrency: '',
};

const OMS_RETURNS_FILTER_DEFAULTS = {
  search: '',
  status: '',
  companyId: '',
  createdFrom: '',
  createdTo: '',
};

export function OmsCodPage() {
  useClaimSectionNav();
  const isArabic = useIsArabic();
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const [statusScan, setStatusScan] = useState<CodRecordStatus | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkStatus, setBulkStatus] = useState<CodRecordStatus>('available');
  const [moreOpen, setMoreOpen] = useState(false);
  const { user } = useAuth();
  /** FIN-0002: viewers read only; writers and operators switch Pending / Available. */
  const canChangeStatus = hasFinanceLevel(user?.role, 'cod-status');

  const { draftFilters, appliedFilters, setDraft, applyFilters, applyPatch, resetFilters } =
    useFilters(COD_FILTER_DEFAULTS);
  const [exportingKind, setExportingKind] = useState<'xlsx' | 'csv' | 'pdf' | null>(null);
  const [pdfOptionsOpen, setPdfOptionsOpen] = useState(false);
  /** Kept while the page is open, so the next export starts from the last choice. */
  const [pdfLayout, setPdfLayout] = useState<CodPdfLayout>(COD_PDF_STANDARD);

  // Design system v5: filters apply on change; typed values settle for a moment first.
  useEffect(() => {
    if (JSON.stringify(draftFilters) === JSON.stringify(appliedFilters)) return;
    const id = window.setTimeout(() => applyFilters(), 350);
    return () => window.clearTimeout(id);
  }, [draftFilters, appliedFilters, applyFilters]);

  const companiesQuery = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
  });
  const companies = companiesQuery.data ?? [];

  // D-165: an amount filter works inside one currency and starts on the one of new orders.
  const orderCurrency = useQuery({ queryKey: MONEY_QK.orderCurrency, queryFn: MoneyApi.orderCurrency });
  const currentCurrency = formCurrency(orderCurrency.data?.currency);
  const listParams = useMemo(() => buildCodListParams(appliedFilters, currentCurrency), [appliedFilters, currentCurrency]);

  const pagination = useChunkedServerPagination<CodRecord>({
    chunkSize: CHUNK_SIZE_STANDARD,
    filterKey: listParams,
    fetchChunk: (offset, limit) => CodApi.list({ ...listParams, offset, limit }),
    rtQueryKeyPrefix: ['oms-cod-records'],
    chunkQueryKeyPrefix: 'oms-cod-records-chunk',
  });

  /** FIN-0210: real counts per status for the current filters (the status filter is ignored). */
  const countsQuery = useQuery({ placeholderData: keepPreviousData,
    queryKey: ['oms-cod-records', 'status-counts', listParams],
    queryFn: () => CodApi.statusCounts(listParams as Record<string, string | number | undefined>),
  });
  const counts = countsQuery.data;

  /** The amounts of one status (all valid ones without), a line per currency. */
  const amountsOf = (status?: CodRecordStatus) =>
    sumPerCurrency((counts?.byCurrency ?? []).filter((r) => (status ? r.status === status : r.status !== 'invalidated')));
  const amountsSub = (status?: CodRecordStatus) => {
    if (!counts?.byCurrency) return undefined;
    const totals = amountsOf(status);
    if (!totals.length) return status ? undefined : moneyText(0, 'USD', isArabic ? 'ar' : 'en');
    return totalTexts(totals, isArabic).map((text) => <span key={text} className="block"><bdi>{text}</bdi></span>);
  };

  const codStatusItems: StatusCardItem[] = useMemo(
    () => [
      {
        value: '',
        label: t('All statuses', 'كل الحالات'),
        count: counts?.all,
        tone: 'neutral',
        icon: 'grid',
        sub: amountsSub(),
        title: t('COD of delivered orders', 'تحصيل الطلبات المسلّمة'),
      },
      { value: 'pending', label: t('Pending', 'معلق'), count: counts?.pending, tone: 'warning', icon: 'hourglass', sub: amountsSub('pending') },
      { value: 'available', label: t('Available', 'متاح'), count: counts?.available, tone: 'info', icon: 'wallet', sub: amountsSub('available') },
      { value: 'paid_out', label: isArabic ? COD_STATUS_LABELS.paid_out.ar : COD_STATUS_LABELS.paid_out.en, count: counts?.paid_out, tone: 'success', icon: 'send' },
      // D-140: no Returned / Invalid cards: the COD page shows only orders that are Delivered now.
      { value: 'settled', label: t('Settled', 'مسوّى'), count: counts?.settled, tone: 'teal', icon: 'handshake', sub: amountsSub('settled') },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [counts, isArabic],
  );

  // FIN-0121 and the main dashboard open this page filtered (?status=&companyId=).
  useFiltersFromAddress((params) => {
    const status = params.get('status');
    const companyId = params.get('companyId');
    if (status === null && companyId === null) return;
    applyPatch({ ...COD_FILTER_DEFAULTS, status: status ?? '', companyId: companyId ?? '' });
  });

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

  const runExport = (kind: 'xlsx' | 'csv' | 'pdf') => {
    setExportingKind(kind);
    const run =
      kind === 'xlsx'
        ? () => CodApi.exportExcel(withExportSelection(listParams, selectedIds, isArabic))
        : kind === 'csv'
          ? () => CodApi.exportExcel({ ...withExportSelection(listParams, selectedIds, isArabic), format: 'csv' })
          : () => CodApi.exportPdf({ ...withExportSelection(listParams, selectedIds, isArabic), lang: isArabic ? 'ar' : 'en', ...pdfLayout });
    void Promise.resolve()
      .then(run)
      .catch((err: Error) => toast.error(err.message))
      .finally(() => setExportingKind(null));
  };
  const exportLabel = (kind: 'xlsx' | 'csv' | 'pdf', en: string, ar: string) =>
    exportingKind === kind ? t('Exporting…', 'جاري التصدير…') : exportCaption(t(en, ar), selectedIds.size, isArabic);

  const statusOptionLabel = (s: CodRecordStatus) => codStatusLabel(s, isArabic);

  const columns: DataColumn<CodRecord>[] = [
    {
      key: 'order',
      label: t('Order', 'الطلب'),
      render: (row) => (
        <span className="ed-cell-stack">
          {row.omsOrder ? (
            <Link
              to={`/orders/oms/${row.omsOrderId}`}
              className="ed-mono ed-link"
              onClick={(e) => e.stopPropagation()}
            >
              {row.omsOrder.orderNumber}
            </Link>
          ) : (
            <span className="ed-mono">{row.omsOrderId.slice(0, 8)}</span>
          )}
          <span className="ed-cell-sub" title={new Date(row.createdAt).toLocaleString()}>
            {relativeTime(row.createdAt, isArabic)}
          </span>
        </span>
      ),
    },
    { key: 'client', label: t('Client', 'العميل'), render: (row) => <b>{row.company?.name ?? '—'}</b> },
    { key: 'recipient', label: t('Recipient', 'المستلم'), render: (row) => <span dir="auto">{row.omsOrder?.recipientName?.trim() || '—'}</span> },
    {
      key: 'status',
      label: t('Status', 'الحالة'),
      render: (row) => (
        <span className="ed-cell-stack">
          <StatusPill tone={COD_STATUS_TONE[row.status]}>{statusOptionLabel(row.status)}</StatusPill>
          {/* FIN-0128: settled COD links to its settlement; Invalid COD is flagged. */}
          {row.status === 'settled' && row.settlement && (
            <Link
              to={`/finance/settlements/${row.settlement.id}`}
              className="ed-cell-sub ed-link ed-mono"
              data-testid="cod-settlement-link"
              onClick={(e) => e.stopPropagation()}
            >
              {row.settlement.number}
            </Link>
          )}
          {row.status === 'invalidated' && (
            <span className="ed-cell-sub ed-text-danger" data-testid="cod-invalid-flag" title={row.invalidationReason ?? undefined}>
              {t('Invalid · not counted', 'غير صالح · غير محسوب')}
            </span>
          )}
        </span>
      ),
    },
    { key: 'original', label: t('Original', 'الأصلي'), align: 'right', render: (row) => <span className="ed-num">{moneyText(row.originalAmount, row.currency, isArabic ? 'ar' : 'en')}</span> },
    {
      key: 'current',
      label: t('Current', 'الحالي'),
      align: 'right',
      render: (row) => (
        <span className={row.currentAmount !== row.originalAmount ? 'ed-num ed-strong' : 'ed-num'}>{moneyText(row.currentAmount, row.currency, isArabic ? 'ar' : 'en')}</span>
      ),
    },
    {
      key: 'change',
      label: t('Change status', 'تغيير الحالة'),
      render: (row) =>
        !canChangeStatus || !isStaffCodStatus(row.status) ? (
          <span className="ed-cell-sub">—</span>
        ) : (
          <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <Select
              size="sm"
              aria-label="Change COD status"
              name={`cod-status-${row.id}`}
              value={row.status}
              disabled={statusMut.isPending}
              data-tone={COD_STATUS_TONE[row.status]}
              className="ed-select-status"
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
                  {statusOptionLabel(opt.value)}
                </option>
              ))}
            </Select>
          </span>
        ),
    },
  ];

  const companyName = (id: string) => companies.find((c) => c.id === id)?.name ?? id;
  const chips: FilterChip[] = [];
  if (appliedFilters.status)
    chips.push({
      key: 'status',
      label: t('Status', 'الحالة'),
      value: statusOptionLabel(appliedFilters.status as CodRecordStatus),
      onRemove: () => handleSelectCodStatus(''),
    });
  if (appliedFilters.companyId)
    chips.push({ key: 'client', label: t('Client', 'العميل'), value: companyName(appliedFilters.companyId), onRemove: () => applyPatch({ companyId: '' }) });
  if (appliedFilters.createdFrom)
    chips.push({ key: 'from', label: t('Created from', 'من تاريخ'), value: appliedFilters.createdFrom, onRemove: () => applyPatch({ createdFrom: '' }) });
  if (appliedFilters.createdTo)
    chips.push({ key: 'to', label: t('Created to', 'إلى تاريخ'), value: appliedFilters.createdTo, onRemove: () => applyPatch({ createdTo: '' }) });
  const amountCurrency = formCurrency(appliedFilters.amountCurrency || currentCurrency);
  const amountChip = (value: string) => moneyText(value, amountCurrency, isArabic ? 'ar' : 'en');
  if (appliedFilters.amountMin)
    chips.push({ key: 'min', label: t('Amount from', 'المبلغ من'), value: amountChip(appliedFilters.amountMin), onRemove: () => applyPatch({ amountMin: '' }) });
  if (appliedFilters.amountMax)
    chips.push({ key: 'max', label: t('Amount to', 'المبلغ إلى'), value: amountChip(appliedFilters.amountMax), onRemove: () => applyPatch({ amountMax: '' }) });
  const moreCount = ['createdFrom', 'createdTo', 'amountMin', 'amountMax'].filter((k) => appliedFilters[k as keyof typeof appliedFilters]).length;

  const scanTone: Record<string, Tone> = { pending: 'warning', available: 'info' };

  const amountFilter = (
    <>
      <Field label={t('Amount from', 'المبلغ من')} htmlFor="cod-filter-min">
        <Input id="cod-filter-min" type="number" min={0} value={draftFilters.amountMin ?? ''} onChange={(e) => setDraft({ amountMin: e.target.value })} />
      </Field>
      <Field label={t('Amount to', 'المبلغ إلى')} htmlFor="cod-filter-max">
        <Input id="cod-filter-max" type="number" min={0} value={draftFilters.amountMax ?? ''} onChange={(e) => setDraft({ amountMax: e.target.value })} />
      </Field>
      <Field label={t('Currency of the amount', 'عملة المبلغ')} htmlFor="cod-filter-currency">
        <Select id="cod-filter-currency" value={draftFilters.amountCurrency || currentCurrency} onChange={(e) => setDraft({ amountCurrency: e.target.value })}>
          <option value="SYP">{t('Syrian lira (SYP)', 'ليرة سورية (SYP)')}</option>
          <option value="USD">{t('US dollars (USD)', 'دولار أمريكي (USD)')}</option>
        </Select>
      </Field>
    </>
  );
  const datesFilter = (
    <>
      <Field label={t('Created from', 'من تاريخ')} htmlFor="cod-filter-from">
        <Input id="cod-filter-from" type="date" value={draftFilters.createdFrom ?? ''} onChange={(e) => setDraft({ createdFrom: e.target.value })} />
      </Field>
      <Field label={t('Created to', 'إلى تاريخ')} htmlFor="cod-filter-to">
        <Input id="cod-filter-to" type="date" value={draftFilters.createdTo ?? ''} onChange={(e) => setDraft({ createdTo: e.target.value })} />
      </Field>
    </>
  );

  const statusFilter = (
    <Select aria-label="Status" value={draftFilters.status} onChange={(e) => handleSelectCodStatus(e.target.value)}>
      <option value="">{t('All statuses', 'كل الحالات')}</option>
      {COD_PAGE_FILTER_OPTIONS.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {statusOptionLabel(opt.value)}
        </option>
      ))}
    </Select>
  );

  return (
    <Page>
      <PageHead
        title={t('COD', 'الدفع عند الاستلام')}
        subtitle={t('COD records with collection and payout status', 'سجلات COD مع حالة التحصيل والصرف')}
        actions={
          <ButtonGroup label={t('Export', 'تصدير')}>
            <Button icon="download" disabled={exportingKind !== null} onClick={() => runExport('xlsx')}>
              {exportLabel('xlsx', 'Export Excel', 'تصدير Excel')}
            </Button>
            <Button disabled={exportingKind !== null} onClick={() => runExport('csv')}>
              {exportLabel('csv', 'Export CSV', 'تصدير CSV')}
            </Button>
            <Button disabled={exportingKind !== null} onClick={() => setPdfOptionsOpen(true)}>
              {exportLabel('pdf', 'Export PDF', 'تصدير PDF')}
            </Button>
          </ButtonGroup>
        }
      />
      <SectionSubNavCard isArabic={isArabic} />

      <FilterBar
        search={{
          value: draftFilters.search ?? '',
          onChange: (v) => setDraft({ search: v }),
          placeholder: t('Search order, client, recipient…', 'بحث: الطلب، العميل، المستلم…'),
          label: t('Search', 'بحث'),
        }}
        quick={
          <>
            {statusFilter}
            <ClientFilterSelect
              label={t('Client', 'العميل')}
              allLabel={t('All clients', 'كل العملاء')}
              clients={companies}
              value={draftFilters.companyId ?? ''}
              onChange={(companyId) => setDraft({ companyId })}
            />
          </>
        }
        moreLabel={t('More filters', 'فلاتر أخرى')}
        moreCount={moreCount}
        onMore={() => setMoreOpen(true)}
        chips={chips}
        chipEditors={{
          status: () => statusFilter,
          client: (close) => (
          <ClientFilterSelect
            inTag
            label={t('Client', 'العميل')}
            allLabel={t('All clients', 'كل العملاء')}
            clients={companies}
            value={draftFilters.companyId ?? ''}
            onChange={(id) => {
              setDraft({ companyId: id });
              close();
            }}
          />
        ),
          from: () => datesFilter,
          to: () => datesFilter,
          min: () => amountFilter,
          max: () => amountFilter,
        }}
        resetLabel={t('Reset filters', 'إعادة تعيين الفلاتر')}
        onResetAll={resetFilters}
        removeLabel={(l) => t(`Remove ${l} filter`, `إزالة فلتر ${l}`)}
        resultCount={
          pagination.isInitialLoading ? null : t(`${pagination.serverPagination.total.toLocaleString('en-US')} records`, `${pagination.serverPagination.total.toLocaleString('en-US')} سجل`)
        }
      />

      <div className="ed-stack-sm">
        <StatusCards label={t('COD status', 'حالة COD')} items={codStatusItems} value={appliedFilters.status} onChange={handleSelectCodStatus} />
        {/* D-140: the cards and totals cover only COD of orders that are Delivered now. */}
        {counts?.byCurrency && (
          <p className="ed-cell-sub ed-num" data-testid="cod-amounts-line">
            {isArabic ? 'إجمالي التحصيل (الطلبات المسلّمة)' : 'COD total (delivered orders)'}: <Totals totals={amountsOf()} isArabic={isArabic} />
            {' · '}
            {isArabic ? 'مسوّى' : 'Settled'}: <Totals totals={amountsOf('settled')} isArabic={isArabic} />
          </p>
        )}
      </div>

      <DataTable
        columns={columns}
        rows={pagination.rows}
        rowKey={(row) => row.id}
        rowLabel={(row) => row.omsOrder?.orderNumber ?? row.id}
        toolbar={
          canChangeStatus ? (
            <span className="ed-btn-row" data-testid="cod-scan-actions">
              <span className="ed-toolbar-label">
                <Icon name="scan" />
                {t('Update by scan', 'تحديث بالمسح')}
              </span>
              {COD_SCAN_STATUSES.map((value) => (
                <Button key={value} size="sm" icon="qr" tone={scanTone[value]} onClick={() => setStatusScan(value)}>
                  {codStatusScanCopy(value, isArabic).button}
                </Button>
              ))}
            </span>
          ) : undefined
        }
        selection={{
          selected: selectedIds,
          onToggle: (id, on) =>
            setSelectedIds((prev) => {
              const next = new Set(prev);
              if (on) next.add(id);
              else next.delete(id);
              return next;
            }),
          onToggleAll: (on) =>
            setSelectedIds((prev) => {
              const next = new Set(prev);
              pageIds.forEach((id) => (on ? next.add(id) : next.delete(id)));
              return next;
            }),
        }}
        bulk={
          canChangeStatus ? (
            <>
              <Select
                size="sm"
                aria-label={isArabic ? 'حالة التحديد' : 'Bulk status'}
                value={bulkStatus}
                onChange={(e) => setBulkStatus(e.target.value as CodRecordStatus)}
              >
                {STAFF_COD_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {statusOptionLabel(opt.value)}
                  </option>
                ))}
              </Select>
              <Button
                size="sm"
                icon="check"
                tone={scanTone[bulkStatus] ?? 'info'}
                disabled={selectedIds.size === 0 || bulkStatusMut.isPending}
                onClick={() => {
                  if (bulkStatus === 'available' && !window.confirm(availableConfirmationText(selectedIds.size, isArabic))) {
                    return;
                  }
                  bulkStatusMut.mutate([...selectedIds]);
                }}
              >
                {isArabic ? `تغيير ${selectedIds.size}` : `Set ${selectedIds.size} selected`}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
                {t('Clear selection', 'إلغاء التحديد')}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
              {t('Clear selection', 'إلغاء التحديد')}
            </Button>
          )
        }
        loading={pagination.isInitialLoading}
        empty={<EmptyState icon="banknote" title={t('No COD records match the filters.', 'لا توجد سجلات COD تطابق الفلاتر.')} />}
        onRowClick={(row) => navigate(`/oms/cod/${row.id}`)}
        pager={pagination.serverPagination}
        labels={isArabic ? DATA_TABLE_LABELS_AR : DATA_TABLE_LABELS_EN}
      />
      {canChangeStatus ? (
        <p className="ed-cell-sub">
          {t(
            'Scan by QR: choose a status, then scan the waybills. Check the list and press Apply; nothing changes before that.',
            'المسح بالـ QR: اختر الحالة ثم امسح البوالص. راجع القائمة واضغط «تطبيق»؛ لا يتغير شيء قبل ذلك.',
          )}
        </p>
      ) : null}

      <Sheet
        open={moreOpen}
        title={t('More filters', 'فلاتر أخرى')}
        onClose={() => setMoreOpen(false)}
        closeLabel={t('Close', 'إغلاق')}
        footer={
          <Button variant="primary" onClick={() => setMoreOpen(false)}>
            {t('Done', 'تم')}
          </Button>
        }
      >
        {datesFilter}
        {amountFilter}
      </Sheet>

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

      <Modal
        open={pdfOptionsOpen}
        onClose={() => setPdfOptionsOpen(false)}
        title={t('Export PDF', 'تصدير PDF')}
        footer={
          <div className="ed-scope flex justify-end gap-2">
            <Button onClick={() => setPdfOptionsOpen(false)}>{t('Cancel', 'إلغاء')}</Button>
            <Button
              variant="primary"
              data-testid="cod-pdf-export"
              onClick={() => {
                setPdfOptionsOpen(false);
                runExport('pdf');
              }}
            >
              {exportLabel('pdf', 'Export PDF', 'تصدير PDF')}
            </Button>
          </div>
        }
      >
        <div className="ed-scope ed-stack-sm">
          <PdfLayoutFields value={pdfLayout} onChange={setPdfLayout} sorts={COD_PDF_SORTS} groups={COD_PDF_GROUPS} isArabic={isArabic} />
        </div>
      </Modal>
    </Page>
  );
}

/** Standalone OMS returns page — not under Reporting Center. */
const RETURN_TONE: Record<string, Tone> = {
  requested: 'fuchsia',
  approved: 'blue',
  completed: 'violet',
  cancelled: 'neutral',
  rejected: 'danger',
};

/** The cards, in order; '' is "All returns". */
const OMS_RETURN_CARD_STATUSES = ['', 'requested', 'approved', 'completed', 'rejected', 'cancelled'] as const;

export function OmsReturnsPage() {
  useClaimSectionNav();
  const isArabic = useIsArabic();
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [expressOpen, setExpressOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const { user } = useAuth();
  const canRollback =
    user?.role === 'super_admin' || user?.role === 'wh_manager' || user?.role === 'wh_operator';
  // M1-06 (D-136 d): OMS read-only reads returns only (no export, scan, create or selection).
  const isFixedReadOnly = isFixedReadOnlyRole(user?.role);
  const [rollbackTarget, setRollbackTarget] = useState<OmsReturn | null>(null);

  const statusOptions = useMemo(() => getReturnStatusOptions(isArabic), [isArabic]);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const { draftFilters, appliedFilters, setDraft, applyFilters, applyPatch, resetFilters } =
    useFilters(OMS_RETURNS_FILTER_DEFAULTS);
  useUrlFilters(OMS_RETURNS_FILTER_DEFAULTS, applyPatch);
  const returnsCompaniesQuery = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
  });
  const [exporting, setExporting] = useState(false);

  // Design system v5: filters apply on change; typed values settle for a moment first.
  useEffect(() => {
    if (JSON.stringify(draftFilters) === JSON.stringify(appliedFilters)) return;
    const id = window.setTimeout(() => applyFilters(), 350);
    return () => window.clearTimeout(id);
  }, [draftFilters, appliedFilters, applyFilters]);

  const listParams = useMemo(
    () => ({
      search: (appliedFilters.search ?? '').trim() || undefined,
      companyId: appliedFilters.companyId || undefined,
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

  const statusCounts = useStatusCounts({
    keyPrefix: ['oms-returns'],
    params: { ...listParams, status: undefined },
    statuses: OMS_RETURN_CARD_STATUSES,
    fetchTotal: async (status) =>
      (await OmsReturnsApi.list({ ...listParams, status: (status || undefined) as OmsReturn['status'] | undefined, offset: 0, limit: 1 })).total,
  });

  const returnsStatusItems: StatusCardItem[] = useMemo(() => {
    const countFor = (v: string) => statusCounts[v];
    return [
      { value: '', label: t('All returns', 'كل المرتجعات'), count: countFor(''), tone: 'neutral', icon: 'grid' },
      { value: 'requested', label: t('Pending receipt', 'بانتظار الاستلام'), count: countFor('requested'), tone: 'fuchsia', icon: 'undo' },
      { value: 'approved', label: t('Approved', 'معتمد'), count: countFor('approved'), tone: 'blue', icon: 'shield-check' },
      { value: 'completed', label: t('Received', 'مستلم'), count: countFor('completed'), tone: 'violet', icon: 'archive-restore' },
      { value: 'rejected', label: t('Rejected', 'مرفوض'), count: countFor('rejected'), tone: 'danger', icon: 'ban' },
      { value: 'cancelled', label: t('Cancelled', 'ملغي'), count: countFor('cancelled'), tone: 'neutral', icon: 'circle-x' },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pagination.total, pagination.isInitialLoading, appliedFilters.status, isArabic, statusCounts]);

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

  const pageIds = pagination.rows.map((r) => r.id);
  const selectedOrders = useMemo(
    () => pagination.rows.filter((r) => selectedIds.has(r.id)),
    [pagination.rows, selectedIds],
  );
  const confirmableSelected = useMemo(() => selectedOrders.filter(isConfirmableReturn), [selectedOrders]);

  const columns: DataColumn<OmsReturn>[] = [
    {
      key: 'return',
      label: t('Return #', 'رقم المرتجع'),
      render: (row) => (
        <span className="ed-cell-stack">
          <Link to={`/oms/returns/${row.id}`} className="ed-mono ed-link" onClick={(e) => e.stopPropagation()}>
            {row.returnNumber}
          </Link>
          <span className="ed-cell-sub" title={new Date(row.createdAt).toLocaleString()}>
            {relativeTime(row.createdAt, isArabic)}
          </span>
        </span>
      ),
    },
    {
      key: 'order',
      label: t('Order', 'الطلب'),
      render: (row) =>
        row.omsOrder ? (
          <Link to={`/orders/oms/${row.omsOrderId}`} className="ed-mono ed-link" onClick={(e) => e.stopPropagation()}>
            {row.omsOrder.orderNumber}
          </Link>
        ) : (
          '—'
        ),
    },
    { key: 'client', label: t('Client', 'العميل'), render: (row) => <b>{row.company?.name ?? '—'}</b> },
    {
      key: 'status',
      label: t('Status', 'الحالة'),
      render: (row) => <StatusPill tone={RETURN_TONE[row.status] ?? 'neutral'}>{getReturnStatusDisplay(row.status, isArabic)}</StatusPill>,
    },
    {
      key: 'reason',
      label: t('Reason', 'السبب'),
      render: (row) => (
        <span className="ed-cell-clamp" dir="auto" title={row.reason ?? undefined}>
          {row.reason ?? '—'}
        </span>
      ),
    },
  ];
  // M1-06: read-only roles get no selection (it only feeds bulk writes) and no write actions.
  const visibleColumns = columns;

  const chips: FilterChip[] = [];
  if (appliedFilters.status)
    chips.push({
      key: 'status',
      label: t('Status', 'الحالة'),
      value: getReturnStatusDisplay(appliedFilters.status, isArabic),
      onRemove: () => handleSelectReturnStatus(''),
    });
  if (appliedFilters.companyId)
    chips.push({
      key: 'client',
      label: t('Client', 'العميل'),
      value: returnsCompaniesQuery.data?.find((c) => c.id === appliedFilters.companyId)?.name ?? '…',
      onRemove: () => applyPatch({ companyId: '' }),
    });
  if (appliedFilters.createdFrom)
    chips.push({ key: 'from', label: t('Created from', 'من تاريخ'), value: appliedFilters.createdFrom, onRemove: () => applyPatch({ createdFrom: '' }) });
  if (appliedFilters.createdTo)
    chips.push({ key: 'to', label: t('Created to', 'إلى تاريخ'), value: appliedFilters.createdTo, onRemove: () => applyPatch({ createdTo: '' }) });
  const moreCount = (appliedFilters.createdFrom ? 1 : 0) + (appliedFilters.createdTo ? 1 : 0);

  const datesFilter = (
    <>
      <Field label={t('Created from', 'من تاريخ')} htmlFor="ret-filter-from">
        <Input id="ret-filter-from" type="date" value={draftFilters.createdFrom ?? ''} onChange={(e) => setDraft({ createdFrom: e.target.value })} />
      </Field>
      <Field label={t('Created to', 'إلى تاريخ')} htmlFor="ret-filter-to">
        <Input id="ret-filter-to" type="date" value={draftFilters.createdTo ?? ''} onChange={(e) => setDraft({ createdTo: e.target.value })} />
      </Field>
    </>
  );

  const statusFilter = (
    <Select aria-label={t('Status', 'الحالة')} value={draftFilters.status} onChange={(e) => handleSelectReturnStatus(e.target.value)}>
      {statusOptions.map((opt) => (
        <option key={opt.value || 'all'} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </Select>
  );

  return (
    <Page>
      <PageHead
        title={t('OMS returns', 'مرتجعات OMS')}
        subtitle={t('Commercial return requests for OMS orders', 'طلبات الإرجاع التجارية لطلبات OMS')}
        actions={
          isFixedReadOnly ? undefined : (
            <>
              <ButtonGroup label={t('Export', 'تصدير')}>
                <Button
                  icon="download"
                  disabled={exporting}
                  onClick={() => {
                    setExporting(true);
                    void Promise.resolve()
                      .then(() => OmsReturnsApi.exportExcel(withExportSelection(listParams, selectedIds, isArabic)))
                      .catch((e: Error) => toast.error(e.message))
                      .finally(() => setExporting(false));
                  }}
                >
                  {exporting ? t('Exporting…', 'جاري التصدير…') : exportCaption(t('Export Excel', 'تصدير إكسل'), selectedIds.size, isArabic)}
                </Button>
                <Button
                  disabled={exporting}
                  onClick={() => {
                    setExporting(true);
                    void Promise.resolve()
                      .then(() => OmsReturnsApi.exportExcel({ ...withExportSelection(listParams, selectedIds, isArabic), format: 'csv' }))
                      .catch((e: Error) => toast.error(e.message))
                      .finally(() => setExporting(false));
                  }}
                >
                  {exportCaption(t('Export CSV', 'تصدير CSV'), selectedIds.size, isArabic)}
                </Button>
              </ButtonGroup>
              <Button icon="send" onClick={() => setExpressOpen(true)}>
                {t('Express return', 'مرتجع سريع')}
              </Button>
              <Button variant="primary" icon="plus" onClick={() => setCreateOpen(true)}>
                {t('Create return', 'إنشاء مرتجع')}
              </Button>
            </>
          )
        }
      />
      <SectionSubNavCard isArabic={isArabic} />

      <FilterBar
        search={{
          value: draftFilters.search ?? '',
          onChange: (v) => setDraft({ search: v }),
          placeholder: t('Search return #, order, client…', 'بحث: المرتجع، الطلب، العميل…'),
          label: t('Search', 'بحث'),
        }}
        quick={
          <>
            {statusFilter}
            <ClientFilterSelect
              label={t('Client', 'العميل')}
              allLabel={t('All clients', 'كل العملاء')}
              clients={returnsCompaniesQuery.data}
              value={draftFilters.companyId ?? ''}
              onChange={(companyId) => setDraft({ companyId })}
            />
          </>
        }
        moreLabel={t('More filters', 'فلاتر أخرى')}
        moreCount={moreCount}
        onMore={() => setMoreOpen(true)}
        chips={chips}
        chipEditors={{
          status: () => statusFilter,
          client: (close) => (
          <ClientFilterSelect
            inTag
            label={t('Client', 'العميل')}
            allLabel={t('All clients', 'كل العملاء')}
            clients={returnsCompaniesQuery.data}
            value={draftFilters.companyId ?? ''}
            onChange={(id) => {
              setDraft({ companyId: id });
              close();
            }}
          />
        ),
          from: () => datesFilter,
          to: () => datesFilter,
        }}
        resetLabel={t('Reset filters', 'إعادة تعيين الفلاتر')}
        onResetAll={resetFilters}
        removeLabel={(l) => t(`Remove ${l} filter`, `إزالة فلتر ${l}`)}
        resultCount={
          pagination.isInitialLoading ? null : t(`${pagination.total.toLocaleString('en-US')} returns`, `${pagination.total.toLocaleString('en-US')} مرتجع`)
        }
      />

      <StatusCards label={t('Return status', 'حالة المرتجع')} items={returnsStatusItems} value={appliedFilters.status} onChange={handleSelectReturnStatus} />

      <DataTable
        columns={visibleColumns}
        rows={pagination.rows}
        rowKey={(row) => row.id}
        rowLabel={(row) => row.returnNumber}
        toolbar={
          isFixedReadOnly ? undefined : (
            <span className="ed-btn-row">
              <span className="ed-toolbar-label">
                <Icon name="scan" />
                {t('Update by scan', 'تحديث بالمسح')}
              </span>
              <Button size="sm" icon="qr" tone="violet" onClick={() => setScanOpen(true)}>
                {t('Confirm by scan (QR)', 'تأكيد عبر المسح (QR)')}
              </Button>
            </span>
          )
        }
        selection={
          isFixedReadOnly
            ? undefined
            : {
                selected: selectedIds,
                onToggle: (id, on) =>
                  setSelectedIds((prev) => {
                    const next = new Set(prev);
                    if (on) next.add(id);
                    else next.delete(id);
                    return next;
                  }),
                onToggleAll: (on) =>
                  setSelectedIds((prev) => {
                    const next = new Set(prev);
                    pageIds.forEach((id) => (on ? next.add(id) : next.delete(id)));
                    return next;
                  }),
              }
        }
        bulk={
          <>
            {confirmableSelected.length < selectedIds.size ? (
              <span className="ed-cell-sub">{t(`${confirmableSelected.length} can be confirmed`, `${confirmableSelected.length} قابل للتأكيد`)}</span>
            ) : null}
            <Button
              size="sm"
              tone="violet"
              icon="check-check"
              disabled={confirmableSelected.length === 0 || bulkConfirmMut.isPending}
              onClick={() => bulkConfirmMut.mutate(confirmableSelected.map((r) => r.id))}
            >
              {bulkConfirmMut.isPending
                ? t('Confirming…', 'جاري التأكيد…')
                : isArabic
                  ? `تأكيد ${confirmableSelected.length} مرتجع`
                  : `Confirm ${confirmableSelected.length} return${confirmableSelected.length === 1 ? '' : 's'}`}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
              {t('Clear selection', 'إلغاء التحديد')}
            </Button>
          </>
        }
        rowMenuLabel={t('Open actions', 'فتح الإجراءات')}
        rowMenu={(row) => {
          const items: RowMenuItem[] = [
            { key: 'open', label: t('Open return', 'فتح المرتجع'), icon: 'eye', onClick: () => navigate(`/oms/returns/${row.id}`) },
          ];
          if (row.omsOrder) items.push({ key: 'order', label: t('Open order', 'فتح الطلب'), icon: 'package', onClick: () => navigate(`/orders/oms/${row.omsOrderId}`) });
          if (!isFixedReadOnly && isConfirmableReturn(row))
            items.push({
              key: 'confirm',
              label: t('Confirm receipt', 'تأكيد الاستلام'),
              icon: 'check',
              disabled: confirmMut.isPending,
              onClick: () => confirmMut.mutate(row.id),
            });
          if (!isFixedReadOnly && row.status === 'completed' && canRollback)
            items.push({ key: 'rollback', label: t('Roll back receipt', 'التراجع عن الاستلام'), icon: 'rotate-ccw', danger: true, onClick: () => setRollbackTarget(row) });
          return items;
        }}
        loading={pagination.isInitialLoading}
        empty={<EmptyState icon="archive-restore" title={t('No OMS returns match the filters.', 'لا توجد مرتجعات تطابق الفلاتر.')} />}
        onRowClick={(row) => navigate(`/oms/returns/${row.id}`)}
        pager={pagination.serverPagination}
        labels={isArabic ? DATA_TABLE_LABELS_AR : DATA_TABLE_LABELS_EN}
      />

      <Sheet
        open={moreOpen}
        title={t('More filters', 'فلاتر أخرى')}
        onClose={() => setMoreOpen(false)}
        closeLabel={t('Close', 'إغلاق')}
        footer={
          <Button variant="primary" onClick={() => setMoreOpen(false)}>
            {t('Done', 'تم')}
          </Button>
        }
      >
        {datesFilter}
      </Sheet>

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

      <Modal
        open={Boolean(rollbackTarget)}
        onClose={() => setRollbackTarget(null)}
        title={isArabic ? 'تأكيد التراجع عن استلام المرتجع (Rollback)' : 'Confirm Return Rollback'}
      >
        {rollbackTarget ? (
          <div className="ed-scope ed-stack-sm">
            <Alert tone="warning" title={t('Warning: Inventory will be reversed and return cancelled', 'تنبيه: سيتم عكس المخزون وإلغاء الاستلام')}>
              {isArabic
                ? `سيتم سحب كامل الكمية المستلمة في المرتجع (${rollbackTarget.returnNumber}) من موقع المرتجعات بحركة تعويضية في السجل، وإعادة الطلب (${rollbackTarget.omsOrder?.orderNumber ?? rollbackTarget.omsOrderId}) لدورة الشحن.`
                : `The received quantities for return (${rollbackTarget.returnNumber}) will be deducted from the Returns location with a compensating ledger entry, and the order (${rollbackTarget.omsOrder?.orderNumber ?? rollbackTarget.omsOrderId}) will return to the shipping workflow.`}
            </Alert>
            <p className="ed-cell-sub">
              {t(
                'Please ensure that the inventory is still untouched in the Returns location and has not been transferred or allocated to another order.',
                'يرجى التأكد من أن البضاعة ما زالت موجودة في موقع المرتجعات ولم يتم نقلها أو صرفها لطلب آخر.',
              )}
            </p>
            <div className="ed-btn-row ed-btn-row-end">
              <Button onClick={() => setRollbackTarget(null)}>{t('Cancel', 'إلغاء')}</Button>
              <Button
                tone="info"
                icon="truck"
                disabled={rollbackMut.isPending}
                onClick={() => rollbackMut.mutate({ id: rollbackTarget.id, targetStatus: 'out_for_delivery' })}
              >
                {t('Reship (Out for Delivery)', 'إعادة الإرسال مع الناقل (خارج للتسليم)')}
              </Button>
              <Button
                tone="teal"
                icon="package-check"
                disabled={rollbackMut.isPending}
                onClick={() => rollbackMut.mutate({ id: rollbackTarget.id, targetStatus: 'ready_to_ship' })}
              >
                {t('Ready to Ship', 'إعادة لتجهيز الشحن (جاهز للشحن)')}
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </Page>
  );
}
