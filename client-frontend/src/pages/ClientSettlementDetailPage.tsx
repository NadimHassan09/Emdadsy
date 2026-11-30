import { useQuery } from '@tanstack/react-query';
import type { ReactElement, ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Alert, Badge, Card, Skeleton } from '@ds';

import { ClientMetricCard } from '../components/ClientMetricCard';
import { ClientPageIntro } from '../components/ClientPageIntro';
import { useClientArabic } from '../lib/client-ui-language';
import {
  ClientSettlementsService,
  SETTLEMENT_STATUS_TEXT,
  usd,
  type ClientSettlementLine,
} from '../services/clientSettlementsService';

function Table({ head, children }: { head: ReactNode[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-surface-muted text-xs uppercase text-text-muted">
          <tr>
            {head.map((h, i) => (
              <th key={i} className={`px-3 py-2 ${i === 0 ? 'text-start' : 'text-end'}`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** One settlement as the client sees it: orders, fees, corrections and the net. */
export function ClientSettlementDetailPage(): ReactElement {
  const { id = '' } = useParams();
  const ar = useClientArabic();
  const t = (en: string, arText: string) => (ar ? arText : en);
  const { data: s, isLoading, error } = useQuery({
    queryKey: ['client', 'settlements', id],
    queryFn: () => ClientSettlementsService.get(id),
    enabled: !!id,
  });

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error || !s) return <Alert variant="error" title={(error as Error)?.message ?? t('Settlement not found.', 'التسوية غير موجودة.')} />;

  const st = SETTLEMENT_STATUS_TEXT[s.status];
  const oms = s.lines.filter((l) => l.kind === 'oms');
  const other = s.lines.filter((l) => ['inbound', 'outbound', 'subscription', 'custom', 'carry_forward'].includes(l.kind));
  const corrections = s.lines.filter((l) => l.kind === 'correction');
  const net = Number(s.summary.net);
  const td = 'px-3 py-2 text-end tabular-nums';

  const kindText = (l: ClientSettlementLine) =>
    ({
      inbound: t('Inbound order fee', 'رسوم طلب وارد'),
      outbound: t('Outbound order fee', 'رسوم طلب صادر'),
      subscription: t('Subscription', 'الاشتراك'),
      custom: t('Other', 'أخرى'),
      carry_forward: t('Carried from a previous settlement', 'مرحّل من تسوية سابقة'),
    })[l.kind as 'inbound'] ?? l.kind;

  return (
    <div className="space-y-4">
      <ClientPageIntro
        title={`${t('Settlement', 'تسوية')} ${s.number}`}
        description={<Badge tone={st.tone}>{ar ? st.ar : st.en}</Badge>}
        actions={<Link to="/finances" className="text-sm underline">{t('All settlements', 'كل التسويات')}</Link>}
      />
      {s.status === 'settled' && s.reference ? (
        <Alert variant="success" title={`${t('Payment reference', 'مرجع الدفع')}: ${s.reference}`} />
      ) : null}
      {s.status === 'cancelled' ? (
        <Alert variant="info" title={t('This settlement was cancelled. Its orders will appear in a later settlement.', 'أُلغيت هذه التسوية. ستظهر طلباتها في تسوية لاحقة.')} />
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <ClientMetricCard title={t('COD collected', 'المبالغ المحصّلة')} value={usd(s.summary.totalCod)} />
        <ClientMetricCard title={t('Emdad fees', 'رسوم إمداد')} value={usd(s.summary.totalFees)} />
        <ClientMetricCard
          title={t('Net', 'الصافي')}
          value={usd(s.summary.net)}
          hint={net >= 0 ? t('Paid to you', 'يُدفع لك') : t('Owed to Emdad', 'مستحق لإمداد')}
          emphasize
        />
      </div>

      <Card padding="none">
        <p className="px-3 pt-3 font-semibold">{t('Orders', 'الطلبات')} ({oms.length})</p>
        <Table head={[t('Order', 'الطلب'), t('COD', 'المبلغ'), t('COD fee', 'رسوم الدفع عند الاستلام'), t('Order fee', 'رسوم الطلب'), t('Shipping fee', 'رسوم الشحن'), t('Net', 'الصافي')]}>
          {oms.map((l) => (
            <tr key={l.id} className="border-t border-border-subtle">
              <td className="px-3 py-2 font-mono">{l.orderNumber}</td>
              <td className={td}>{usd(l.cod)}</td>
              <td className={td}>{usd(l.codFee)}</td>
              <td className={td}>{usd(l.fulfillmentFee)}</td>
              <td className={td}>
                {usd(l.shippingFee)}
                {l.shippingFeeAdjustment ? (
                  <div className="text-xs text-text-muted">
                    {t('Changed', 'تم التعديل')}: {usd(l.shippingFeeAdjustment.from)} → {usd(l.shippingFeeAdjustment.to)} — {l.shippingFeeAdjustment.reason}
                  </div>
                ) : null}
              </td>
              <td className={`${td} font-semibold`}>{usd(l.net)}</td>
            </tr>
          ))}
        </Table>
      </Card>

      {other.length ? (
        <Card padding="none">
          <p className="px-3 pt-3 font-semibold">{t('Fees and other items', 'الرسوم والبنود الأخرى')}</p>
          <Table head={[t('Item', 'البند'), t('Amount', 'المبلغ')]}>
            {other.map((l) => (
              <tr key={l.id} className="border-t border-border-subtle">
                <td className="px-3 py-2">
                  <div>{kindText(l)} {l.orderNumber ? <span className="font-mono">{l.orderNumber}</span> : null}</div>
                  {l.title && l.kind !== 'subscription' ? <div className="text-xs text-text-muted">{l.title}</div> : null}
                  {l.description ? <div className="text-xs text-text-muted">{l.description}</div> : null}
                </td>
                <td className={`${td} font-semibold`}>{usd(l.net)}</td>
              </tr>
            ))}
          </Table>
        </Card>
      ) : null}

      {corrections.length ? (
        <Card padding="none">
          <p className="px-3 pt-3 font-semibold">{t('Corrections to earlier settlements', 'تصحيحات لتسويات سابقة')}</p>
          <Table head={[t('Order', 'الطلب'), t('Why', 'السبب'), t('COD', 'المبلغ'), t('Fees', 'الرسوم'), t('Net', 'الصافي')]}>
            {corrections.map((l) => (
              <tr key={l.id} className="border-t border-border-subtle">
                <td className="px-3 py-2 font-mono">
                  {l.orderNumber}
                  {l.referenceSettlementNumber ? <div className="text-xs text-text-muted">{l.referenceSettlementNumber}</div> : null}
                </td>
                <td className="px-3 py-2 text-end">{l.reason ?? '—'}</td>
                <td className={td}>{usd(l.cod)}</td>
                <td className={td}>{usd(Number(l.codFee ?? 0) + Number(l.fulfillmentFee ?? 0) + Number(l.shippingFee ?? 0))}</td>
                <td className={`${td} font-semibold`}>{usd(l.net)}</td>
              </tr>
            ))}
          </Table>
        </Card>
      ) : null}
    </div>
  );
}
