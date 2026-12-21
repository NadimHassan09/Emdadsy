import { useQuery } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { Alert, Icon, Page, PageHead } from '@ds5';

import { OutboundApi } from '../../api/outbound';
import { OutboundOrderForm } from '../../components/orders/OutboundOrderForm';
import { QK } from '../../constants/query-keys';
import { tr } from '../../lib/ui-text';

/** New outbound order; with an id in the address, the warehouse plan of that order (before approval). */
export function OutboundCreatePage(): ReactElement {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const existing = useQuery({
    queryKey: [...QK.outboundOrders, id],
    queryFn: () => OutboundApi.get(id!),
    enabled: !!id,
  });
  return (
    <div className="mx-auto w-full max-w-4xl pb-10">
      <Page>
        <nav aria-label="Breadcrumb">
          <Link to={id ? `/orders/outbound/${id}` : '/orders/outbound'} className="ed-back">
            <Icon name="chevron-left" />
            {id ? tr('Back to the order', 'العودة إلى الطلب') : tr('Back to outbound orders', 'العودة إلى طلبات الصادر')}
          </Link>
        </nav>
        <PageHead
          title={id ? tr('Edit outbound plan', 'تعديل خطة الصادر') : tr('New outbound order', 'طلب صادر جديد')}
          subtitle={
            id
              ? tr('Plan everything before execution.', 'خطّط كل شيء قبل التنفيذ.')
              : tr('Create a warehouse shipment request', 'إنشاء طلب شحن صادر للمستودع')
          }
        />
        {id && existing.isError ? (
          <Alert tone="danger" title={tr('Could not load the order.', 'تعذر تحميل الطلب.')} />
        ) : id && !existing.data ? (
          <p className="p-6 text-sm text-text-muted">{tr('Loading…', 'جارٍ التحميل…')}</p>
        ) : (
          <OutboundOrderForm
            key={id ?? 'new'}
            planOf={existing.data}
            onClose={() => navigate(id ? `/orders/outbound/${id}` : '/orders/outbound')}
            onSaved={(order) => navigate(`/orders/outbound/${order.id}`)}
          />
        )}
      </Page>
    </div>
  );
}
