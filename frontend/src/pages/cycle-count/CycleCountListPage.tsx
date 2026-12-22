import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { Alert } from '@ds';
import { Button as DsButton, Field, FilterBar, Input, Select, Sheet, StatusPill, type FilterChip } from '@ds5';
import { CompaniesApi } from '../../api/companies';
import {
  CycleCountApi,
  type CycleCountListItem,
  type CycleCountProductHistoryRow,
  type CycleCountProductSchedule,
  type CycleCountStatus,
} from '../../api/cycle-count';
import { WorkersApi } from '../../api/workers';
import { useAuth } from '../../auth/AuthContext';
import { AdminListPageShell } from '../../components/AdminListPageShell';
import { Button } from '../../components/Button';
import { Column, DataTable } from '../../components/DataTable';
import { CycleCountSchedulesModal } from '../../components/cycle-count/CycleCountSchedulesModal';
import { NewCycleCountModal } from '../../components/cycle-count/NewCycleCountModal';
import { PillSubNav } from '../../components/PillSubNav';
import { StatusBadge } from '../../components/StatusBadge';
import { useToast } from '../../components/ToastProvider';
import { QK } from '../../constants/query-keys';
import { useDefaultWarehouseId } from '../../hooks/useDefaultWarehouse';
import { useFilters } from '../../hooks/useFilters';
import {
  TASK_LIST_DEFAULT_PAGE_SIZE,
  useServerPagination,
} from '../../hooks/useServerPagination';
import { useTenantCompanyId } from '../../hooks/useTenantCompanyId';
import {
  formatAleppoDateTime,
  formatCurrentAleppoTime,
  formatScheduleTime,
} from '../../lib/m1-04-cycle-count-helpers';
import { isOperatorRole } from '../../lib/rbac';
import { ClientFilterSelect } from '../../components/ClientFilterSelect';

type Tab = 'sessions' | 'schedule';

type FilterDraft = {
  companyId: string;
  status: string;
  assignedWorkerId: string;
  overdueOnly: string;
  discrepancyOnly: string;
  dateFrom: string;
  dateTo: string;
};

function isOverdue(nextDueAt: string | null | undefined): boolean {
  if (!nextDueAt) return false;
  return new Date(nextDueAt).getTime() < Date.now();
}

function hasDiscrepancy(count: CycleCountListItem): boolean {
  return count.status === 'pending_review';
}

export function CycleCountListPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const isOperator = isOperatorRole(user?.role);
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);

  const { warehouseId: wid } = useDefaultWarehouseId();
  const tenantCompanyId = useTenantCompanyId();
  const [tab, setTab] = useState<Tab>('sessions');
  const [createOpen, setCreateOpen] = useState(false);
  const [schedulesOpen, setSchedulesOpen] = useState(false);
  const [aleppoClock, setAleppoClock] = useState(() => formatCurrentAleppoTime());

  useEffect(() => {
    if (tab !== 'schedule') return;
    setAleppoClock(formatCurrentAleppoTime());
    const id = window.setInterval(() => setAleppoClock(formatCurrentAleppoTime()), 1000);
    return () => window.clearInterval(id);
  }, [tab]);

  const initial = useMemo<FilterDraft>(
    () => ({
      companyId: '',
      status: '',
      assignedWorkerId: '',
      overdueOnly: '',
      discrepancyOnly: '',
      dateFrom: '',
      dateTo: '',
    }),
    [],
  );

  // v5: filters apply on change.
  const { appliedFilters, applyPatch, resetFilters } = useFilters(initial);
  const [moreOpen, setMoreOpen] = useState(false);

  const effectiveCompanyId = appliedFilters.companyId || tenantCompanyId || undefined;

  const companiesQuery = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
  });

  const sessionListParams = useMemo(() => {
    const params: Record<string, string | undefined> = {
      companyId: effectiveCompanyId,
      warehouseId: wid || undefined,
    };
    if (appliedFilters.discrepancyOnly === 'yes') {
      params.discrepancyOnly = 'yes';
    } else if (appliedFilters.status) {
      params.status = appliedFilters.status;
    }
    if (appliedFilters.assignedWorkerId) params.assignedWorkerId = appliedFilters.assignedWorkerId;
    if (appliedFilters.dateFrom) params.createdFrom = appliedFilters.dateFrom;
    if (appliedFilters.dateTo) params.createdTo = appliedFilters.dateTo;
    return params;
  }, [appliedFilters, effectiveCompanyId, wid]);

  const scheduleListParams = useMemo(() => {
    const params: Record<string, string | undefined> = {
      companyId: effectiveCompanyId,
      warehouseId: wid || undefined,
    };
    if (appliedFilters.overdueOnly === 'yes') params.overdueOnly = 'yes';
    if (appliedFilters.dateFrom) params.lastCountedFrom = appliedFilters.dateFrom;
    if (appliedFilters.dateTo) params.lastCountedTo = appliedFilters.dateTo;
    return params;
  }, [appliedFilters, effectiveCompanyId, wid]);

  const countsPagination = useServerPagination<CycleCountListItem>({
    filterKey: sessionListParams,
    queryKey: QK.cycleCount.list(sessionListParams),
    fetchPage: (offset, limit) =>
      CycleCountApi.listCounts({
        ...sessionListParams,
        status: sessionListParams.status as CycleCountStatus | undefined,
        offset,
        limit,
      }),
    enabled: !!wid && tab === 'sessions',
    defaultPageSize: TASK_LIST_DEFAULT_PAGE_SIZE,
  });

  const historyPagination = useServerPagination<CycleCountProductHistoryRow>({
    filterKey: scheduleListParams,
    queryKey: QK.cycleCount.productHistory(wid ?? '', scheduleListParams),
    fetchPage: (offset, limit) =>
      CycleCountApi.listProductHistory({
        warehouseId: wid!,
        companyId: effectiveCompanyId,
        overdueOnly: scheduleListParams.overdueOnly,
        lastCountedFrom: scheduleListParams.lastCountedFrom,
        lastCountedTo: scheduleListParams.lastCountedTo,
        offset,
        limit,
      }),
    enabled: !!wid && tab === 'schedule',
    defaultPageSize: TASK_LIST_DEFAULT_PAGE_SIZE,
  });

  const scheduleQuery = useQuery({
    queryKey: QK.cycleCount.schedules(effectiveCompanyId || wid || 'all'),
    queryFn: () => CycleCountApi.listSchedules(effectiveCompanyId),
    enabled: !!wid,
    staleTime: 60_000,
  });

  const productSchedulesQuery = useQuery({
    queryKey: QK.cycleCount.productSchedules(effectiveCompanyId || 'all', wid || 'all'),
    queryFn: () =>
      CycleCountApi.listProductSchedules({
        companyId: effectiveCompanyId,
        warehouseId: wid || undefined,
      }),
    enabled: !!wid && tab === 'schedule',
    staleTime: 30_000,
  });

  const deleteProductScheduleMut = useMutation({
    mutationFn: CycleCountApi.deleteProductSchedule,
    onSuccess: () => {
      toast.success(t('Product schedule removed.', 'تم حذف جدول المنتج.'));
      qc.invalidateQueries({ queryKey: QK.cycleCount.all });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const workersQuery = useQuery({
    queryKey: [...QK.workers.all, wid, effectiveCompanyId],
    queryFn: () =>
      WorkersApi.list({
        warehouseId: wid || undefined,
        companyId: effectiveCompanyId,
      }),
    enabled: !!wid,
    staleTime: 5 * 60_000,
  });

  const createMut = useMutation({
    mutationFn: CycleCountApi.createCount,
    onSuccess: (created) => {
      toast.success(t('Cycle count created.', 'تم إنشاء جلسة الجرد.'));
      qc.invalidateQueries({ queryKey: QK.cycleCount.all });
      setCreateOpen(false);
      navigate(`/cycle-count/${created.id}`);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const intervalByCompanyWh = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of scheduleQuery.data ?? []) {
      m.set(`${s.companyId}:${s.warehouseId}`, s.intervalDays);
    }
    return m;
  }, [scheduleQuery.data]);

  const sessionCols: Column<CycleCountListItem>[] = [
    {
      header: t('Client', 'العميل'),
      accessor: (r) => <span className="font-medium">{r.company?.name ?? '—'}</span>,
      width: '150px',
    },
    {
      header: t('Warehouse', 'المستودع'),
      accessor: (r) => (
        <span className="font-mono text-xs">{r.warehouse?.code ?? r.warehouse?.name ?? '—'}</span>
      ),
      width: '100px',
    },
    {
      header: t('Status', 'الحالة'),
      accessor: (r) => <StatusBadge status={r.status} />,
      width: '130px',
    },
    {
      header: t('Lines', 'البنود'),
      accessor: (r) => <span className="font-mono text-xs">{r._count?.lines ?? 0}</span>,
      width: '64px',
      className: 'text-end',
    },
    {
      header: t('Discrepancy', 'فرق'),
      accessor: (r) =>
        hasDiscrepancy(r) ? (
          <StatusPill tone="warning">{t('Review', 'مراجعة')}</StatusPill>
        ) : (
          <span className="text-text-faint">—</span>
        ),
      width: '88px',
    },
    {
      header: t('Assigned', 'المكلف'),
      accessor: (r) => r.assignedWorker?.displayName ?? '—',
      width: '130px',
    },
    {
      header: t('Interval', 'الفترة'),
      accessor: (r) => {
        const d =
          r.schedule?.intervalDays ??
          intervalByCompanyWh.get(`${r.companyId}:${r.warehouseId}`);
        return d ? `${d}d` : '30d';
      },
      width: '72px',
    },
    {
      header: t('Created', 'تاريخ الإنشاء'),
      accessor: (r) => new Date(r.createdAt).toLocaleDateString(),
      width: '110px',
    },
    {
      header: t('Source', 'المصدر'),
      accessor: (r) => <span className="text-xs capitalize">{r.source}</span>,
      width: '88px',
    },
  ];

  const scheduleCols: Column<CycleCountProductHistoryRow>[] = [
    {
      header: t('Product', 'المنتج'),
      accessor: (r) => (
        <div>
          <div className="font-medium text-text-strong">{r.product.name}</div>
          <div className="font-mono text-[11px] text-text-muted">{r.product.sku}</div>
        </div>
      ),
      width: '200px',
    },
    {
      header: t('Last count', 'آخر جرد'),
      accessor: (r) => new Date(r.lastCountedAt).toLocaleDateString(),
      width: '110px',
    },
    {
      header: t('Next due', 'الاستحقاق'),
      accessor: (r) => {
        if (!r.nextDueAt) return '—';
        const overdue = isOverdue(r.nextDueAt);
        return (
          <span className={overdue ? 'font-semibold text-status-error-fg' : ''}>
            {new Date(r.nextDueAt).toLocaleDateString()}
            {overdue ? ` (${t('overdue', 'متأخر')})` : ''}
          </span>
        );
      },
      width: '140px',
    },
    {
      header: t('Status', 'الحالة'),
      accessor: (r) => (
        <StatusBadge status={isOverdue(r.nextDueAt) ? 'pending_review' : 'scheduled'} />
      ),
      width: '120px',
    },
    {
      header: t('Recurrence', 'التكرار'),
      accessor: (r) => {
        const d = intervalByCompanyWh.get(`${r.companyId}:${r.warehouseId}`) ?? 30;
        return `${d} ${t('days', 'يوم')}`;
      },
      width: '100px',
    },
    {
      header: t('Counts', 'مرات'),
      accessor: (r) => <span className="font-mono text-xs">{r.completionCount}</span>,
      width: '64px',
      className: 'text-end',
    },
  ];

  const workerOptions = [
    { value: '', label: t('All workers', 'كل العمال') },
    ...(workersQuery.data ?? []).map((w) => ({ value: w.id, label: w.displayName })),
  ];

  const statusOptions = [
    { value: '', label: t('All statuses', 'كل الحالات') },
    { value: 'scheduled', label: t('Scheduled', 'مجدول') },
    { value: 'in_progress', label: t('In progress', 'قيد التنفيذ') },
    { value: 'pending_review', label: t('Pending review', 'بانتظار المراجعة') },
    { value: 'completed', label: t('Completed', 'مكتمل') },
    { value: 'cancelled', label: t('Cancelled', 'ملغي') },
  ];

  const yesNo = [
    { value: '', label: t('Any', 'الكل') },
    { value: 'yes', label: t('Yes', 'نعم') },
  ];

  const activeError = tab === 'sessions' ? countsPagination.error : historyPagination.error;
  const hasError = tab === 'sessions' ? countsPagination.isError : historyPagination.isError;

  const headerActions = !isOperator ? (
    <div className="flex flex-wrap gap-2">
      <DsButton icon="calendar" onClick={() => setSchedulesOpen(true)} disabled={!wid}>
        {t('Schedules', 'الجداول')}
      </DsButton>
      <DsButton variant="primary" onClick={() => setCreateOpen(true)} disabled={!wid}>
        {t('+ New cycle count', '+ جلسة جرد جديدة')}
      </DsButton>
    </div>
  ) : undefined;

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
    appliedFilters.dateFrom
      ? {
          key: 'dateFrom',
          label: t('Date from', 'من تاريخ'),
          value: appliedFilters.dateFrom,
          onRemove: () => applyPatch({ dateFrom: '' }),
        }
      : null,
    appliedFilters.dateTo
      ? {
          key: 'dateTo',
          label: t('Date to', 'إلى تاريخ'),
          value: appliedFilters.dateTo,
          onRemove: () => applyPatch({ dateTo: '' }),
        }
      : null,
  ].filter(Boolean) as FilterChip[];

  const quickSelect = (
    name: string,
    label: string,
    value: string,
    options: { value: string; label: string }[],
    onChange: (value: string) => void,
    prefix = false,
  ) => (
    <Select aria-label={label} name={name} value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {prefix ? `${label}: ${o.label}` : o.label}
        </option>
      ))}
    </Select>
  );

  const datesFilter = (
    <>
      <Field label={t('Date from', 'من تاريخ')} htmlFor="cc-date-from">
        <Input
          id="cc-date-from"
          type="date"
          value={appliedFilters.dateFrom}
          onChange={(e) => applyPatch({ dateFrom: e.target.value })}
        />
      </Field>
      <Field label={t('Date to', 'إلى تاريخ')} htmlFor="cc-date-to">
        <Input
          id="cc-date-to"
          type="date"
          value={appliedFilters.dateTo}
          onChange={(e) => applyPatch({ dateTo: e.target.value })}
        />
      </Field>
    </>
  );

  return (
    <AdminListPageShell
      icon="fa-clipboard-check"
      title={t('Cycle count', 'الجرد الدوري')}
      subtitle={t(
        'Operational inventory verification — sessions, automatic schedules, and discrepancies.',
        'التحقق التشغيلي من المخزون — الجلسات والجداول التلقائية والفروقات.',
      )}
      isArabic={isArabic}
      showSectionNav
      actions={headerActions}
    >
      <PillSubNav
        ariaLabel={t('Cycle count views', 'عروض الجرد الدوري')}
        items={[
          {
            key: 'sessions',
            label: t('Count sessions', 'جلسات الجرد'),
            onClick: () => setTab('sessions'),
            active: tab === 'sessions',
          },
          {
            key: 'schedule',
            label: t('Product schedule', 'جدول المنتجات'),
            onClick: () => setTab('schedule'),
            active: tab === 'schedule',
          },
        ]}
      />

      <FilterBar
        quick={
          tab === 'sessions' ? (
            <>
              {quickSelect('status', t('Status', 'الحالة'), appliedFilters.status, statusOptions, (v) =>
                applyPatch({ status: v }),
              )}
              {quickSelect(
                'worker',
                t('Assigned worker', 'العامل'),
                appliedFilters.assignedWorkerId,
                workerOptions,
                (v) => applyPatch({ assignedWorkerId: v }),
              )}
              {quickSelect(
                'disc',
                t('Discrepancy only', 'فروقات فقط'),
                appliedFilters.discrepancyOnly,
                yesNo,
                (v) => applyPatch({ discrepancyOnly: v }),
                true,
              )}
            </>
          ) : (
            quickSelect(
              'overdue',
              t('Overdue only', 'متأخر فقط'),
              appliedFilters.overdueOnly,
              yesNo,
              (v) => applyPatch({ overdueOnly: v }),
              true,
            )
          )
        }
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
          dateFrom: () => datesFilter,
          dateTo: () => datesFilter,
        }}
        resetLabel={t('Reset filters', 'إعادة تعيين')}
        onResetAll={resetFilters}
      />
      <Sheet open={moreOpen} title={t('More filters', 'فلاتر إضافية')} onClose={() => setMoreOpen(false)}>
        <div className="ed-stack">
          <Field label={t('Client', 'العميل')} htmlFor="cc-client">
            <ClientFilterSelect
              id="cc-client"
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

      {hasError ? (
        <Alert
          variant="error"
          title={t('Could not load cycle counts', 'تعذر تحميل بيانات الجرد')}
          description={(activeError as Error)?.message}
          className="mb-4"
        />
      ) : null}

      {tab === 'sessions' ? (
        <DataTable<CycleCountListItem>
          columns={sessionCols}
          rows={countsPagination.rows}
          loading={countsPagination.isInitialLoading}
          serverPagination={countsPagination.serverPagination}
          empty={t('No cycle counts for this warehouse.', 'لا توجد جلسات جرد.')}
          onRowClick={(r) =>
            navigate(
              isOperator && (r.status === 'scheduled' || r.status === 'in_progress')
                ? `/cycle-count/${r.id}/execute`
                : `/cycle-count/${r.id}`,
            )
          }
          rowKey={(r) => r.id}
        />
      ) : (
        <div className="space-y-6">
          <div className="ed-card flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-xs text-text-strong">
            <div className="space-y-1">
              <p className="font-medium">
                {t(
                  'Default automatic schedule: every 30 days at 09:00 (Aleppo time, UTC+3) for any stocked client & warehouse without a custom override.',
                  'الجدول التلقائي الافتراضي: كل 30 يوماً الساعة 09:00 (توقيت حلب، UTC+3) لأي عميل ومستودع لديه مخزون بدون جدول مخصص.',
                )}
              </p>
              <p className="font-mono text-[11px] text-text-muted">
                {t('Current Aleppo time (UTC+3):', 'الوقت الحالي في حلب (UTC+3):')} {aleppoClock}
              </p>
            </div>
            {!isOperator ? (
              <Button variant="secondary" size="sm" onClick={() => setSchedulesOpen(true)} disabled={!wid}>
                {t('+ Add / edit schedule', '+ إضافة / تعديل جدول')}
              </Button>
            ) : null}
          </div>

          <DataTable<CycleCountProductSchedule>
            title={t('Configured product schedules', 'جداول المنتجات المخصصة')}
            columns={[
              {
                header: t('Product', 'المنتج'),
                accessor: (r) => (
                  <div>
                    <div className="font-medium">{r.product.name}</div>
                    <div className="font-mono text-xs text-text-muted">{r.product.sku}</div>
                  </div>
                ),
              },
              {
                header: t('Client', 'العميل'),
                accessor: (r) => r.company.name,
                width: '140px',
              },
              {
                header: t('Frequency', 'التكرار'),
                accessor: (r) => (
                  <span className="font-mono text-xs">
                    {t(`Every ${r.intervalDays}d`, `كل ${r.intervalDays} يوم`)} @{' '}
                    {formatScheduleTime(r.runHour, r.runMinute)} {t('Aleppo', 'حلب')}
                  </span>
                ),
                width: '180px',
              },
              {
                header: t('Next run (Aleppo)', 'التشغيل القادم (حلب)'),
                accessor: (r) => (
                  <span className="font-mono text-xs font-medium text-text-strong">
                    {formatAleppoDateTime(r.nextRunAt)}
                  </span>
                ),
                width: '160px',
              },
              {
                header: t('Last run (Aleppo)', 'آخر تشغيل (حلب)'),
                accessor: (r) => (
                  <span className="font-mono text-xs text-text-muted">
                    {formatAleppoDateTime(r.lastRunAt)}
                  </span>
                ),
                width: '150px',
              },
              {
                header: t('Status', 'الحالة'),
                accessor: (r) => (
                  <StatusPill tone={r.enabled ? 'success' : 'neutral'}>
                    {r.enabled ? t('Enabled', 'مفعل') : t('Paused', 'متوقف')}
                  </StatusPill>
                ),
                width: '90px',
              },
              ...(!isOperator
                ? [
                    {
                      header: t('Actions', 'إجراءات'),
                      accessor: (r: CycleCountProductSchedule) => (
                        <Button
                          variant="ghost"
                          className="!px-2 !py-0.5 text-xs text-status-error-fg"
                          disabled={deleteProductScheduleMut.isPending}
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteProductScheduleMut.mutate(r.id);
                          }}
                        >
                          {t('Remove', 'حذف')}
                        </Button>
                      ),
                      width: '90px',
                    },
                  ]
                : []),
            ]}
            rows={productSchedulesQuery.data ?? []}
            loading={productSchedulesQuery.isLoading}
            empty={t(
              'No per-product schedules configured yet. Click "+ Add / edit schedule" to create one.',
              'لا توجد جداول مخصصة للمنتجات بعد. اضغط "+ إضافة / تعديل جدول" لإنشاء جدول.',
            )}
            rowKey={(r) => r.id}
          />

          {(scheduleQuery.data?.length ?? 0) > 0 ? (
            <section className="ed-card p-4">
              <h3 className="mb-2 text-sm font-semibold text-text-strong">
                {t('Warehouse schedules', 'جداول المستودع')}
              </h3>
              <div className="divide-y divide-border-subtle text-xs">
                {scheduleQuery.data!.map((s) => (
                  <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div>
                      <span className="font-medium">{s.company?.name ?? s.companyId}</span>
                      <span className="text-text-muted"> · {s.warehouse?.code ?? s.warehouseId}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 font-mono">
                      <span>
                        {t(`Every ${s.intervalDays}d`, `كل ${s.intervalDays} يوم`)} @{' '}
                        {formatScheduleTime(s.runHour ?? 9, s.runMinute ?? 0)} {t('Aleppo', 'حلب')}
                      </span>
                      <span className="text-text-muted">
                        {t('Next:', 'التالي:')} {formatAleppoDateTime(s.nextRunAt)}
                      </span>
                      <StatusPill tone={s.enabled ? 'success' : 'neutral'}>
                        {s.enabled ? t('Enabled', 'مفعل') : t('Paused', 'متوقف')}
                      </StatusPill>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <DataTable<CycleCountProductHistoryRow>
            title={t('Completed product count history', 'سجل الجرد المكتمل للمنتجات')}
            columns={scheduleCols}
            rows={historyPagination.rows}
            loading={historyPagination.isInitialLoading}
            serverPagination={historyPagination.serverPagination}
            empty={t('No product count history yet.', 'لا يوجد سجل جرد للمنتجات.')}
            rowKey={(r) => r.id}
          />
        </div>
      )}

      <NewCycleCountModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        loading={createMut.isPending}
        defaultWarehouseId={wid ?? ''}
        defaultCompanyId={appliedFilters.companyId || tenantCompanyId || ''}
        isArabic={isArabic}
        onSubmit={(body) => createMut.mutate(body)}
      />

      <CycleCountSchedulesModal
        open={schedulesOpen}
        onClose={() => setSchedulesOpen(false)}
        defaultWarehouseId={wid ?? ''}
        defaultCompanyId={appliedFilters.companyId || tenantCompanyId || ''}
        isArabic={isArabic}
      />
    </AdminListPageShell>
  );
}
