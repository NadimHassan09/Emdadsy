import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Alert, Skeleton } from '@ds';

import { SettlementsApi, type SettlementListItem } from '../../api/settlements';
import { AdminListPageShell } from '../../components/AdminListPageShell';
import { DataTable, type Column } from '../../components/DataTable';
import { FinanceNav } from '../../components/finance/FinanceNav';
import { KpiCard, SettlementStatusBadge, useFinanceLabels, usd } from '../../components/finance/finance-ui';

/** Finance dashboard: what is owed, what COD is waiting, and settlements in progress. */
export function FinanceDashboardPage() {
  const navigate = useNavigate();
  const { L, t, isArabic } = useFinanceLabels();
  const dash = useQuery({ queryKey: ['settlements', 'dashboard'], queryFn: () => SettlementsApi.dashboard() });
  const open = useQuery({
    queryKey: ['settlements', 'list', 'open'],
    queryFn: async () => {
      const [drafts, issued] = await Promise.all([
        SettlementsApi.list({ status: 'draft', limit: 20 }),
        SettlementsApi.list({ status: 'issued', limit: 20 }),
      ]);
      return [...issued.items, ...drafts.items];
    },
  });

  const columns: Column<SettlementListItem>[] = [
    { header: L('number'), accessor: (r) => <span className="font-mono">{r.number}</span> },
    { header: L('client'), accessor: (r) => r.companyName },
    { header: L('status'), accessor: (r) => <SettlementStatusBadge status={r.status} /> },
    { header: L('totalCod'), accessor: (r) => usd(r.summary?.totalCod), className: 'text-end tabular-nums' },
    { header: L('totalFees'), accessor: (r) => usd(r.summary?.totalFees), className: 'text-end tabular-nums' },
    { header: L('net'), accessor: (r) => <strong>{usd(r.net)}</strong>, className: 'text-end tabular-nums' },
  ];

  const d = dash.data;
  return (
    <AdminListPageShell icon="Reports" title={L('dashboard')} isArabic={isArabic} showSectionNav={false}>
      <FinanceNav />
      {dash.error ? <Alert variant="error" title={(dash.error as Error).message} /> : null}
      {dash.isLoading || !d ? (
        <Skeleton className="h-28 w-full" />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <KpiCard title={L('owedToClients')} value={usd(d.owedToClients)} tone="success" sub={t(`${d.issuedCount} issued`, `${d.issuedCount} صادرة`)} />
          <KpiCard title={L('owedByClients')} value={usd(d.owedByClients)} tone={Number(d.owedByClients) > 0 ? 'danger' : 'default'} />
          <KpiCard title={L('codAvailable')} value={usd(d.codAvailableUnsettled)} />
          <KpiCard title={L('codPending')} value={usd(d.codPending)} tone="warning" />
          <KpiCard title={L('unpaidSubscriptions')} value={usd(d.unpaidSubscriptions)} />
          <KpiCard
            title={L('carriedForward')}
            value={usd(d.carriedForwardOpen)}
            sub={t(`${d.draftCount} draft(s) in progress`, `${d.draftCount} مسودة قيد العمل`)}
          />
        </div>
      )}
      <DataTable
        title={t('Drafts and issued settlements', 'المسودات والتسويات الصادرة')}
        columns={columns}
        rows={open.data ?? []}
        rowKey={(r) => r.id}
        loading={open.isLoading}
        onRowClick={(r) => navigate(`/finance/settlements/${r.id}`)}
        empty={t('Nothing in progress.', 'لا توجد تسويات قيد العمل.')}
      />
    </AdminListPageShell>
  );
}
