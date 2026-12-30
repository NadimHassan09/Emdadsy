import { useMutation, useQuery, keepPreviousData } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { Fragment, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { CompaniesApi } from '../../api/companies';
import { SettlementsApi, type Settlement, type SettlementMoney, type SettlementPart, type SettlementStatus, type SettlementTotals } from '../../api/settlements';
import { useAuth } from '../../auth/AuthContext';
import { SectionSubNavCard } from '../../components/SectionSubNavCard';
import { useClaimSectionNav } from '../../components/section-nav-ownership';
import { useToast } from '../../components/ToastProvider';
import {
  BalanceAmount,
  Button,
  DATA_TABLE_LABELS_AR,
  DATA_TABLE_LABELS_EN,
  DataTable,
  EmptyState,
  Field,
  FilterBar,
  Input,
  Page,
  PageHead,
  Select,
  Sheet,
  StatusPill,
  SummaryStrip,
  formatDate,
  relativeTime,
  type DataColumn,
  type FilterChip,
  type Tone,
} from '@ds5';
import { useFilters } from '../../hooks/useFilters';
import { useFiltersFromAddress } from '../../hooks/useFiltersFromAddress';
import { adminOwesText, currencyPaidLabel, halfPaid, partStateText, SETTLEMENT_STATUS_LABEL, SPECIAL_RATE_LABEL } from '../../lib/settlements';
import { moneyText } from '../../../../shared/lib/money-text';
import { serverText } from '../../lib/ui-text';
import { ClientFilterSelect } from '../../components/ClientFilterSelect';

const PAGE_SIZE = 25;
const INITIAL_FILTERS: { status: SettlementStatus | ''; companyId: string; currency: 'SYP' | 'USD' | ''; page: number } = {
  status: '',
  companyId: '',
  currency: '',
  page: 1,
};
const WRITERS = new Set(['super_admin', 'wh_manager', 'finance']);
const STATUS_TONE: Record<SettlementStatus, Tone> = { draft: 'neutral', issued: 'info', settled: 'success', cancelled: 'danger' };

/** Why the server refused. The API client turns its reason into a plain Error; an AxiosError came without one. */
export function apiErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && !isAxiosError(err) && err.message ? serverText(err.message) : fallback;
}

/** "$1,234.50" from an API amount string; the sign is said in words next to it, never shown. */
function usd(amount: string | number | null | undefined): string {
  const n = Math.abs(Number(amount ?? 0));
  return `$${(Number.isFinite(n) ? n : 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Milestone 10 part A (FIN-0092): the admin settlement list; only reachable while the switch is on. */
export function SettlementsPage() {
  useClaimSectionNav();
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
  // Filters and page stay until "Reset filters" (list -> detail -> back); a new link wins when it carries them.
  const { appliedFilters, applyPatch, resetFilters } = useFilters(INITIAL_FILTERS);
  const { status, companyId, currency, page } = appliedFilters;
  useFiltersFromAddress((params) => {
    const urlStatus = params.get('status');
    const urlCompany = params.get('companyId');
    if (urlStatus || urlCompany) {
      applyPatch({
        status: urlStatus && urlStatus in SETTLEMENT_STATUS_LABEL ? (urlStatus as SettlementStatus) : '',
        companyId: urlCompany ?? '',
        currency: '',
        page: 1,
      });
    }
  });
  const setStatus = (v: SettlementStatus | '') => applyPatch({ status: v, page: 1 });
  const setCompanyId = (v: string) => applyPatch({ companyId: v, page: 1 });
  const setCurrency = (v: string) => applyPatch({ currency: v as 'SYP' | 'USD' | '', page: 1 });
  const setPage = (v: number) => applyPatch({ page: v });

  // The dashboard's "New settlement" quick action opens the create sheet (?create=1).
  const [createOpen, setCreateOpen] = useState(() => canWrite && search.get('create') === '1');
  const [newCompanyId, setNewCompanyId] = useState('');
  const [periodFrom, setPeriodFrom] = useState('');
  const [periodTo, setPeriodTo] = useState('');

  const params = { status: status || undefined, companyId: companyId || undefined, currency: currency || undefined, page, limit: PAGE_SIZE };
  const list = useQuery({ placeholderData: keepPreviousData, queryKey: ['finance', 'settlements', params], queryFn: () => SettlementsApi.list(params) });
  const companiesQuery = useQuery({ queryKey: ['companies', 'settlements'], queryFn: () => CompaniesApi.list() });
  const companies = companiesQuery.data ?? [];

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
        const corrected = s.built.skippedCorrected ?? 0;
        const lira = s.built.skippedNoRate ?? 0;
        const old = s.built.skippedOldCurrency ?? 0;
        toast.success(
          t(
            `Draft ${s.number} built with ${s.built.added} item(s)${left ? `; ${left} left out (fee not fixed)` : ''}${noRule ? `; ${noRule} left out (fee missing: no plan rule, see Needs attention)` : ''}${corrected ? `; ${corrected} left out (corrected by hand before, check it in the draft)` : ''}${lira ? `; ${lira} left out (SYP orders: there is no exchange rate)` : ''}${old ? `; ${old} left out (saved before the change: a super admin must decide)` : ''}.`,
            `تم بناء المسودة ${s.number} بعدد ${s.built.added} عنصر${left ? `؛ استُبعد ${left} (الرسوم غير مثبتة)` : ''}${noRule ? `؛ استُبعد ${noRule} (لا توجد قاعدة رسوم، راجع يحتاج انتباه)` : ''}${corrected ? `؛ استُبعد ${corrected} (صُحّح يدوياً من قبل، راجعه في المسودة)` : ''}${lira ? `؛ استُبعد ${lira} (طلبات الليرة السورية: لا يوجد سعر صرف)` : ''}${old ? `؛ استُبعد ${old} (حُفظ قبل التغيير: القرار لمدير النظام)` : ''}.`,
          ),
        );
      } else {
        toast.success(t(`Draft ${s.number} created.`, `تم إنشاء المسودة ${s.number}.`));
      }
      setCreateOpen(false);
      navigate(`/finance/settlements/${s.id}`);
    },
    onError: (err) => toast.error(apiErrorMessage(err, t('Could not create the draft.', 'تعذر إنشاء المسودة.'))),
  });

  const statusLabel = (s: SettlementStatus) => t(SETTLEMENT_STATUS_LABEL[s].en, SETTLEMENT_STATUS_LABEL[s].ar);
  const companyName = (id: string) => companies.find((c) => c.id === id)?.name ?? id;

  const chips: FilterChip[] = [];
  if (status) chips.push({ key: 'status', label: t('Status', 'الحالة'), value: statusLabel(status), onRemove: () => setStatus('') });
  if (companyId)
    chips.push({ key: 'client', label: t('Client', 'العميل'), value: companyName(companyId), onRemove: () => setCompanyId('') });
  if (currency) chips.push({ key: 'currency', label: t('Currency', 'العملة'), value: currency, onRemove: () => setCurrency('') });

  const period = (s: Settlement) =>
    s.periodFrom || s.periodTo ? `${formatDate(s.periodFrom, isArabic)} – ${formatDate(s.periodTo, isArabic)}` : t('Any time', 'كل الفترات');

  const abs = (amount: string, currency: string) =>
    currency === 'USD' ? usd(amount) : moneyText(Math.abs(Number(amount)), currency, isArabic ? 'ar' : 'en');
  /** D-171: one amount for a settlement in dollars alone, else one under the other for each currency. */
  const perCurrency = (s: Settlement, show: (m: SettlementMoney & Partial<Pick<SettlementPart, 'payment'>>) => ReactNode) =>
    s.net !== null ? (
      show({ ...s, currency: 'USD' })
    ) : (
      <span className="ed-cell-stack">
        {s.parts.map((p) => (
          <Fragment key={p.currency}>{show(p)}</Fragment>
        ))}
      </span>
    );

  const columns: DataColumn<Settlement>[] = [
    {
      key: 'number',
      label: t('Settlement', 'التسوية'),
      render: (s) => (
        <span className="ed-cell-stack">
          <span className="ed-mono">{s.number}</span>
          <span className="ed-cell-sub">{period(s)}</span>
        </span>
      ),
    },
    { key: 'client', label: t('Client', 'العميل'), render: (s) => <b>{s.company?.name ?? '—'}</b> },
    {
      key: 'status',
      label: t('Status', 'الحالة'),
      render: (s) => (
        <span className="ed-pills">
          <StatusPill tone={STATUS_TONE[s.status]}>{statusLabel(s.status)}</StatusPill>
          {halfPaid(s) ? <StatusPill tone="info" icon="circle-check">{currencyPaidLabel(halfPaid(s)?.currency, isArabic)}</StatusPill> : null}
          {s.ownSypPerUsd ? <StatusPill tone="info" icon="badge-dollar">{t(SPECIAL_RATE_LABEL.en, SPECIAL_RATE_LABEL.ar)}</StatusPill> : null}
        </span>
      ),
    },
    { key: 'lines', label: t('Lines', 'السطور'), align: 'right', render: (s) => <span className="ed-num">{s.lineCount ?? 0}</span> },
    { key: 'cod', label: t('COD collected', 'التحصيل'), align: 'right', render: (s) => perCurrency(s, (m) => <span className="ed-num">{abs(m.codTotal, m.currency)}</span>) },
    {
      key: 'amount',
      label: t('Balance', 'الرصيد'),
      align: 'right',
      render: (s) => perCurrency(s, (m) => (
        <span title={adminOwesText(m.adminAmount, m.whoOwes, isArabic, m.currency)}>
          <BalanceAmount
            align="end"
            testId="settlement-row-amount"
            amount={abs(m.adminAmount, m.currency)}
            owes={m.whoOwes}
            who={[
              m.whoOwes === 'client_owes_emdad'
                ? t('Client owes Emdad', 'العميل يدين لإمداد')
                : m.whoOwes === 'emdad_owes_client'
                  ? t('Emdad owes the client', 'إمداد تدين للعميل')
                  : t('Nothing owed', 'لا مستحقات'),
              partStateText(s, !!m.payment, isArabic),
            ].filter(Boolean).join(' · ')}
          />
        </span>
      )),
    },
    {
      key: 'created',
      label: t('Created', 'تاريخ الإنشاء'),
      render: (s) => (
        <span className="ed-num" title={new Date(s.createdAt).toLocaleString()}>
          {relativeTime(s.createdAt, isArabic)}
        </span>
      ),
    },
  ];

  const totals = list.data?.totals;
  const owes = (amount: string | null) => {
    const net = Number(amount ?? 0);
    return {
      tone: net > 0 ? ('red' as const) : net < 0 ? ('green' as const) : undefined,
      text: net > 0 ? t('Clients owe Emdad', 'العملاء يدينون لإمداد') : net < 0 ? t('Emdad owes clients', 'إمداد تدين للعملاء') : t('Nothing owed', 'لا مستحقات'),
    };
  };
  /** D-179: with SYP in the list, a line per currency instead of the one number. */
  const totalLines = (key: 'codTotal' | 'chargesTotal' | 'adjustmentsTotal' | 'net', all: SettlementTotals) =>
    all.parts.map((p) => (
      <b key={p.currency} className={`block${key === 'net' && owes(p.net).tone ? ` ed-${owes(p.net).tone}` : ''}`}>
        <bdi>{moneyText(p[key], p.currency, isArabic ? 'ar' : 'en')}</bdi>
        {key === 'chargesTotal' && p.chargesUsd !== undefined ? <small className="ed-strip-sub block">{moneyText(p.chargesUsd, 'USD', 'en')}</small> : null}
        {key === 'net' ? <small className="ed-strip-sub block">{owes(p.net).text}</small> : null}
      </b>
    ));

  const statusFilter = (
    <Select aria-label={t('Status', 'الحالة')} value={status} onChange={(e) => setStatus(e.target.value as SettlementStatus | '')}>
      <option value="">{t('All', 'الكل')}</option>
      {(Object.keys(SETTLEMENT_STATUS_LABEL) as SettlementStatus[]).map((s) => (
        <option key={s} value={s}>
          {statusLabel(s)}
        </option>
      ))}
    </Select>
  );

  const currencyFilter = (
    <Select data-testid="settlements-currency-filter" aria-label={t('Currency', 'العملة')} value={currency} onChange={(e) => setCurrency(e.target.value)}>
      <option value="">{t('All currencies', 'كل العملات')}</option>
      <option value="SYP">{t('Syrian lira (SYP)', 'ليرة سورية (ل.س)')}</option>
      <option value="USD">{t('US dollars (USD)', 'دولار أمريكي (USD)')}</option>
    </Select>
  );

  return (
    <Page>
      <PageHead
        title={t('Settlements', 'التسويات')}
        subtitle={t(
          'One settlement per client and period: COD collected less charges. A Draft is internal; Issued is shown to the client; Settled is final.',
          'تسوية لكل عميل وفترة: التحصيل ناقص الرسوم. المسودة داخلية؛ الصادرة تظهر للعميل؛ المسددة نهائية.',
        )}
        actions={
          <>
            <a
              href="/finance/settlements/dashboard"
              className="ed-btn"
              data-testid="settlements-dashboard-link"
              onClick={(e) => {
                e.preventDefault();
                navigate('/finance/settlements/dashboard');
              }}
            >
              {t('Finance dashboard', 'لوحة المالية')}
            </a>
            {canWrite ? (
              <Button variant="primary" icon="plus" data-testid="settlement-new-open" onClick={() => setCreateOpen(true)}>
                {t('New settlement', 'تسوية جديدة')}
              </Button>
            ) : null}
          </>
        }
      />
      <SectionSubNavCard isArabic={isArabic} />

      <FilterBar
        quick={
          <>
            {statusFilter}
            <ClientFilterSelect
              label={t('Client', 'العميل')}
              allLabel={t('All clients', 'كل العملاء')}
              clients={companies}
              value={companyId}
              onChange={setCompanyId}
            />
            {currencyFilter}
          </>
        }
        chips={chips}
        chipEditors={{
          status: () => statusFilter,
          currency: () => currencyFilter,
          client: (close) => (
          <ClientFilterSelect
            inTag
            label={t('Client', 'العميل')}
            allLabel={t('All clients', 'كل العملاء')}
            clients={companies}
            value={companyId}
            onChange={(id) => {
              setCompanyId(id);
              close();
            }}
          />
        ),
        }}
        resetLabel={t('Reset filters', 'إعادة تعيين الفلاتر')}
        resetTestId="settlements-reset-filters"
        onResetAll={resetFilters}
        removeLabel={(l) => t(`Remove ${l} filter`, `إزالة فلتر ${l}`)}
        resultCount={list.data ? t(`${list.data.total} settlements`, `${list.data.total} تسوية`) : null}
      />

      {totals ? (
        <SummaryStrip
          testId="settlement-list-totals"
          label={t('Totals', 'الإجماليات')}
          items={[
            { key: 'count', label: t('Settlements (not cancelled)', 'التسويات (غير الملغاة)'), value: totals.count },
            { key: 'cod', label: t('COD total', 'إجمالي التحصيل'), value: totals.net === null ? totalLines('codTotal', totals) : usd(totals.codTotal) },
            { key: 'charges', label: t('Charges', 'الرسوم'), value: totals.net === null ? totalLines('chargesTotal', totals) : usd(totals.chargesTotal) },
            { key: 'adj', label: t('Adjustments', 'التعديلات'), value: totals.net === null ? totalLines('adjustmentsTotal', totals) : totals.adjustmentsTotal },
            {
              key: 'net',
              label: t('Net (+ client owes Emdad)', 'الصافي (+ العميل يدين لإمداد)'),
              value: totals.net === null ? totalLines('net', totals) : totals.net,
              testId: 'settlement-list-net',
              ...(totals.net === null ? {} : { tone: owes(totals.net).tone, sub: owes(totals.net).text }),
            },
          ]}
        />
      ) : null}

      <DataTable
        columns={columns}
        rows={list.data?.items ?? []}
        rowKey={(s) => s.id}
        rowLabel={(s) => s.number}
        loading={list.isLoading}
        onRowClick={(s) => navigate(`/finance/settlements/${s.id}`)}
        rowMenuLabel={t('Open actions', 'فتح الإجراءات')}
        rowMenu={(s) => [
          { key: 'view', label: t('Open', 'فتح'), icon: 'eye', onClick: () => navigate(`/finance/settlements/${s.id}`) },
          { key: 'print', label: t('Print', 'طباعة'), icon: 'printer', onClick: () => navigate(`/finance/settlements/${s.id}/print`) },
        ]}
        labels={isArabic ? DATA_TABLE_LABELS_AR : DATA_TABLE_LABELS_EN}
        empty={
          <EmptyState
            icon="handshake"
            title={t('No settlements yet.', 'لا توجد تسويات بعد.')}
            text={
              chips.length
                ? t('No settlement matches these filters.', 'لا توجد تسوية تطابق هذه الفلاتر.')
                : t('Create one per client and period from the eligible items.', 'أنشئ تسوية لكل عميل وفترة من العناصر المؤهلة.')
            }
          />
        }
        pager={{ total: list.data?.total ?? 0, page, pageSize: PAGE_SIZE, onPageChange: setPage }}
      />

      <Sheet
        open={createOpen}
        title={t('New settlement', 'تسوية جديدة')}
        onClose={() => setCreateOpen(false)}
        closeLabel={t('Close', 'إغلاق')}
        footer={
          <>
            <Button
              data-testid="settlement-build"
              icon="layers"
              disabled={!newCompanyId || create.isPending}
              title={t('A draft with every eligible item of the client in the period', 'مسودة بكل العناصر المؤهلة للعميل في الفترة')}
              onClick={() => create.mutate(true)}
            >
              {t('Build from eligible items', 'بناء من العناصر المؤهلة')}
            </Button>
            <Button
              variant="primary"
              data-testid="settlement-create"
              disabled={!newCompanyId || create.isPending}
              onClick={() => create.mutate(false)}
            >
              {t('New draft', 'مسودة جديدة')}
            </Button>
          </>
        }
      >
        <Field label={t('Client', 'العميل')} htmlFor="settlement-new-company">
          <ClientFilterSelect
            label={t('Client', 'العميل')}
            allLabel={t('Choose a client', 'اختر عميلاً')}
            clients={companies}
            value={newCompanyId}
            onChange={setNewCompanyId}
            id="settlement-new-company"
            data-testid="settlement-new-company"
            className="w-full"
          />
        </Field>
        <Field label={t('From', 'من')} htmlFor="settlement-new-from" help={t('Leave empty for every date.', 'اتركه فارغاً لكل التواريخ.')}>
          <Input id="settlement-new-from" type="date" value={periodFrom} onChange={(e) => setPeriodFrom(e.target.value)} />
        </Field>
        <Field label={t('To', 'إلى')} htmlFor="settlement-new-to">
          <Input id="settlement-new-to" type="date" value={periodTo} onChange={(e) => setPeriodTo(e.target.value)} />
        </Field>
        <p className="ed-cell-sub">
          {t(
            '"New draft" starts empty; "Build from eligible items" adds every item of the client in the period. Nothing is shown to the client until you issue it.',
            '"مسودة جديدة" تبدأ فارغة؛ "بناء من العناصر المؤهلة" يضيف كل عناصر العميل في الفترة. لا يظهر شيء للعميل قبل الإصدار.',
          )}
        </p>
      </Sheet>
    </Page>
  );
}
