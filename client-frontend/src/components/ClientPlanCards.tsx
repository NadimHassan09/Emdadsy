import { useQuery } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { Card } from '@ds';

import { useClientArabic } from '../lib/client-ui-language';
import { ClientSettlementsService, usd } from '../services/clientSettlementsService';

/** The rates this client is charged (its own plan only). */
export function ClientPlanRatesCard(): ReactElement | null {
  const ar = useClientArabic();
  const t = (en: string, arText: string) => (ar ? arText : en);
  const { data } = useQuery({ queryKey: ['client', 'billing', 'plan'], queryFn: () => ClientSettlementsService.myPlan() });
  if (!data) return null;
  const rows: Array<[string, string]> = [
    [t('Subscription per cycle', 'الاشتراك لكل دورة'), `${usd(data.fixedSubscriptionFee)} / ${data.cycleLengthDays} ${t('days', 'يوم')}`],
    [t('Fee per e-commerce (OMS) order', 'رسوم طلب المتجر (OMS)'), usd(data.omsOrderFee)],
    [t('COD fee', 'رسوم الدفع عند الاستلام'), `${Number(data.codFeePercent).toFixed(2)}%`],
    [t('Fee per inbound order', 'رسوم طلب الوارد'), usd(data.inboundOrderFee)],
    [t('Fee per outbound order', 'رسوم طلب الصادر'), usd(data.outboundOrderFee)],
  ];
  return (
    <Card padding="md">
      <p className="mb-3 font-semibold">{t('Your rates', 'أسعارك')}</p>
      <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 border-b border-border-subtle pb-1">
            <dt className="text-text-muted">{label}</dt>
            <dd className="font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs text-text-muted">
        {t(
          'Order, COD and shipping fees are deducted in your settlements. Each order uses the rates in force when it was created.',
          'تُخصم رسوم الطلبات والدفع عند الاستلام والشحن ضمن تسوياتك. يُحتسب كل طلب بالأسعار السارية عند إنشائه.',
        )}
      </p>
    </Card>
  );
}

/** Changes Emdad made to this order's shipping fee, with the reason. Hidden when there are none. */
export function ShippingFeeHistoryCard({ omsOrderId }: { omsOrderId: string }): ReactElement | null {
  const ar = useClientArabic();
  const t = (en: string, arText: string) => (ar ? arText : en);
  const { data } = useQuery({
    queryKey: ['client', 'oms', omsOrderId, 'shipping-fee-history'],
    queryFn: () => ClientSettlementsService.shippingFeeHistory(omsOrderId),
    enabled: !!omsOrderId,
  });
  if (!data?.length) return null;
  return (
    <Card padding="md">
      <p className="mb-2 font-semibold">{t('Shipping fee changes', 'تعديلات رسوم الشحن')}</p>
      <ul className="space-y-1 text-sm">
        {data.map((c, i) => (
          <li key={i}>
            <span className="tabular-nums">{usd(c.from)} → {usd(c.to)}</span> — {c.reason}{' '}
            <span className="text-xs text-text-muted">({new Date(c.at).toLocaleDateString(ar ? 'ar' : 'en-GB')})</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
