import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { Card, ListPageHeader } from '@ds';

import { CompaniesApi } from '../../api/companies';
import { SettlementsApi, type CurrencyFigure, type FinanceDashboard } from '../../api/settlements';
import { Column, DataTable } from '../../components/DataTable';
import { moneyText } from '../../../../shared/lib/money-text';
import { figureLines, partStateText, SETTLEMENT_STATUS_LABEL } from '../../lib/settlements';
import { ClientFilterSelect } from '../../components/ClientFilterSelect';
import { InDollars } from '../../components/finance/SettlementStatementView';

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

  const cards: Array<{ key: string; label: string; figure: CurrencyFigure; count?: number; to: string; hint: string }> = d
    ? [
        { key: 'emdad-owes', label: t('Emdad owes clients', 'إمداد تدين للعملاء'), figure: d.emdadOwesClients, count: d.emdadOwesClients.count, to: withCompany('/finance/settlements?status=issued'), hint: t('Issued settlements', 'تسويات صادرة') },
        { key: 'clients-owe', label: t('Clients owe Emdad', 'العملاء يدينون لإمداد'), figure: d.clientsOweEmdad, count: d.clientsOweEmdad.count, to: withCompany('/finance/settlements?status=issued'), hint: t('Issued settlements', 'تسويات صادرة') },
        { key: 'available', label: t('Available COD not on a settlement', 'تحصيل متاح غير مضاف لتسوية'), figure: d.availableUnsettledCod, count: d.availableUnsettledCod.count, to: withCompany('/oms/cod?status=available'), hint: t('Ready to settle', 'جاهز للتسوية') },
        { key: 'on-open', label: t('COD on open settlements', 'تحصيل على تسويات مفتوحة'), figure: d.codOnOpenSettlements, count: d.codOnOpenSettlements.count, to: withCompany('/finance/settlements?status=draft'), hint: t('Draft and Issued', 'مسودة وصادرة') },
        { key: 'pending', label: t('Pending COD', 'تحصيل معلق'), figure: d.pendingCod, count: d.pendingCod.count, to: withCompany('/oms/cod?status=pending'), hint: t('Not available yet', 'غير متاح بعد') },
        { key: 'subscriptions', label: t('Unsettled subscriptions', 'اشتراكات غير مسددة'), figure: d.unsettledSubscriptions, to: withCompany('/finance/settlements?status=issued'), hint: t('On open settlements', 'على تسويات مفتوحة') },
        { key: 'adjustments', label: t('Open adjustments', 'تعديلات مفتوحة'), figure: d.openAdjustments, to: withCompany('/finance/settlements?status=draft'), hint: t('Custom and correction lines', 'سطور مخصصة وتصحيحية') },
      ]
    : [];

  /** Dollars alone: the plain number. With SYP: a line per currency, and which one is paid. */
  const perCurrency = (r: OpenRow, amount: 'codTotal' | 'chargesTotal' | 'adminAmount') =>
    r.parts.every((p) => p.currency === 'USD')
      ? r.parts[0]?.[amount]
      : r.parts.map((p) => {
          const state = amount === 'adminAmount' ? partStateText(r, p.paid, isArabic) : null;
          return (
            <span key={p.currency} className="block whitespace-nowrap">
              <bdi>{moneyText(p[amount], p.currency, isArabic ? 'ar' : 'en')}</bdi>
              {state ? ` · ${state}` : ''}
              {amount === 'chargesTotal' ? <InDollars amount={p.chargesUsd} /> : null}
            </span>
          );
        });

  const columns: Column<OpenRow>[] = [
    { header: t('Number', 'الرقم'), accessor: (r) => <Link className="text-brand-600 underline" to={`/finance/settlements/${r.id}`}>{r.number}</Link> },
    { header: t('Client', 'العميل'), accessor: (r) => r.company.name },
    { header: t('Status', 'الحالة'), accessor: (r) => t(SETTLEMENT_STATUS_LABEL[r.status].en, SETTLEMENT_STATUS_LABEL[r.status].ar) },
    { header: t('COD', 'التحصيل'), accessor: (r) => perCurrency(r, 'codTotal') },
    { header: t('Charges', 'الرسوم'), accessor: (r) => perCurrency(r, 'chargesTotal') },
    { header: t('Amount (+ client owes Emdad)', 'المبلغ (+ العميل يدين لإمداد)'), accessor: (r) => perCurrency(r, 'adminAmount') },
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
                <div className="text-2xl font-semibold" data-testid={`dashboard-amount-${c.key}`}>
                  {figureLines(c.figure, isArabic).map(({ text, note }) => (
                    <span key={text + note} className="block">
                      <bdi>{text}</bdi>
                      {note ? <small className="block text-xs font-normal text-text-muted">{note}</small> : null}
                    </span>
                  ))}
                </div>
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
