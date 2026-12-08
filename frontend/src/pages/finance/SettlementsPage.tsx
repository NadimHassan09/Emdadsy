import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { Card, ListPageHeader } from '@ds';

import { CompaniesApi } from '../../api/companies';
import { SettlementsApi, type Settlement, type SettlementStatus } from '../../api/settlements';
import { useAuth } from '../../auth/AuthContext';
import { Button } from '../../components/Button';
import { Column, DataTable } from '../../components/DataTable';
import { useToast } from '../../components/ToastProvider';
import { useFilters } from '../../hooks/useFilters';
import { adminOwesText, SETTLEMENT_STATUS_LABEL } from '../../lib/settlements';

const PAGE_SIZE = 25;
const INITIAL_FILTERS: { status: SettlementStatus | ''; companyId: string; page: number } = {
  status: '',
  companyId: '',
  page: 1,
};
const WRITERS = new Set(['super_admin', 'wh_manager', 'finance']);

export function apiErrorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { error?: { message?: string }; message?: string | string[] } } };
  const m = e.response?.data?.error?.message ?? e.response?.data?.message;
  return Array.isArray(m) ? m.join(' ') : m ?? fallback;
}

/** Milestone 10 part A (FIN-0092): the admin settlement list; only reachable while the switch is on. */
export function SettlementsPage() {
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const toast = useToast();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canWrite = !!user?.role && WRITERS.has(user.role);

  // FIN-0121: the dashboard cards open this list filtered (?status=&companyId=).
  const [search] = useSearchParams();
  // Filters and page stay until "Reset filters" (list -> detail -> back); the URL wins when it carries them.
  const { appliedFilters, applyPatch, resetFilters } = useFilters(INITIAL_FILTERS);
  const { status, companyId, page } = appliedFilters;
  useEffect(() => {
    const urlStatus = search.get('status');
    const urlCompany = search.get('companyId');
    if (urlStatus || urlCompany) {
      applyPatch({
        status: urlStatus && urlStatus in SETTLEMENT_STATUS_LABEL ? (urlStatus as SettlementStatus) : '',
        companyId: urlCompany ?? '',
        page: 1,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const setStatus = (v: SettlementStatus | '') => applyPatch({ status: v, page: 1 });
  const setCompanyId = (v: string) => applyPatch({ companyId: v, page: 1 });
  const setPage = (v: number) => applyPatch({ page: v });
  const [newCompanyId, setNewCompanyId] = useState('');
  const [periodFrom, setPeriodFrom] = useState('');
  const [periodTo, setPeriodTo] = useState('');

  const params = { status: status || undefined, companyId: companyId || undefined, page, limit: PAGE_SIZE };
  const list = useQuery({ queryKey: ['finance', 'settlements', params], queryFn: () => SettlementsApi.list(params) });
  const companiesQuery = useQuery({ queryKey: ['companies', 'settlements'], queryFn: () => CompaniesApi.list() });

  const create = useMutation({
    // FIN-0094: "Build from eligible items" fills the draft with every eligible item (D-107).
    mutationFn: (build: boolean) =>
      SettlementsApi.create({
        companyId: newCompanyId,
        periodFrom: periodFrom || undefined,
        periodTo: periodTo || undefined,
        build: build || undefined,
      }),
    onSuccess: (s) => {
      if (s.built) {
        const left = s.built.skippedWithoutPrice;
        const noRule = s.built.skippedNoRule ?? 0;
        toast.success(
          t(
            `Draft ${s.number} built with ${s.built.added} item(s)${left ? `; ${left} left out (fee not fixed)` : ''}${noRule ? `; ${noRule} left out (fee missing: no plan rule, see Needs attention)` : ''}.`,
            `تم بناء المسودة ${s.number} بعدد ${s.built.added} عنصر${left ? `؛ استُبعد ${left} (الرسوم غير مثبتة)` : ''}${noRule ? `؛ استُبعد ${noRule} (لا توجد قاعدة رسوم، راجع يحتاج انتباه)` : ''}.`,
          ),
        );
      } else {
        toast.success(t(`Draft ${s.number} created.`, `تم إنشاء المسودة ${s.number}.`));
      }
      navigate(`/finance/settlements/${s.id}`);
    },
    onError: (err) => toast.error(apiErrorMessage(err, t('Could not create the draft.', 'تعذر إنشاء المسودة.'))),
  });

  const columns: Column<Settlement>[] = [
    {
      header: t('Number', 'الرقم'),
      accessor: (s) => (
        <Link className="font-medium text-brand-600 underline" to={`/finance/settlements/${s.id}`}>
          {s.number}
        </Link>
      ),
    },
    { header: t('Client', 'العميل'), accessor: (s) => s.company?.name ?? '—' },
    { header: t('Status', 'الحالة'), accessor: (s) => t(SETTLEMENT_STATUS_LABEL[s.status].en, SETTLEMENT_STATUS_LABEL[s.status].ar) },
    { header: t('Lines', 'السطور'), accessor: (s) => s.lineCount ?? 0 },
    { header: t('Amount', 'المبلغ'), accessor: (s) => <span data-testid="settlement-row-amount">{adminOwesText(s.adminAmount, s.whoOwes, isArabic)}</span> },
    { header: t('Created', 'تاريخ الإنشاء'), accessor: (s) => new Date(s.createdAt).toLocaleDateString() },
  ];

  return (
    <div className="space-y-4">
      <ListPageHeader
        title={t('Settlements', 'التسويات')}
        icon="fa-scale-balanced"
        subtitle={t(
          'One settlement per client and period: COD collected less charges. A Draft is internal; Issued is shown to the client; Settled is final.',
          'تسوية لكل عميل وفترة: التحصيل ناقص الرسوم. المسودة داخلية؛ الصادرة تظهر للعميل؛ المسددة نهائية.',
        )}
      />

      {canWrite && (
        <Card>
          <div className="flex flex-wrap items-end gap-3 p-3">
            <label className="flex flex-col gap-1 text-sm">
              {t('Client', 'العميل')}
              <select
                data-testid="settlement-new-company"
                className="rounded-md border border-border-subtle bg-surface px-2 py-1"
                value={newCompanyId}
                onChange={(e) => setNewCompanyId(e.target.value)}
              >
                <option value="">{t('Choose a client', 'اختر عميلاً')}</option>
                {(companiesQuery.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              {t('From', 'من')}
              <input type="date" className="rounded-md border border-border-subtle bg-surface px-2 py-1" value={periodFrom} onChange={(e) => setPeriodFrom(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              {t('To', 'إلى')}
              <input type="date" className="rounded-md border border-border-subtle bg-surface px-2 py-1" value={periodTo} onChange={(e) => setPeriodTo(e.target.value)} />
            </label>
            <Button type="button" data-testid="settlement-create" disabled={!newCompanyId || create.isPending} onClick={() => create.mutate(false)}>
              {t('New draft', 'مسودة جديدة')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              data-testid="settlement-build"
              disabled={!newCompanyId || create.isPending}
              title={t('A draft with every eligible item of the client in the period', 'مسودة بكل العناصر المؤهلة للعميل في الفترة')}
              onClick={() => create.mutate(true)}
            >
              {t('Build from eligible items', 'بناء من العناصر المؤهلة')}
            </Button>
          </div>
        </Card>
      )}

      <Card>
        <div className="flex flex-wrap items-end gap-3 p-3">
          <label className="flex flex-col gap-1 text-sm">
            {t('Status', 'الحالة')}
            <select
              className="rounded-md border border-border-subtle bg-surface px-2 py-1"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as SettlementStatus | '');
              }}
            >
              <option value="">{t('All', 'الكل')}</option>
              {(Object.keys(SETTLEMENT_STATUS_LABEL) as SettlementStatus[]).map((s) => (
                <option key={s} value={s}>
                  {t(SETTLEMENT_STATUS_LABEL[s].en, SETTLEMENT_STATUS_LABEL[s].ar)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {t('Client', 'العميل')}
            <select
              className="rounded-md border border-border-subtle bg-surface px-2 py-1"
              value={companyId}
              onChange={(e) => {
                setCompanyId(e.target.value);
              }}
            >
              <option value="">{t('All clients', 'كل العملاء')}</option>
              {(companiesQuery.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <Button type="button" variant="secondary" data-testid="settlements-reset-filters" onClick={resetFilters}>
            {t('Reset filters', 'إعادة تعيين الفلاتر')}
          </Button>
        </div>
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Link to="/finance/settlements/dashboard" className="text-sm text-brand-600 underline" data-testid="settlements-dashboard-link">
          {t('Finance dashboard', 'لوحة المالية')}
        </Link>
      </div>

      {list.data?.totals && (
        <Card>
          <div className="grid grid-cols-2 gap-3 p-3 text-sm md:grid-cols-5" data-testid="settlement-list-totals">
            <div>{t('Settlements (not cancelled)', 'التسويات (غير الملغاة)')}<div className="text-lg font-semibold">{list.data.totals.count}</div></div>
            <div>{t('COD total', 'إجمالي التحصيل')}<div className="text-lg font-semibold">{list.data.totals.codTotal}</div></div>
            <div>{t('Charges', 'الرسوم')}<div className="text-lg font-semibold">{list.data.totals.chargesTotal}</div></div>
            <div>{t('Adjustments', 'التعديلات')}<div className="text-lg font-semibold">{list.data.totals.adjustmentsTotal}</div></div>
            <div>
              {t('Net (+ client owes Emdad)', 'الصافي (+ العميل يدين لإمداد)')}
              <div className="text-lg font-semibold" data-testid="settlement-list-net">{list.data.totals.net}</div>
            </div>
          </div>
        </Card>
      )}

      <DataTable
        columns={columns}
        rows={list.data?.items ?? []}
        rowKey={(s) => s.id}
        loading={list.isLoading}
        empty={t('No settlements yet.', 'لا توجد تسويات بعد.')}
        serverPagination={{
          page,
          pageSize: PAGE_SIZE,
          total: list.data?.total ?? 0,
          onPageChange: setPage,
          onPageSizeChange: () => undefined,
          pageSizeOptions: [PAGE_SIZE],
        }}
      />
    </div>
  );
}
