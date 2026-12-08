import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { OmsApi, type OmsBulkCancelResponse } from '../../api/oms';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { isArabicUi } from '../../lib/ui-text';

/** D-090: a staff cancel reason has at least this many characters after trimming. */
export const CANCEL_REASON_MIN = 3;

/** Stages where the goods may be with the carrier: the dialog offers the carrier cancel (D-092). */
const WITH_CARRIER = new Set(['shipped', 'out_for_delivery', 'ready_to_ship']);

export interface CancelOrderModalProps {
  open: boolean;
  /** One order (single cancel) or several (bulk cancel). */
  orders: Array<{ id: string; orderNumber: string; status: string; paymentMethod?: string | null }>;
  onClose: () => void;
  onDone: (result: { bulk?: OmsBulkCancelResponse }) => void;
  /** Optional: the page runs the bulk cancel itself (for example in chunks) with the reason. */
  onSubmit?: (reason: string) => Promise<void>;
  isArabic?: boolean;
}

/**
 * Milestone 7 (FIN-0181, FIN-0197, FIN-0216): the admin cancel dialog.
 * Step 1 asks for the reason (required), offers "Also ask the carrier to cancel" when the order may be
 * with the carrier, and warns about a Delivered order; step 2 asks "Are you sure?".
 */
export function CancelOrderModal({ open, orders, onClose, onDone, onSubmit, isArabic = isArabicUi() }: CancelOrderModalProps) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [reason, setReason] = useState('');
  const [carrier, setCarrier] = useState(false);
  const [step, setStep] = useState<'reason' | 'confirm'>('reason');
  const [error, setError] = useState<string | null>(null);
  const ids = orders.map((o) => o.id).join(',');

  useEffect(() => {
    if (open) {
      setReason('');
      setCarrier(false);
      setStep('reason');
      setError(null);
    }
  }, [open, ids]);

  const bulk = orders.length > 1;
  const single = orders[0];
  const delivered = orders.filter((o) => o.status === 'delivered');
  const withCarrier = !bulk && single && WITH_CARRIER.has(single.status);
  const reasonOk = reason.trim().length >= CANCEL_REASON_MIN;

  const cancel = useMutation({
    mutationFn: async () => {
      if (onSubmit) {
        await onSubmit(reason.trim());
        return {};
      }
      if (bulk) return { bulk: await OmsApi.cancelBulk(orders.map((o) => o.id), reason.trim()) };
      await OmsApi.cancel(single.id, { reason: reason.trim(), alsoCancelAtCarrier: carrier || undefined });
      return {};
    },
    onSuccess: (res) => onDone(res),
    onError: (e: Error) => {
      setError(e.message);
      setStep('reason');
    },
  });

  if (!single) return null;
  const busy = cancel.isPending;
  const label = bulk ? t(`${orders.length} orders`, `${orders.length} طلبات`) : single.orderNumber;

  const footer =
    step === 'reason' ? (
      <>
        <Button type="button" variant="danger" disabled={!reasonOk} onClick={() => setStep('confirm')} data-testid="cancel-order-continue">
          {t('Continue', 'متابعة')}
        </Button>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('Keep order', 'إبقاء الطلب')}
        </Button>
      </>
    ) : (
      <>
        <Button type="button" variant="danger" loading={busy} onClick={() => cancel.mutate()} data-testid="cancel-order-confirm">
          {t('Yes, cancel', 'نعم، ألغِ')}
        </Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => setStep('reason')}>
          {t('Back', 'رجوع')}
        </Button>
      </>
    );

  return (
    <Modal open={open} onClose={() => !busy && onClose()} title={t(`Cancel ${label}?`, `إلغاء ${label}؟`)} footer={footer}>
      <div className="space-y-3 text-sm" data-testid="cancel-order-dialog">
        {error ? (
          <p role="alert" className="text-status-error-fg">
            {error}
          </p>
        ) : null}

        {step === 'reason' ? (
          <>
            <p>
              {t(
                'The whole order is cancelled: reservations are released, stock that left the shelf goes back (or waits for the goods to come back when a shipment is still live), and the COD is invalidated.',
                'يُلغى الطلب بالكامل: تُحرر الحجوزات، ويعود المخزون الذي خرج من الرف (أو ينتظر عودة البضاعة إذا كانت الشحنة ما زالت قائمة)، ويُبطل التحصيل.',
              )}
            </p>
            {delivered.length > 0 ? (
              <p role="alert" className="rounded border border-status-warning-border bg-status-warning-bg p-2 text-status-warning-fg" data-testid="cancel-order-delivered-warning">
                {t(
                  `${delivered.map((o) => o.orderNumber).join(', ')} ${delivered.length > 1 ? 'are' : 'is'} Delivered. Its COD will be invalidated and its stock is not put back until the goods come back ("Goods are back").`,
                  `${delivered.map((o) => o.orderNumber).join('، ')} تم تسليمه. سيُبطل تحصيله ولن يعود مخزونه حتى تعود البضاعة ("عادت البضاعة").`,
                )}
              </p>
            ) : null}
            <label className="block">
              <span className="font-medium">{t('Reason (required)', 'السبب (إلزامي)')}</span>
              <textarea
                className="mt-1 w-full rounded border border-slate-300 p-2"
                rows={3}
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                data-testid="cancel-order-reason"
              />
            </label>
            {!reasonOk && reason.length > 0 ? (
              <p className="text-status-error-fg">
                {t(`Write at least ${CANCEL_REASON_MIN} characters.`, `اكتب ${CANCEL_REASON_MIN} أحرف على الأقل.`)}
              </p>
            ) : null}
            {withCarrier ? (
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={carrier}
                  onChange={(e) => setCarrier(e.target.checked)}
                  data-testid="cancel-order-carrier"
                />
                <span>
                  {t(
                    'Also ask the carrier to cancel the shipment. The order is cancelled here first; the carrier answer is recorded on the order.',
                    'اطلب من شركة الشحن إلغاء الشحنة أيضاً. يُلغى الطلب هنا أولاً ويُسجّل رد شركة الشحن على الطلب.',
                  )}
                </span>
              </label>
            ) : null}
          </>
        ) : (
          <p className="font-medium" data-testid="cancel-order-sure">
            {t(`Are you sure? ${label} will be cancelled.`, `هل أنت متأكد؟ سيُلغى ${label}.`)}
            {delivered.length > 0 ? ` ${t('The COD will be invalidated.', 'سيُبطل التحصيل.')}` : ''}
          </p>
        )}
      </div>
    </Modal>
  );
}
