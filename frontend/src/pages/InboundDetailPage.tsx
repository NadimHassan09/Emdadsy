import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';

import { InboundApi } from '../api/inbound';
import { Alert, Icon, Page } from '@ds5';
import { AdminInboundOrderSummary } from '../components/orders/AdminInboundOrderSummary';
import { QK } from '../constants/query-keys';

/** Unified Order Execution: every origin opens the same Planning + Confirmation UI. */
export function InboundDetailPage() {
  const { id = '' } = useParams<{ id: string }>();

  const order = useQuery({
    queryKey: [...QK.inboundOrders, id],
    queryFn: () => InboundApi.get(id),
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
        <Link to="/orders/inbound" className="ed-back">
          <Icon name="chevron-left" />
          All inbound orders
        </Link>
        <Alert tone="danger" title="Failed to load inbound order." />
      </Page>
    );
  }

  return <AdminInboundOrderSummary order={order.data} />;
}
