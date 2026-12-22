import { useQuery } from '@tanstack/react-query';
import { Button as DsButton, Field, FilterBar, Input, Select, Sheet, StatusPill, type FilterChip } from '@ds5';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';

import { AuditLogsApi, type AuditLogDetail, type AuditLogSummary } from '../api/audit-logs';
import { CompaniesApi } from '../api/companies';
import { useAuth } from '../auth/AuthContext';
import { AdminListPageShell } from '../components/AdminListPageShell';
import { AuditLogDetailModal } from '../components/audit-logs/AuditLogDetailModal';
import { Button } from '../components/Button';
import { Column, DataTable } from '../components/DataTable';
import { useToast } from '../components/ToastProvider';
import { QK } from '../constants/query-keys';
import { useCachedState } from '../hooks/useCachedState';
import { useFilters } from '../hooks/useFilters';
import {
  auditLogSummaryText,
  formatAuditActionLabel,
  formatAuditRole,
  formatAuditTimestamp,
  truncateMiddle,
} from '../lib/audit-log-display';
import {
  auditLogsFiltersToParams,
  type AuditLogFilters,
} from '../lib/audit-logs-filters';
import { defaultHomePath } from '../lib/rbac';
import { useDebounced } from '../lib/useDebounced';
import { ClientFilterSelect } from '../components/ClientFilterSelect';

export function AuditLogsPage() {
  const { user } = useAuth();
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);

  const [page, setPage] = useCachedState('page', 1);
  const [pageSize, setPageSize] = useCachedState('pageSize', 50);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailSeed, setDetailSeed] = useState<AuditLogSummary | null>(null);
  const [exporting, setExporting] = useState(false);
  const toast = useToast();

  const initialFilters = useMemo<AuditLogFilters>(
    () => ({
      search: '',
      companyId: '',
      actorEmail: '',
      actorRole: '',
      action: '',
      resourceType: '',
      dateFrom: '',
      dateTo: '',
    }),
    [],
  );

  const { draftFilters, appliedFilters, setDraft, applyPatch, resetFilters } =
    useFilters(initialFilters);
  const [moreOpen, setMoreOpen] = useState(false);

  // v5: filters apply on change; typed fields are debounced.
  const patch = useCallback(
    (next: Partial<AuditLogFilters>) => {
      applyPatch(next);
      setPage(1);
    },
    [applyPatch],
  );
  const typed = [draftFilters.search, draftFilters.actorEmail, draftFilters.action, draftFilters.resourceType].join('\n');
  const debouncedTyped = useDebounced(typed, 350);
  useEffect(() => {
    const applied = [appliedFilters.search, appliedFilters.actorEmail, appliedFilters.action, appliedFilters.resourceType].join('\n');
    if (debouncedTyped !== typed || typed === applied) return;
    patch({});
  }, [debouncedTyped, typed, appliedFilters, patch]);

  const handleReset = useCallback(() => {
    resetFilters();
    setPage(1);
  }, [resetFilters]);

  const listParams = useMemo(
    () => auditLogsFiltersToParams(appliedFilters, pageSize, (page - 1) * pageSize),
    [appliedFilters, page, pageSize],
  );

  const companiesQuery = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
  });

  const companyNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of companiesQuery.data ?? []) {
      map.set(c.id, c.name);
    }
    return map;
  }, [companiesQuery.data]);

  const listQuery = useQuery({
    queryKey: QK.auditLogs.list(listParams as Record<string, unknown>),
    queryFn: () => AuditLogsApi.list(listParams),
    enabled: user?.authGroup === 'ADMIN',
    placeholderData: (prev) => prev,
  });

  const policyQuery = useQuery({
    queryKey: QK.auditLogs.policy,
    queryFn: () => AuditLogsApi.policy(),
    enabled: user?.authGroup === 'ADMIN',
    staleTime: 5 * 60_000,
  });

  const detailQuery = useQuery({
    queryKey: QK.auditLogs.detail(detailId ?? ''),
    queryFn: () => AuditLogsApi.getById(detailId!),
    enabled: !!detailId && user?.authGroup === 'ADMIN',
  });

  const roleOptions = useMemo(
    () => [
      { value: '', label: t('All roles', 'كل الأدوار') },
      { value: 'super_admin', label: t('Super admin', 'مدير عام') },
      { value: 'wh_manager', label: t('Admin', 'مدير') },
      { value: 'wh_operator', label: t('Worker', 'عامل') },
      { value: 'finance', label: t('Finance', 'مالية') },
    ],
    [isArabic],
  );

  const columns: Column<AuditLogSummary>[] = useMemo(
    () => [
      {
        header: t('Timestamp', 'الوقت'),
        accessor: (r) => (
          <span className="whitespace-nowrap font-mono text-xs text-text-body">
            {formatAuditTimestamp(r.createdAt)}
          </span>
        ),
        width: '168px',
      },
      {
        header: t('Actor', 'المستخدم'),
        accessor: (r) => (
          <div className="min-w-[9rem]">
            <div className="truncate font-medium text-text-strong">{r.actorName || r.actorEmail}</div>
            <div className="truncate text-xs text-text-muted">{r.actorEmail}</div>
          </div>
        ),
      },
      {
        header: t('Role', 'الدور'),
        accessor: (r) => (
          <span className="whitespace-nowrap text-xs text-text-body">{formatAuditRole(r.actorRole)}</span>
        ),
        width: '100px',
      },
      {
        header: t('Company', 'الشركة'),
        accessor: (r) => (
          <span className="truncate text-xs text-text-body">
            {r.companyId ? companyNameById.get(r.companyId) ?? truncateMiddle(r.companyId) : t('System', 'النظام')}
          </span>
        ),
        width: '120px',
      },
      {
        header: t('Action', 'الإجراء'),
        accessor: (r) => (
          <span className="font-mono text-xs font-medium text-text-body">{formatAuditActionLabel(r.action)}</span>
        ),
        width: '140px',
      },
      {
        header: t('Resource', 'المورد'),
        accessor: (r) => (
          <div className="min-w-[7rem]">
            <div className="text-xs text-text-body">{r.resourceType}</div>
            <div className="font-mono text-[11px] text-text-muted" title={r.resourceId}>
              {truncateMiddle(r.resourceId, 10, 6)}
            </div>
          </div>
        ),
        width: '130px',
      },
      {
        header: t('Summary', 'ملخص'),
        accessor: (r) => (
          <span className="line-clamp-2 text-xs text-text-body">
            {auditLogSummaryText(r.action, r.resourceType)}
          </span>
        ),
      },
      {
        header: t('Status', 'الحالة'),
        accessor: (r) => (
          <StatusPill tone={auditActionTone(r.action)}>{auditActionToneLabel(r.action, isArabic)}</StatusPill>
        ),
        width: '92px',
      },
      {
        header: t('Details', 'التفاصيل'),
        accessor: (r) => (
          <button
            type="button"
            className="ed-textbtn whitespace-nowrap"
            onClick={(e) => {
              e.stopPropagation();
              setDetailSeed(r);
              setDetailId(r.id);
            }}
          >
            {t('View', 'عرض')}
          </button>
        ),
        width: '72px',
        className: 'text-right',
      },
    ],
    [companyNameById, isArabic],
  );

  if (user && user.authGroup !== 'ADMIN') {
    return <Navigate to={defaultHomePath(user.role)} replace />;
  }

  const errMsg = listQuery.error instanceof Error ? listQuery.error.message : null;
  const detailRow: AuditLogDetail | null = detailQuery.data ?? null;
  const detailCompanyName =
    detailRow?.companyId != null ? companyNameById.get(detailRow.companyId) ?? null : null;

  const exportParams = useMemo(
    (): Parameters<typeof AuditLogsApi.exportDownload>[0] =>
      auditLogsFiltersToParams(appliedFilters, policyQuery.data?.exportMaxRows ?? 500, 0),
    [appliedFilters, policyQuery.data?.exportMaxRows],
  );

  async function handleExport() {
    if (!appliedFilters.dateFrom.trim() || !appliedFilters.dateTo.trim()) {
      toast.error(t('Set date from and date to before export.', 'حدد تاريخ البداية والنهاية قبل التصدير.'));
      return;
    }
    if (policyQuery.data && !policyQuery.data.exportEnabled) {
      toast.error(t('Export is disabled on this environment.', 'التصدير معطل في هذه البيئة.'));
      return;
    }
    setExporting(true);
    try {
      await AuditLogsApi.exportDownload(exportParams);
      toast.success(t('Export downloaded.', 'تم تنزيل التصدير.'));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : t('Export failed.', 'فشل التصدير.'));
    } finally {
      setExporting(false);
    }
  }

  const filterFields: { key: keyof AuditLogFilters; label: string }[] = [
    { key: 'search', label: t('Search', 'بحث') },
    { key: 'companyId', label: t('Company', 'الشركة') },
    { key: 'actorEmail', label: t('Actor email', 'بريد المستخدم') },
    { key: 'actorRole', label: t('Role', 'الدور') },
    { key: 'action', label: t('Action', 'الإجراء') },
    { key: 'resourceType', label: t('Resource type', 'نوع المورد') },
    { key: 'dateFrom', label: t('Date from', 'من تاريخ') },
    { key: 'dateTo', label: t('Date to', 'إلى تاريخ') },
  ];
  const chips: FilterChip[] = filterFields
    .filter((f) => String(appliedFilters[f.key]).trim())
    .map((f) => {
      const raw = String(appliedFilters[f.key]);
      const value =
        f.key === 'companyId'
          ? companyNameById.get(raw) ?? raw
          : f.key === 'actorRole'
            ? roleOptions.find((o) => o.value === raw)?.label ?? raw
            : raw;
      return { key: f.key, label: f.label, value, onRemove: () => patch({ [f.key]: '' }) };
    });
  const moreCount = [appliedFilters.actorEmail, appliedFilters.action, appliedFilters.resourceType, appliedFilters.dateFrom, appliedFilters.dateTo].filter((v) => String(v).trim()).length;

  const emailFilter = (
    <Field label={t('Actor email', 'بريد المستخدم')} htmlFor="audit-filter-email">
      <Input id="audit-filter-email" value={draftFilters.actorEmail} placeholder={t('Exact email', 'بريد مطابق')} onChange={(e) => setDraft({ actorEmail: e.target.value })} />
    </Field>
  );
  const actionFilter = (
    <Field label={t('Action', 'الإجراء')} htmlFor="audit-filter-action">
      <Input id="audit-filter-action" className="ed-mono" value={draftFilters.action} placeholder="AUTH_LOGIN_SUCCESS" onChange={(e) => setDraft({ action: e.target.value })} />
    </Field>
  );
  const resourceFilter = (
    <Field label={t('Resource type', 'نوع المورد')} htmlFor="audit-filter-resource">
      <Input id="audit-filter-resource" value={draftFilters.resourceType} placeholder="user, warehouse_task…" onChange={(e) => setDraft({ resourceType: e.target.value })} />
    </Field>
  );
  const datesFilter = (
    <>
      <Field label={t('Date from', 'من تاريخ')} htmlFor="audit-filter-from">
        <Input id="audit-filter-from" type="date" value={draftFilters.dateFrom} onChange={(e) => patch({ dateFrom: e.target.value })} />
      </Field>
      <Field label={t('Date to', 'إلى تاريخ')} htmlFor="audit-filter-to">
        <Input id="audit-filter-to" type="date" value={draftFilters.dateTo} onChange={(e) => patch({ dateTo: e.target.value })} />
      </Field>
    </>
  );

  return (
    <AdminListPageShell
      icon="fa-clock-rotate-left"
      title={t('Audit logs', 'سجل التدقيق')}
      subtitle={t(
        'Operational traceability across warehouse actions. Click a row or View for full before/after state.',
        'تتبع تشغيلي لإجراءات المستودع. انقر على صف أو «عرض» لرؤية الحالة قبل/بعد.',
      )}
      isArabic={isArabic}
      actions={
        policyQuery.data?.exportEnabled ? (
          <Button type="button" variant="secondary" loading={exporting} onClick={() => void handleExport()}>
            {t('Export CSV', 'تصدير CSV')}
          </Button>
        ) : undefined
      }
    >
      {errMsg ? <p className="mb-3 text-sm text-status-danger-fg">{errMsg}</p> : null}

      {policyQuery.data ? (
        <p className="mb-3 rounded-lg border border-border bg-surface-card-muted px-3 py-2 text-xs text-text-body">
          {t(
            `Retention: ${policyQuery.data.retentionDays} days · Query window default ${policyQuery.data.queryDefaultWindowDays}d · Export max ${policyQuery.data.exportMaxRows} rows / ${policyQuery.data.exportMaxDateRangeDays}d range · Count cap ${policyQuery.data.queryCountCap.toLocaleString()}`,
            `الاحتفاظ: ${policyQuery.data.retentionDays} يوم · نافذة الاستعلام ${policyQuery.data.queryDefaultWindowDays} يوم · التصدير ${policyQuery.data.exportMaxRows} صف / ${policyQuery.data.exportMaxDateRangeDays} يوم · حد العد ${policyQuery.data.queryCountCap.toLocaleString()}`,
          )}
        </p>
      ) : null}

      <FilterBar
        search={{
          value: draftFilters.search,
          onChange: (v) => setDraft({ search: v }),
          placeholder: t('Action, email, resource…', 'إجراء، بريد، مورد…'),
          label: t('Search', 'بحث'),
        }}
        quick={
          <>
            <ClientFilterSelect
              label={t('Company', 'الشركة')}
              allLabel={t('All clients', 'كل العملاء')}
              clients={companiesQuery.data}
              value={draftFilters.companyId}
              onChange={(companyId) => patch({ companyId })}
            />
            <Select aria-label={t('Role', 'الدور')} value={draftFilters.actorRole} onChange={(e) => patch({ actorRole: e.target.value })}>
              {roleOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </>
        }
        moreLabel={t('More filters', 'فلاتر أخرى')}
        moreCount={moreCount}
        onMore={() => setMoreOpen(true)}
        chips={chips}
        chipEditors={{
          companyId: (close) => (
          <ClientFilterSelect
            inTag
            label={t('Company', 'الشركة')}
            allLabel={t('All clients', 'كل العملاء')}
            clients={companiesQuery.data}
            value={draftFilters.companyId}
            onChange={(id) => {
              patch({ companyId: id });
              close();
            }}
          />
        ),
          actorEmail: () => emailFilter,
          action: () => actionFilter,
          resourceType: () => resourceFilter,
          dateFrom: () => datesFilter,
          dateTo: () => datesFilter,
        }}
        resetLabel={t('Reset filters', 'إعادة تعيين الفلاتر')}
        onResetAll={handleReset}
        removeLabel={(l) => t(`Remove ${l} filter`, `إزالة فلتر ${l}`)}
      />

      <Sheet
        open={moreOpen}
        title={t('More filters', 'فلاتر أخرى')}
        onClose={() => setMoreOpen(false)}
        closeLabel={t('Close', 'إغلاق')}
        footer={
          <DsButton variant="primary" onClick={() => setMoreOpen(false)}>
            {t('Done', 'تم')}
          </DsButton>
        }
      >
        {emailFilter}
        {actionFilter}
        {resourceFilter}
        {datesFilter}
      </Sheet>

      <DataTable
        columns={columns}
        rows={listQuery.data?.items ?? []}
        rowKey={(r) => `${r.id}:${r.createdAt}`}
        loading={listQuery.isLoading}
        empty={t('No audit events match the current filters.', 'لا توجد أحداث تدقيق مطابقة للفلاتر الحالية.')}
        onRowClick={(r) => {
          setDetailSeed(r);
          setDetailId(r.id);
        }}
        serverPagination={{
          total: listQuery.data?.total ?? 0,
          page,
          pageSize,
          onPageChange: setPage,
          onPageSizeChange: (size) => {
            setPageSize(size);
            setPage(1);
          },
          pageSizeOptions: [25, 50, 100],
        }}
        labels={{
          rowsSuffix: t('rows', 'صف'),
          resultsSuffix: t('results', 'نتيجة'),
          ofWord: t('of', 'من'),
          previous: t('Previous', 'السابق'),
          next: t('Next', 'التالي'),
          rowsPerPageAria: t('Rows per page', 'عدد الصفوف لكل صفحة'),
        }}
      />

      {listQuery.data?.totalCapped ? (
        <p className="mt-2 text-xs text-status-warning-fg">
          {t(
            `Result count capped at ${policyQuery.data?.queryCountCap.toLocaleString() ?? '10,000'}+ matches. Narrow filters or use export with a date range.`,
            `العدد محدود عند ${policyQuery.data?.queryCountCap.toLocaleString() ?? '10000'}+ نتيجة. ضيّق الفلاتر أو صدّر بنطاق تاريخ.`,
          )}
        </p>
      ) : null}

      <AuditLogDetailModal
        open={!!detailId}
        onClose={() => {
          setDetailId(null);
          setDetailSeed(null);
        }}
        row={detailRow}
        loading={detailQuery.isLoading && !detailRow}
        companyName={detailCompanyName}
        labels={{
          title: detailSeed
            ? `${formatAuditActionLabel(detailSeed.action)} · ${truncateMiddle(detailSeed.resourceId, 8, 4)}`
            : t('Audit event', 'حدث تدقيق'),
          close: t('Close', 'إغلاق'),
          loading: t('Loading event details…', 'جاري تحميل تفاصيل الحدث…'),
          actor: t('Actor', 'المستخدم'),
          action: t('Event', 'الحدث'),
          resource: t('Resource', 'المورد'),
          company: t('Company', 'الشركة'),
          timestamp: t('Timestamp', 'الوقت'),
          metadata: t('Metadata', 'البيانات الوصفية'),
          before: t('Before state', 'الحالة قبل'),
          after: t('After state', 'الحالة بعد'),
          ip: t('IP address', 'عنوان IP'),
          userAgent: t('User agent', 'وكيل المستخدم'),
          system: t('System', 'النظام'),
        }}
      />
    </AdminListPageShell>
  );
}

function auditActionTone(action: string) {
  const u = action.toUpperCase();
  if (u.includes('FAIL') || u.includes('ERROR')) return 'danger' as const;
  if (u.includes('CANCEL') || u.includes('SUSPEND')) return 'warning' as const;
  if (u.includes('SUCCESS') || u.includes('COMPLETE') || u.includes('LOGIN')) return 'success' as const;
  return 'neutral' as const;
}

function auditActionToneLabel(action: string, isArabic: boolean): string {
  const u = action.toUpperCase();
  if (u.includes('FAIL') || u.includes('ERROR')) return isArabic ? 'فشل' : 'Failed';
  if (u.includes('CANCEL') || u.includes('SUSPEND')) return isArabic ? 'تحذير' : 'Warn';
  if (u.includes('SUCCESS') || u.includes('COMPLETE') || u.includes('LOGIN')) {
    return isArabic ? 'نجاح' : 'OK';
  }
  return isArabic ? 'سجل' : 'Log';
}
