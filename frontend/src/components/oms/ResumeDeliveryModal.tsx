import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ReactElement } from 'react';

import { OmsApi } from '../../api/oms';
import { QK } from '../../constants/query-keys';
import { tr } from '../../lib/ui-text';
import { ConfirmModal } from '../ConfirmModal';
import { useToast } from '../ToastProvider';

/**
 * P-009 (client 2026-12-19): the customer changed their mind and the parcel is still with the carrier
 * (often in another city). The order goes back to Out for delivery: the open return is cancelled,
 * nothing is received into the warehouse, and the same carrier and waybill stay.
 */
export function ResumeDeliveryModal({
  orderId,
  orderNumber,
  onClose,
  onDone,
}: {
  orderId: string | null;
  orderNumber?: string | null;
  onClose: () => void;
  onDone?: () => void;
}): ReactElement {
  const toast = useToast();
  const qc = useQueryClient();
  const mut = useMutation({
    mutationFn: (id: string) => OmsApi.outForDelivery(id),
    onSuccess: () => {
      toast.success(tr('The order is out for delivery again.', 'عاد الطلب إلى «خارج للتسليم».'));
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      void qc.invalidateQueries({ queryKey: QK.omsBatches });
      onDone?.();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <ConfirmModal
      open={Boolean(orderId)}
      title={tr('Back to out for delivery?', 'إعادة الطلب إلى «خارج للتسليم»؟')}
      confirmLabel={tr('Back to out for delivery', 'إعادة إلى خارج للتسليم')}
      cancelLabel={tr('Cancel', 'إلغاء')}
      loading={mut.isPending}
      onClose={onClose}
      onConfirm={() => orderId && mut.mutate(orderId)}
    >
      <div className="space-y-2 text-sm">
        {orderNumber ? <p className="ed-mono font-semibold text-text-strong">{orderNumber}</p> : null}
        <p>
          {tr(
            'Use this when the customer changed their mind and the parcel is still with the carrier.',
            'استخدم هذا عندما يغيّر الزبون رأيه والطرد ما زال لدى الناقل.',
          )}
        </p>
        <p>
          {tr(
            'Nothing is received into the warehouse: the return is cancelled and the order keeps the same carrier and the same waybill.',
            'لا يُستلم شيء في المستودع: يُلغى المرتجع ويبقى الطلب مع الناقل نفسه وبوليصة الشحن نفسها.',
          )}
        </p>
      </div>
    </ConfirmModal>
  );
}
