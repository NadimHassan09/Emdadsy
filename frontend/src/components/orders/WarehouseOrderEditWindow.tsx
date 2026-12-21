import { useQuery } from '@tanstack/react-query';
import type { ReactElement } from 'react';

import { Button, Modal } from '@ds';

import { InboundApi } from '../../api/inbound';
import { OutboundApi } from '../../api/outbound';
import { tr } from '../../lib/ui-text';
import { OmsOrderEditWindow } from '../oms/OmsOrderEditWindow';
import { InboundOrderForm } from './InboundOrderForm';
import { OutboundOrderForm } from './OutboundOrderForm';

type Props = {
  /** The window is open while this is set. */
  orderId: string | null;
  onClose: () => void;
  onSaved?: () => void;
};

const FRESH = { staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false } as const;

function Waiting({ error, onRetry, onClose }: { error: Error | null; onRetry: () => void; onClose: () => void }) {
  return (
    <Modal open onClose={onClose} title={tr('Edit order', 'تعديل الطلب')} widthClass="max-w-4xl">
      {error ? (
        <div className="space-y-4">
          <p role="alert" className="text-sm text-status-danger-fg">
            {tr('Could not load the order.', 'تعذر تحميل الطلب.')} {error.message}
          </p>
          <Button type="button" variant="secondary" onClick={onRetry}>{tr('Try again', 'حاول مرة أخرى')}</Button>
        </div>
      ) : (
        <p className="text-sm text-text-muted" aria-busy="true">{tr('Loading the order…', 'جارٍ تحميل الطلب…')}</p>
      )}
    </Modal>
  );
}

/** D-151: the one edit window of an inbound order, in any status. */
export function InboundOrderEditWindow({ orderId, onClose, onSaved }: Props): ReactElement | null {
  const q = useQuery({
    queryKey: ['inbound-order-edit', orderId],
    // The version first: an edit saved in between then makes ours stale (refused), never overwritten.
    queryFn: async () => {
      const context = await InboundApi.editContext(orderId!);
      return { context, order: await InboundApi.get(orderId!) };
    },
    enabled: !!orderId,
    ...FRESH,
  });
  if (!orderId) return null;
  if (!q.data || q.isFetching) {
    return <Waiting error={q.isFetching ? null : (q.error as Error | null)} onRetry={() => void q.refetch()} onClose={onClose} />;
  }
  return (
    <InboundOrderForm
      key={q.dataUpdatedAt}
      edit={{ ...q.data, onReload: () => void q.refetch() }}
      onClose={onClose}
      onSaved={() => {
        onSaved?.();
        onClose();
      }}
    />
  );
}

/** D-151: the one edit window of an outbound order. One made from an OMS order opens the OMS window. */
export function OutboundOrderEditWindow({ orderId, onClose, onSaved }: Props): ReactElement | null {
  const q = useQuery({
    queryKey: ['outbound-order-edit', orderId],
    queryFn: async () => {
      const context = await OutboundApi.editContext(orderId!);
      return { context, order: await OutboundApi.get(orderId!) };
    },
    enabled: !!orderId,
    ...FRESH,
  });
  if (!orderId) return null;
  if (!q.data || q.isFetching) {
    return <Waiting error={q.isFetching ? null : (q.error as Error | null)} onRetry={() => void q.refetch()} onClose={onClose} />;
  }
  if (q.data.context.omsOrderId) {
    return <OmsOrderEditWindow orderId={q.data.context.omsOrderId} onClose={onClose} onSaved={() => onSaved?.()} />;
  }
  return (
    <OutboundOrderForm
      key={q.dataUpdatedAt}
      edit={{ ...q.data, onReload: () => void q.refetch() }}
      onClose={onClose}
      onSaved={() => {
        onSaved?.();
        onClose();
      }}
    />
  );
}
