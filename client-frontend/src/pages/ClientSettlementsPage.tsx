import { useQuery } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Badge, Card, Skeleton } from '@ds';

import { ClientMetricCard } from '../components/ClientMetricCard';
import { ClientPageIntro } from '../components/ClientPageIntro';
import { useClientArabic } from '../lib/client-ui-language';
import {
  ClientSettlementsService,
  usd,
  SETTLEMENT_STATUS_TEXT,
} from '../services/clientSettlementsService';


/** The client's settlements: COD collected minus Emdad fees, per period. */
export function ClientSettlementsPage(): ReactElement {
  const ar = useClientArabic();
  const t = (en: string, arText: string) => (ar ? arText : en);
  const navigate = useNavigate();
  const { data, isLoading, error } = useQuery({ queryKey: ['client', 'settlements'], queryFn: () => ClientSettlementsService.list() });

  const rows = data ?? [];
  const awaiting = rows.filter((r) => r.status === 'issued');
  const awaitingNet = awaiting.reduce((sum, r) => sum + Number(r.summary.net), 0);
  const lastSettled = rows.find((r) => r.status === 'settled');

  return (
    <div className="space-y-4">
      <ClientPageIntro
        title={t('Settlements', 'التسويات')}
        description={t(
          'Each settlement lists your collected COD, minus Emdad fees (order, COD and shipping fees, subscription), and the net amount. A positive net is paid to you; a negative net is owed to Emdad.',
          'تعرض كل تسوية مبالغ الدفع عند الاستلام المحصّلة مطروحاً منها رسوم إمداد (رسوم الطلب والدفع عند الاستلام والشحن والاشتراك) والصافي. الصافي الموجب يُدفع لك، والسالب مستحق لإمداد.',
        )}
      />
      {error ? <Alert variant="error" title={(error as Error).message} /> : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <ClientMetricCard title={t('Awaiting payment', 'بانتظار الدفع')} value={usd(awaitingNet)} hint={t(`${awaiting.length} settlement(s)`, `${awaiting.length} تسوية`)} loading={isLoading} />
        <ClientMetricCard title={t('Last settled', 'آخر تسوية')} value={lastSettled ? usd(lastSettled.summary.net) : '—'} hint={lastSettled?.number} loading={isLoading} />
        <ClientMetricCard title={t('Settlements', 'التسويات')} value={String(rows.length)} loading={isLoading} />
      </div>
      <Card padding="none" className="overflow-x-auto">
        {isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : rows.length === 0 ? (
          <p className="p-6 text-sm text-text-muted">{t('No settlements yet.', 'لا توجد تسويات بعد.')}</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface-muted text-start text-xs uppercase text-text-muted">
              <tr>
                <th className="px-3 py-2 text-start">{t('Number', 'الرقم')}</th>
                <th className="px-3 py-2 text-start">{t('Status', 'الحالة')}</th>
                <th className="px-3 py-2 text-end">{t('COD', 'الدفع عند الاستلام')}</th>
                <th className="px-3 py-2 text-end">{t('Fees', 'الرسوم')}</th>
                <th className="px-3 py-2 text-end">{t('Net', 'الصافي')}</th>
                <th className="px-3 py-2 text-start">{t('Date', 'التاريخ')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const st = SETTLEMENT_STATUS_TEXT[r.status];
                return (
                  <tr key={r.id} className="cursor-pointer border-t border-border-subtle hover:bg-surface-muted" onClick={() => navigate(`/finances/${r.id}`)}>
                    <td className="px-3 py-2 font-mono">{r.number}</td>
                    <td className="px-3 py-2"><Badge tone={st.tone}>{ar ? st.ar : st.en}</Badge></td>
                    <td className="px-3 py-2 text-end tabular-nums">{usd(r.summary.totalCod)}</td>
                    <td className="px-3 py-2 text-end tabular-nums">{usd(r.summary.totalFees)}</td>
                    <td className="px-3 py-2 text-end font-semibold tabular-nums">{usd(r.summary.net)}</td>
                    <td className="px-3 py-2">{new Date(r.settledAt ?? r.issuedAt ?? r.cancelledAt ?? Date.now()).toLocaleDateString(ar ? 'ar' : 'en-GB')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
