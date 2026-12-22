import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { Card, ListPageHeader } from '@ds';

import { CompaniesApi } from '../../api/companies';
import { SettlementsApi, type FinanceDashboard } from '../../api/settlements';
import { Column, DataTable } from '../../components/DataTable';
import { SETTLEMENT_STATUS_LABEL } from '../../lib/settlements';
import { ClientFilterSelect } from '../../components/ClientFilterSelect';

type OpenRow = FinanceDashboard['open'][number];

/**
 * FIN-0121 (D-102): what is open across clients. Each figure is one bucket, so nothing is counted twice;
 * every card opens the list behind it.
 */
export function FinanceDashboardPage() {
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [companyId, setCompanyId] = useState('');
  const q = useQuery({ placeholderData: keepPreviousData, queryKey: ['finance', 'settlements', 'dashboard', companyId], queryFn: () => SettlementsApi.dashboard(companyId || undefined) });
  const companies = useQuery({ queryKey: ['companies', 'settlements'], queryFn: () => CompaniesApi.list() });
  const d = q.data;
  const withCompany = (path: string) => (companyId ? `${path}${path.includes('?') ? '&' : '?'}companyId=${companyId}` : path);

  const cards: Array<{ key: string; label: string; amount: string; count?: number; to: string; hint: string }> = d
    ? [
        { key: 'emdad-owes', label: t('Emdad owes clients', 'إمداد تدين للعملاء'), amount: d.emdadOwesClients.amount, count: d.emdadOwesClients.count, to: withCompany('/finance/settlements?status=issued'), hint: t('Issued settlements', 'تسويات صادرة') },
        { key: 'clients-owe', label: t('Clients owe Emdad', 'العملاء يدينون لإمداد'), amount: d.clientsOweEmdad.amount, count: d.clientsOweEmdad.count, to: withCompany('/finance/settlements?status=issued'), hint: t('Issued settlements', 'تسويات صادرة') },
        { key: 'available', label: t('Available COD not on a settlement', 'تحصيل متاح غير مضاف لتسوية'), amount: d.availableUnsettledCod.amount, count: d.availableUnsettledCod.count, to: withCompany('/oms/cod?status=available'), hint: t('Ready to settle', 'جاهز للتسوية') },
        { key: 'on-open', label: t('COD on open settlements', 'تحصيل على تسويات مفتوحة'), amount: d.codOnOpenSettlements.amount, count: d.codOnOpenSettlements.count, to: withCompany('/finance/settlements?status=draft'), hint: t('Draft and Issued', 'مسودة وصادرة') },
        { key: 'pending', label: t('Pending COD', 'تحصيل معلق'), amount: d.pendingCod.amount, count: d.pendingCod.count, to: withCompany('/oms/cod?status=pending'), hint: t('Not available yet', 'غير متاح بعد') },
        { key: 'subscriptions', label: t('Unsettled subscriptions', 'اشتراكات غير مسددة'), amount: d.unsettledSubscriptions.amount, to: withCompany('/finance/settlements?status=issued'), hint: t('On open settlements', 'على تسويات مفتوحة') },
        { key: 'adjustments', label: t('Open adjustments', 'تعديلات مفتوحة'), amount: d.openAdjustments.amount, to: withCompany('/finance/settlements?status=draft'), hint: t('Custom and correction lines', 'سطور مخصصة وتصحيحية') },
      ]
    : [];

  const columns: Column<OpenRow>[] = [
    { header: t('Number', 'الرقم'), accessor: (r) => <Link className="text-brand-600 underline" to={`/finance/settlements/${r.id}`}>{r.number}</Link> },
    { header: t('Client', 'العميل'), accessor: (r) => r.company.name },
    { header: t('Status', 'الحالة'), accessor: (r) => t(SETTLEMENT_STATUS_LABEL[r.status].en, SETTLEMENT_STATUS_LABEL[r.status].ar) },
    { header: t('COD', 'التحصيل'), accessor: (r) => r.codTotal },
    { header: t('Charges', 'الرسوم'), accessor: (r) => r.chargesTotal },
    { header: t('Amount (+ client owes Emdad)', 'المبلغ (+ العميل يدين لإمداد)'), accessor: (r) => r.adminAmount },
  ];

  return (
    <div className="space-y-4">
      <ListPageHeader
        title={t('Finance dashboard', 'لوحة المالية')}
        icon="fa-chart-pie"
        subtitle={t('Open money by bucket. Each amount is counted once. There are no carried-forward balances.', 'الأموال المفتوحة حسب الفئة. كل مبلغ يُحسب مرة واحدة. لا توجد أرصدة مرحلة.')}
      />
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1 text-sm">
          {t('Client', 'العميل')}
          <ClientFilterSelect
            label={t('Client', 'العميل')}
            allLabel={t('All clients', 'كل العملاء')}
            clients={companies.data}
            value={companyId}
            onChange={setCompanyId}
            data-testid="dashboard-company"
            className="w-56"
          />
        </div>
        <Link to="/finance/settlements" className="text-sm text-brand-600 underline">{t('All settlements', 'كل التسويات')}</Link>
      </div>
      {q.isLoading && <div>{t('Loading…', 'جارٍ التحميل…')}</div>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => (
          <Link key={c.key} to={c.to} data-testid={`dashboard-card-${c.key}`}>
            <Card>
              <div className="p-3">
                <div className="text-sm text-text-muted">{c.label}</div>
                <div className="text-2xl font-semibold" data-testid={`dashboard-amount-${c.key}`}>${c.amount}</div>
                <div className="text-xs text-text-muted">
                  {c.count != null ? `${c.count} · ` : ''}
                  {c.hint}
                </div>
              </div>
            </Card>
          </Link>
        ))}
      </div>
      {d && (
        <div className="text-sm text-text-muted">
          {t(`${d.drafts} draft(s), ${d.issued} issued.`, `${d.drafts} مسودة، ${d.issued} صادرة.`)}
        </div>
      )}
      <DataTable columns={columns} rows={d?.open ?? []} rowKey={(r) => r.id} loading={q.isLoading} empty={t('No open settlements.', 'لا توجد تسويات مفتوحة.')} />
    </div>
  );
}
