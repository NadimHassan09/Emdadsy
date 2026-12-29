import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { Card, ListPageHeader } from '@ds';

import { CompaniesApi } from '../../api/companies';
import { EligibilityApi, type EligibleItemRow, type ExcludedItemRow } from '../../api/finance';
import { Column, DataTable } from '../../components/DataTable';
import { FinanceNav } from '../../components/finance/FinanceNav';
import {
  BASIS_LABEL,
  FLAG_LABEL,
  KIND_LABEL,
  eligibilityQuery,
  label,
  newestFirst,
  periodProblem,
  sourceLink,
} from '../../lib/eligibility';
import { moneyText } from '../../../../shared/lib/money-text';
import { CURRENCY_LABEL, normalizeCurrency } from '../../lib/money';
import { shippingFeeText } from '../../lib/order-money-cell';
import { ClientFilterSelect } from '../../components/ClientFilterSelect';

function when(v: string | null | undefined): string {
  return v ? new Date(v).toLocaleString() : '—';
}

/**
 * Milestone 9: read-only preview of what can go on a client's settlement (eligibility rules
 * FIN-0076..FIN-0081, FIN-0184), and recent orders that cannot, with the reason. Nothing is
 * created here; settlements arrive with Milestone 10.
 */
export function EligibleItemsPage() {
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);

  const [companyId, setCompanyId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const problem = periodProblem(from, to, isArabic);

  const companiesQuery = useQuery({ queryKey: ['companies', 'eligibility'], queryFn: () => CompaniesApi.list() });
  const query = eligibilityQuery(companyId, from, to);
  const previewQuery = useQuery({
    queryKey: ['finance', 'eligibility', query],
    queryFn: () => EligibilityApi.preview(query),
    enabled: !!companyId && !problem,
  });
  const data = previewQuery.data;
  /** Dollars as this page always wrote them; lira as everywhere else. */
  const codText = (amount: string, currency: string) => (currency === 'USD' ? `${amount} USD` : moneyText(amount, currency, isArabic ? 'ar' : 'en'));
  // D-171: a shop with dollars alone keeps the table it has.
  const hasLira = !!data?.items.some((r) => r.currency === 'SYP_NEW');

  const columns: Column<EligibleItemRow>[] = [
    { header: t('Type', 'النوع'), accessor: (r) => label(KIND_LABEL[r.kind], isArabic) },
    {
      header: t('Order', 'الطلب'),
      accessor: (r) => (
        <Link className="font-medium text-brand-600 underline" to={sourceLink(r.kind, r.sourceId)}>
          {r.orderNumber || r.sourceId.slice(0, 8)}
        </Link>
      ),
    },
    { header: t('Why eligible', 'سبب الأهلية'), accessor: (r) => label(BASIS_LABEL[r.basis], isArabic, r.basis) },
    { header: t('Eligible since', 'مؤهل منذ'), accessor: (r) => when(r.eligibleAt) },
    { header: t('Left the warehouse', 'غادر المستودع'), accessor: (r) => (r.kind === 'inbound' ? '—' : when(r.leftWarehouseAt)) },
    ...(hasLira
      ? [
          {
            header: t('Currency', 'العملة'),
            accessor: (r: EligibleItemRow) => (
              <span data-testid="eligible-currency">{label(CURRENCY_LABEL[normalizeCurrency(r.currency)].short, isArabic)}</span>
            ),
          },
        ]
      : []),
    {
      header: t('Fulfillment fee (fixed)', 'رسوم التنفيذ (مثبتة)'),
      accessor: (r) => (r.price ? (r.price.fulfillmentFee === null ? '—' : `${r.price.fulfillmentFee} USD`) : <span className="text-status-warning-fg">{t('Not fixed', 'غير مثبت')}</span>),
    },
    { header: t('Shipping fee', 'رسوم الشحن'), accessor: (r) => (r.kind === 'inbound' ? '—' : shippingFeeText(r, isArabic)) },
    {
      header: t('COD', 'التحصيل'),
      accessor: (r) =>
        r.cod ? `${codText(r.cod.currentAmount, r.cod.currency)}${r.price ? ` (${t('fee', 'رسوم')} ${r.price.codFeePercent}%)` : ''}` : '—',
    },
    {
      header: t('Notes', 'ملاحظات'),
      accessor: (r) =>
        r.flags.length ? (
          <span className="text-status-warning-fg">{r.flags.map((f) => label(FLAG_LABEL[f], isArabic, f)).join('; ')}</span>
        ) : (
          '—'
        ),
    },
  ];

  const excludedColumns: Column<ExcludedItemRow>[] = [
    { header: t('Type', 'النوع'), accessor: (r) => label(KIND_LABEL[r.kind], isArabic) },
    {
      header: t('Order', 'الطلب'),
      accessor: (r) => (
        <Link className="font-medium text-brand-600 underline" to={sourceLink(r.kind, r.sourceId)}>
          {r.orderNumber || r.sourceId.slice(0, 8)}
        </Link>
      ),
    },
    { header: t('Status', 'الحالة'), accessor: (r) => r.status },
    {
      header: t('Why not eligible', 'سبب عدم الأهلية'),
      accessor: (r) => (
        <span>
          {label(r.reasonText, isArabic, r.reason)}
          {/* D-111: the rates are missing; Needs attention lists the plan. */}
          {r.reason === 'fee_rule_missing' && (
            <Link className="ms-1 text-brand-600 underline" to="/finance/needs-attention">
              {t('Needs attention', 'يحتاج انتباه')}
            </Link>
          )}
        </span>
      ),
    },
    { header: t('Updated', 'آخر تحديث'), accessor: (r) => when(r.updatedAt) },
  ];

  return (
    <div className="space-y-4">
      <ListPageHeader
        title={t('Eligible items', 'العناصر المؤهلة')}
        icon="fa-list-check"
        subtitle={t(
          'What can go on a client settlement, by the eligibility rules (read only). Nothing is created here.',
          'ما يمكن إدراجه في تسوية العميل وفق قواعد الأهلية (للقراءة فقط). لا يُنشأ شيء هنا.',
        )}
      />
      <FinanceNav />

      <Card>
        <div className="flex flex-wrap items-end gap-3 p-3">
          <div className="flex flex-col gap-1 text-sm">
            {t('Client', 'العميل')}
            <ClientFilterSelect
              label={t('Client', 'العميل')}
              allLabel={t('Choose a client', 'اختر عميلاً')}
              clients={companiesQuery.data}
              value={companyId}
              onChange={setCompanyId}
              className="w-56"
            />
          </div>
          <label className="flex flex-col gap-1 text-sm">
            {t('From', 'من')}
            <input
              type="date"
              className="rounded-md border border-border-subtle bg-surface px-2 py-1"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {t('To', 'إلى')}
            <input
              type="date"
              className="rounded-md border border-border-subtle bg-surface px-2 py-1"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
          {problem ? <span className="text-sm text-status-error-fg">{problem}</span> : null}
        </div>
      </Card>

      {!companyId ? (
        <Card>
          <p className="p-4 text-sm text-text-muted">{t('Choose a client to see its eligible items.', 'اختر عميلاً لعرض عناصره المؤهلة.')}</p>
        </Card>
      ) : null}

      {data ? (
        <Card>
          <dl className="grid grid-cols-2 gap-3 p-3 text-sm md:grid-cols-5" data-testid="eligibility-totals">
            <div>
              <dt className="text-text-muted">{t('Eligible items', 'العناصر المؤهلة')}</dt>
              <dd className="text-lg font-semibold" data-testid="eligibility-count">{data.totals.count}</dd>
            </div>
            <div>
              <dt className="text-text-muted">{t('Fulfillment fees', 'رسوم التنفيذ')}</dt>
              <dd className="text-lg font-semibold">{data.totals.fulfillmentFees} USD</dd>
            </div>
            <div>
              <dt className="text-text-muted">{t('Shipping fees', 'رسوم الشحن')}</dt>
              <dd className="text-lg font-semibold">{data.totals.shippingFees} USD</dd>
            </div>
            <div>
              <dt className="text-text-muted">{t('Available COD', 'التحصيل المتاح')}</dt>
              {data.totals.cod !== null ? (
                <dd className="text-lg font-semibold">{data.totals.cod} USD</dd>
              ) : (
                data.totals.codByCurrency.map((c) => (
                  <dd key={c.currency} className="text-lg font-semibold">
                    {codText(c.amount, c.currency)}
                  </dd>
                ))
              )}
            </div>
            <div>
              <dt className="text-text-muted">{t('Without a fixed price', 'بدون سعر مثبت')}</dt>
              <dd className="text-lg font-semibold">{data.totals.withoutPrice}</dd>
            </div>
          </dl>
        </Card>
      ) : null}

      {companyId ? (
        <>
          <DataTable
            title={t('Eligible', 'مؤهل')}
            columns={columns}
            rows={newestFirst(data?.items ?? [])}
            rowKey={(r) => `${r.kind}:${r.sourceId}`}
            loading={previewQuery.isLoading}
            empty={t('No eligible items for this client and period.', 'لا توجد عناصر مؤهلة لهذا العميل وهذه الفترة.')}
          />
          <DataTable
            title={t('Not eligible (recent orders)', 'غير مؤهل (أحدث الطلبات)')}
            columns={excludedColumns}
            rows={data?.excluded ?? []}
            rowKey={(r) => `${r.kind}:${r.sourceId}`}
            loading={previewQuery.isLoading}
            empty={t('No other orders.', 'لا توجد طلبات أخرى.')}
          />
        </>
      ) : null}
    </div>
  );
}
