import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';

import { OutboundApi } from '../api/outbound';
import { Alert, Icon, Page } from '@ds5';
import { AdminOutboundOrderSummary } from '../components/orders/AdminOutboundOrderSummary';
import { QK } from '../constants/query-keys';

/** Unified Order Execution: every origin opens the same Planning + Confirmation UI. */
export function OutboundDetailPage() {
  const { id = '' } = useParams<{ id: string }>();

  const order = useQuery({
    queryKey: [...QK.outboundOrders, id],
    queryFn: () => OutboundApi.get(id),
    enabled: !!id,
  });

  if (!id) return null;
  if (order.isLoading) {
    return (
      <Page>
        <span className="ed-skel" style={{ width: '30%', height: 20 }} />
        <span className="ed-skel" style={{ width: '100%', height: 180, display: 'block' }} />
        <span className="ed-skel" style={{ width: '100%', height: 220, display: 'block' }} />
      </Page>
    );
  }
  if (order.isError || !order.data) {
    return (
      <Page>
        <Link to="/orders/outbound" className="ed-back">
          <Icon name="chevron-left" />
          All outbound orders
        </Link>
        <Alert tone="danger" title="Failed to load outbound order." />
      </Page>
    );
  }

  return <AdminOutboundOrderSummary order={order.data} />;
}
