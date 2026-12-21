import type { ReactElement } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { Icon, Page, PageHead } from '@ds5';

import { InboundOrderForm } from '../../components/orders/InboundOrderForm';
import { tr } from '../../lib/ui-text';

export function InboundCreatePage(): ReactElement {
  const navigate = useNavigate();
  return (
    <div className="mx-auto w-full max-w-4xl pb-10">
      <Page>
        <nav aria-label="Breadcrumb">
          <Link to="/orders/inbound" className="ed-back">
            <Icon name="chevron-left" />
            {tr('Back to inbound orders', 'العودة إلى طلبات الوارد')}
          </Link>
        </nav>
        <PageHead
          title={tr('New inbound order', 'طلب وارد جديد')}
          subtitle={tr('Create a warehouse receipt request', 'إنشاء طلب إيصال وارد للمستودع')}
        />
        <InboundOrderForm
          onClose={() => navigate('/orders/inbound')}
          onSaved={(order) => navigate(`/orders/inbound/${order.id}`)}
        />
      </Page>
    </div>
  );
}
