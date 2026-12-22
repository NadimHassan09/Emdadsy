import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import {
  Alert,
} from '@ds';
import { StatusCards, type StatusCardItem } from '@ds5';
import { useStatusCounts } from '../../hooks/useStatusCounts';
import { CompaniesApi } from '../../api/companies';
import { ReturnsApi, type ReturnOrderListItem, type ReturnOrderStatus } from '../../api/returns';
import { Button as DsButton, Field, FilterBar, Input, Sheet, type FilterChip } from '@ds5';
import { AdminListPageShell } from '../../components/AdminListPageShell';
import { Button } from '../../components/Button';
import { Column, DataTable } from '../../components/DataTable';
import { NewReturnModal } from '../../components/returns/NewReturnModal';
import { ServerPaginationBar } from '../../components/ServerPaginationBar';
import { StatusBadge } from '../../components/StatusBadge';
import { useToast } from '../../components/ToastProvider';
import { QK } from '../../constants/query-keys';
import { useDefaultWarehouseId } from '../../hooks/useDefaultWarehouse';
import { useFilters } from '../../hooks/useFilters';
import { useUrlFilters } from '../../hooks/useUrlFilters';
import {
  TASK_LIST_DEFAULT_PAGE_SIZE,
  useServerPagination,
} from '../../hooks/useServerPagination';
import { useTenantCompanyId } from '../../hooks/useTenantCompanyId';
import {
  formatReturnListDisposition,
  formatReturnListQuantities,
} from '../../lib/return-list-summary';
import { ClientFilterSelect } from '../../components/ClientFilterSelect';

type FilterDraft = {
  companyId: string;
  status: string;
  orderSearch: string;
  createdFrom: string;
  createdTo: string;
};

function formatDt(iso: string | null | undefined, locale: string): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** The cards, in order; '' is "All". */
const RETURN_CARD_STATUSES = ['', 'draft', 'confirmed', 'receiving', 'inspecting', 'completed', 'cancelled'] as const;

export function ReturnsListPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const locale = isArabic ? 'ar-SY' : 'en-GB';

  const { warehouseId: wid } = useDefaultWarehouseId();
  const tenantCompanyId = useTenantCompanyId();
  const [createOpen, setCreateOpen] = useState(false);

  const initial = useMemo<FilterDraft>(
    () => ({ companyId: '', status: '', orderSearch: '', createdFrom: '', createdTo: '' }),
    [],
  );
  const { draftFilters, appliedFilters, setDraft, applyFilters, applyPatch, resetFilters } =
    useFilters(initial);
  useUrlFilters(initial, applyPatch);

  // v5: filters apply on change; typed search is debounced 350ms.
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => {
    if (draftFilters.orderSearch === appliedFilters.orderSearch) return;
    const timer = window.setTimeout(applyFilters, 350);
    return () => window.clearTimeout(timer);
  }, [draftFilters.orderSearch, appliedFilters.orderSearch, applyFilters]);

  const effectiveCompanyId = appliedFilters.companyId || tenantCompanyId || undefined;

  const companiesQuery = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
  });

  // Strictly show standalone outbound returns only (OMS returns live under /oms/returns).
  const listParams = useMemo(
    () => ({
      companyId: effectiveCompanyId,
      status: (appliedFilters.status as ReturnOrderStatus) || undefined,
      orderSearch: appliedFilters.orderSearch.trim() || undefined,
      createdFrom: appliedFilters.createdFrom || undefined,
      createdTo: appliedFilters.createdTo || undefined,
      source: 'outbound' as const,
    }),
    [appliedFilters, effectiveCompanyId],
  );

  const pagination = useServerPagination<ReturnOrderListItem>({
    filterKey: listParams,
    queryKey: QK.returns.list(listParams),
    fetchPage: (offset, limit) => ReturnsApi.list({ ...listParams, offset, limit }),
    enabled: true,
    defaultPageSize: TASK_LIST_DEFAULT_PAGE_SIZE,
  });

  const createMut = useMutation({
    mutationFn: ReturnsApi.create,
    onSuccess: (order) => {
      toast.success(t('Outbound order return created.', 'تم إنشاء إرجاع أمر الصادر.'));
      qc.invalidateQueries({ queryKey: ['return-orders', 'list'], exact: false });
      setCreateOpen(false);
      navigate(`/returns/${order.id}`);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const cols: Column<ReturnOrderListItem>[] = useMemo(
    () => [
      {
        header: t('Return #', 'رقم الإرجاع'),
        accessor: (r) => (
          <Link to={`/returns/${r.id}`} className="font-mono text-xs font-semibold text-text-link hover:underline">
            {r.orderNumber}
          </Link>
        ),
        width: '120px',
      },
      {
        header: t('Client', 'العميل'),
        accessor: (r) => <span className="text-xs font-medium">{r.company?.name ?? '—'}</span>,
        width: '130px',
      },
      {
        header: t('Status', 'الحالة'),
        accessor: (r) => <StatusBadge status={r.status} />,
        width: '110px',
      },
      {
        header: t('Products', 'المنتجات'),
        accessor: (r) => (
          <span className="text-xs text-text-body" title={r.summary?.productSummary}>
            {r.summary?.productSummary ?? '—'}
          </span>
        ),
        width: '140px',
      },
      {
        header: t('Qty', 'الكمية'),
        accessor: (r) => (
          <span className="font-mono text-xs text-text-body">
            {formatReturnListQuantities(r.summary)}
          </span>
        ),
        width: '96px',
        className: 'text-end',
      },
      {
        header: t('Outbound', 'الصادر'),
        accessor: (r) =>
          r.originalOutbound ? (
            <Link
              to={`/orders/outbound/${r.originalOutbound.id}`}
              className="font-mono text-[11px] text-text-link hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              {r.originalOutbound.orderNumber}
            </Link>
          ) : (
            '—'
          ),
        width: '110px',
      },
      {
        header: t('Disposition', 'التصرف'),
        accessor: (r) => (
          <span className="text-xs text-text-body">
            {formatReturnListDisposition(r.summary, isArabic)}
          </span>
        ),
        width: '100px',
      },
      {
        header: t('Created', 'أُنشئ'),
        accessor: (r) => (
          <span className="whitespace-nowrap text-[11px] text-text-body">{formatDt(r.createdAt, locale)}</span>
        ),
        width: '120px',
      },
      {
        header: t('Processed', 'معالج'),
        accessor: (r) => (
          <span className="whitespace-nowrap text-[11px] text-text-body">{formatDt(r.completedAt, locale)}</span>
        ),
        width: '120px',
      },
      {
        header: '',
        accessor: (r) => {
          const canProcess =
            r.status === 'confirmed' ||
            r.status === 'receiving' ||
            r.status === 'inspecting';
          if (!canProcess) return null;
          return (
            <Link to={`/returns/${r.id}/process`} onClick={(e) => e.stopPropagation()}>
              <Button variant="primary" className="!px-2 !py-1 text-xs">
                {t('Process', 'معالجة')}
              </Button>
            </Link>
          );
        },
        width: '88px',
        className: 'text-end',
      },
    ],
    [isArabic, locale],
  );

  const statusCounts = useStatusCounts({
    keyPrefix: ['return-orders', 'list'],
    params: { ...listParams, status: undefined },
    statuses: RETURN_CARD_STATUSES,
    fetchTotal: async (status) =>
      (await ReturnsApi.list({ ...listParams, status: (status as ReturnOrderStatus) || undefined, offset: 0, limit: 1 })).total,
  });

  const statusItems: StatusCardItem[] = [
    { value: '', label: t('All', 'الكل'), count: statusCounts[''], tone: 'neutral', icon: 'grid' },
    { value: 'draft', label: t('Draft', 'مسودة'), count: statusCounts.draft, tone: 'neutral', icon: 'file-pen' },
    { value: 'confirmed', label: t('Confirmed', 'مؤكد'), count: statusCounts.confirmed, tone: 'blue', icon: 'circle-check' },
    { value: 'receiving', label: t('Receiving', 'استلام'), count: statusCounts.receiving, tone: 'teal', icon: 'package-open' },
    { value: 'inspecting', label: t('Inspecting', 'فحص'), count: statusCounts.inspecting, tone: 'warning', icon: 'search' },
    { value: 'completed', label: t('Completed', 'مكتمل'), count: statusCounts.completed, tone: 'success', icon: 'package-check' },
    { value: 'cancelled', label: t('Cancelled', 'ملغي'), count: statusCounts.cancelled, tone: 'danger', icon: 'circle-x' },
  ];

  const handleSelectStatus = (newStatus: string) => {
    applyPatch({ status: newStatus });
    setDraft((prev) => ({ ...prev, status: newStatus }));
  };

  const pagerLabels = {
    previous: t('Previous', 'السابق'),
    next: t('Next', 'التالي'),
    rowsPerPageAria: t('Rows per page', 'صفوف لكل صفحة'),
    rowsSuffix: t('rows', 'صفوف'),
    ofWord: t('of', 'من'),
    resultsSuffix: t('results', 'نتيجة'),
  };

  const createButton = (
    <DsButton variant="primary" onClick={() => setCreateOpen(true)} disabled={!wid}>
      {t('+ New outbound return', '+ إرجاع صادر جديد')}
    </DsButton>
  );

  const moreChips = [
    appliedFilters.companyId
      ? {
          key: 'companyId',
          label: t('Client', 'العميل'),
          value:
            companiesQuery.data?.find((c) => c.id === appliedFilters.companyId)?.name ??
            appliedFilters.companyId,
          onRemove: () => applyPatch({ companyId: '' }),
        }
      : null,
    appliedFilters.createdFrom
      ? {
          key: 'createdFrom',
          label: t('Created from', 'من تاريخ'),
          value: appliedFilters.createdFrom,
          onRemove: () => applyPatch({ createdFrom: '' }),
        }
      : null,
    appliedFilters.createdTo
      ? {
          key: 'createdTo',
          label: t('Created to', 'إلى تاريخ'),
          value: appliedFilters.createdTo,
          onRemove: () => applyPatch({ createdTo: '' }),
        }
      : null,
  ].filter(Boolean) as FilterChip[];

  const datesFilter = (
    <>
      <Field label={t('Created from', 'من تاريخ')} htmlFor="returns-created-from">
        <Input
          id="returns-created-from"
          type="date"
          value={appliedFilters.createdFrom}
          onChange={(e) => applyPatch({ createdFrom: e.target.value })}
        />
      </Field>
      <Field label={t('Created to', 'إلى تاريخ')} htmlFor="returns-created-to">
        <Input
          id="returns-created-to"
          type="date"
          value={appliedFilters.createdTo}
          onChange={(e) => applyPatch({ createdTo: e.target.value })}
        />
      </Field>
    </>
  );

  return (
    <AdminListPageShell
      icon="fa-rotate-left"
      title={t('Outbound Order Returns', 'مرتجعات أوامر الصادر')}
      subtitle={t(
        'Receive, inspect, and restock standalone warehouse outbound order returns (OMS orders are returned in OMS Returns).',
        'استلام وفحص وإعادة مخزون مرتجعات أوامر الصادر المستقلة (طلبيات OMS تُرجع من مرتجعات OMS).',
      )}
      isArabic={isArabic}
      actions={createButton}
    >
      <div className="mb-4">
        <StatusCards
          label={t('Return statuses', 'حالات المرتجعات')}
          items={statusItems}
          value={appliedFilters.status}
          onChange={handleSelectStatus}
        />
      </div>

      <div className="mb-4">
        <FilterBar
          search={{
            value: draftFilters.orderSearch,
            onChange: (value) => setDraft({ orderSearch: value }),
            label: t('Search', 'بحث'),
            placeholder: t('Return #, reference…', 'رقم الإرجاع، مرجع…'),
          }}
          moreLabel={t('More filters', 'فلاتر إضافية')}
          moreCount={moreChips.length}
          onMore={() => setMoreOpen(true)}
          chips={moreChips}
          chipEditors={{
            companyId: (close) => (
          <ClientFilterSelect
            inTag
            label={t('Client', 'العميل')}
            allLabel={t('All clients', 'كل العملاء')}
            clients={companiesQuery.data}
            value={appliedFilters.companyId}
            onChange={(id) => {
              applyPatch({ companyId: id });
              close();
            }}
          />
        ),
            createdFrom: () => datesFilter,
            createdTo: () => datesFilter,
          }}
          resetLabel={t('Reset filters', 'إعادة تعيين الفلاتر')}
          onResetAll={resetFilters}
        />
      </div>
      <Sheet open={moreOpen} title={t('More filters', 'فلاتر إضافية')} onClose={() => setMoreOpen(false)}>
        <div className="ed-stack">
          <Field label={t('Client', 'العميل')} htmlFor="returns-client">
            <ClientFilterSelect
              id="returns-client"
              label={t('Client', 'العميل')}
              allLabel={t('All clients', 'كل العملاء')}
              clients={companiesQuery.data}
              value={appliedFilters.companyId}
              onChange={(id) => applyPatch({ companyId: id })}
            />
          </Field>
          {datesFilter}
        </div>
      </Sheet>

      {pagination.isError ? (
        <Alert
          variant="error"
          title={t('Could not load outbound order returns', 'تعذر تحميل مرتجعات أوامر الصادر')}
          description={(pagination.error as Error).message}
          className="mb-4"
        />
      ) : null}

      <div className="hidden md:block">
        <DataTable
          columns={cols}
          rows={pagination.rows}
          rowKey={(r) => r.id}
          loading={pagination.isInitialLoading}
          onRowClick={(r) => navigate(`/returns/${r.id}`)}
          serverPagination={pagination.serverPagination}
          empty={t('No outbound order returns match the filters.', 'لا توجد مرتجعات أوامر صادر مطابقة.')}
        />
      </div>

      <div className="space-y-2 md:hidden">
        {pagination.rows.map((r) => (
          <article
            key={r.id}
            className="ed-card p-3"
          >
            <div className="flex items-start justify-between gap-2">
              <Link to={`/returns/${r.id}`} className="font-mono text-sm font-semibold text-text-link">
                {r.orderNumber}
              </Link>
              <StatusBadge status={r.status} />
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-text-body">
              <div className="col-span-2">
                <dt className="text-text-faint">{t('Client', 'العميل')}</dt>
                <dd>{r.company?.name ?? '—'}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-text-faint">{t('Products', 'المنتجات')}</dt>
                <dd>{r.summary?.productSummary ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-text-faint">{t('Qty', 'الكمية')}</dt>
                <dd className="font-mono">{formatReturnListQuantities(r.summary)}</dd>
              </div>
              <div>
                <dt className="text-text-faint">{t('Disposition', 'التصرف')}</dt>
                <dd>{formatReturnListDisposition(r.summary, isArabic)}</dd>
              </div>
              <div>
                <dt className="text-text-faint">{t('Outbound', 'الصادر')}</dt>
                <dd>{r.originalOutbound?.orderNumber ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-text-faint">{t('Created', 'أُنشئ')}</dt>
                <dd>{formatDt(r.createdAt, locale)}</dd>
              </div>
              <div>
                <dt className="text-text-faint">{t('Processed', 'معالج')}</dt>
                <dd>{formatDt(r.completedAt, locale)}</dd>
              </div>
            </dl>
            <div className="mt-3 flex gap-2">
              <Link to={`/returns/${r.id}`} className="flex-1">
                <Button variant="ghost" className="w-full !py-2 text-xs">
                  {t('Details', 'التفاصيل')}
                </Button>
              </Link>
              {(r.status === 'confirmed' ||
                r.status === 'receiving' ||
                r.status === 'inspecting') && (
                <Link to={`/returns/${r.id}/process`} className="flex-1">
                  <Button variant="primary" className="w-full !py-2 text-xs">
                    {t('Process', 'معالجة')}
                  </Button>
                </Link>
              )}
            </div>
          </article>
        ))}
        {pagination.rows.length === 0 && !pagination.isInitialLoading ? (
          <p className="text-center text-sm text-text-muted">
            {t('No outbound order returns found.', 'لا توجد مرتجعات أوامر صادر.')}
          </p>
        ) : null}
        {pagination.total > 0 ? (
          <ServerPaginationBar
            pagination={pagination.serverPagination}
            loading={pagination.isFetching}
            labels={pagerLabels}
            className="mt-3"
          />
        ) : null}
      </div>

      <NewReturnModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        loading={createMut.isPending}
        warehouseId={wid ?? ''}
        defaultCompanyId={appliedFilters.companyId || tenantCompanyId || ''}
        onSubmit={(input) => createMut.mutate(input)}
        isArabic={isArabic}
      />
    </AdminListPageShell>
  );
}
