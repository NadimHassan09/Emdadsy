import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { OmsApi } from '../../api/oms';
import { OMS_ORDER_DELETE_REASON_MIN } from '../../lib/oms-order-delete';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { isArabicUi } from '../../lib/ui-text';

export interface DeleteOrderPermanentlyModalProps {
  open: boolean;
  order: { id: string; orderNumber: string } | null;
  onClose: () => void;
  onDeleted: (orderNumber: string) => void;
  isArabic?: boolean;
}

/**
 * Milestone 14 (FIN-0189..0191): permanent deletion of a cancelled OMS order.
 * Step 1 checks the safety conditions and asks for a reason; step 2 asks "Are you sure?".
 * When a condition blocks the deletion, the dialog names it and offers no delete.
 */
export function DeleteOrderPermanentlyModal({
  open,
  order,
  onClose,
  onDeleted,
  isArabic = isArabicUi(),
}: DeleteOrderPermanentlyModalProps) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [reason, setReason] = useState('');
  const [step, setStep] = useState<'reason' | 'confirm'>('reason');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setReason('');
      setStep('reason');
      setError(null);
    }
  }, [open, order?.id]);

  const check = useQuery({
    queryKey: ['oms-delete-check', order?.id],
    queryFn: () => OmsApi.deleteCheck(order!.id),
    enabled: open && !!order,
    staleTime: 0,
  });

  const del = useMutation({
    mutationFn: () => OmsApi.delete(order!.id, reason.trim()),
    onSuccess: (res) => onDeleted(res.orderNumber),
    onError: (e: Error) => {
      setError(e.message);
      setStep('reason');
      void check.refetch();
    },
  });

  if (!order) return null;
  const busy = del.isPending;
  const blockers = check.data?.blockers ?? [];
  const reasonOk = reason.trim().length >= OMS_ORDER_DELETE_REASON_MIN;
  const canProceed = !!check.data?.deletable && reasonOk;

  const footer =
    step === 'reason' ? (
      <>
        <Button
          type="button"
          variant="danger"
          disabled={!canProceed}
          onClick={() => setStep('confirm')}
          data-testid="delete-permanently-continue"
        >
          {t('Continue', 'متابعة')}
        </Button>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('Close', 'إغلاق')}
        </Button>
      </>
    ) : (
      <>
        <Button
          type="button"
          variant="danger"
          loading={busy}
          onClick={() => del.mutate()}
          data-testid="delete-permanently-confirm"
        >
          {t('Yes, delete permanently', 'نعم، احذف نهائياً')}
        </Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => setStep('reason')}>
          {t('Back', 'رجوع')}
        </Button>
      </>
    );

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title={t(`Delete ${order.orderNumber} permanently?`, `حذف ${order.orderNumber} نهائياً؟`)}
      footer={footer}
    >
      <div className="space-y-3 text-sm" data-testid="delete-permanently-dialog">
        {check.isLoading ? <p>{t('Checking whether this order can be deleted…', 'جارٍ التحقق من إمكانية حذف الطلب…')}</p> : null}
        {check.isError ? (
          <p role="alert" className="text-status-error-fg">
            {(check.error as Error).message}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-status-error-fg">
            {error}
          </p>
        ) : null}

        {check.data && !check.data.allowedRole ? (
          <p role="alert" className="text-status-error-fg">
            {t(
              'Only a super admin or a warehouse manager can delete an order permanently.',
              'الحذف النهائي متاح فقط لمدير النظام أو مدير المخزن.',
            )}
          </p>
        ) : null}

        {blockers.length > 0 ? (
          <div role="alert" data-testid="delete-permanently-blockers" className="rounded border border-status-error-border bg-status-error-bg p-3 text-status-error-fg">
            <p className="font-medium">{t('This order cannot be deleted:', 'لا يمكن حذف هذا الطلب:')}</p>
            <ul className="mt-1 list-disc ps-5">
              {blockers.map((b) => (
                <li key={b.code} data-code={b.code}>
                  {b.message}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {check.data?.deletable && step === 'reason' ? (
          <>
            <p>
              {t(
                'The order, its lines, history and COD record are removed for good. A permanent archive record keeps what was deleted, who deleted it and why. A deleted order cannot be restored; create a new order instead.',
                'يُحذف الطلب وبنوده وسجله وسجل الدفع عند الاستلام نهائياً. يبقى سجل أرشيف دائم بما حُذف ومن حذفه ولماذا. لا يمكن استعادة الطلب المحذوف؛ أنشئ طلباً جديداً بدلاً منه.',
              )}
            </p>
            <label className="block">
              <span className="font-medium">{t('Reason for deleting (required)', 'سبب الحذف (إلزامي)')}</span>
              <textarea
                className="mt-1 w-full rounded border border-slate-300 p-2"
                rows={3}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                data-testid="delete-permanently-reason"
              />
            </label>
            {!reasonOk && reason.length > 0 ? (
              <p className="text-status-error-fg">
                {t(
                  `Write at least ${OMS_ORDER_DELETE_REASON_MIN} characters.`,
                  `اكتب ${OMS_ORDER_DELETE_REASON_MIN} أحرف على الأقل.`,
                )}
              </p>
            ) : null}
          </>
        ) : null}

        {step === 'confirm' ? (
          <p className="font-medium">
            {t(
              `Are you sure? ${order.orderNumber} will be deleted permanently. This cannot be undone.`,
              `هل أنت متأكد؟ سيُحذف ${order.orderNumber} نهائياً ولا يمكن التراجع.`,
            )}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
