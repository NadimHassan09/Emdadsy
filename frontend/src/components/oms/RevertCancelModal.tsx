import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { OmsApi } from '../../api/oms';
import { omsCommercialStatusLabel } from '../../lib/oms-commercial-status';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { CANCEL_REASON_MIN } from './CancelOrderModal';
import { isArabicUi } from '../../lib/ui-text';

export interface RevertCancelModalProps {
  open: boolean;
  order: { id: string; orderNumber: string } | null;
  onClose: () => void;
  onDone: () => void;
  isArabic?: boolean;
}

/**
 * Milestone 7 (FIN-0185, D-095): "Revert cancellation". Shows what the revert restores (stage, stock,
 * COD); when anything changed since the cancel, every blocker is listed and nothing can be reverted.
 */
export function RevertCancelModal({ open, order, onClose, onDone, isArabic = isArabicUi() }: RevertCancelModalProps) {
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

  const preview = useQuery({
    queryKey: ['oms-cancel-revert-preview', order?.id],
    queryFn: () => OmsApi.revertCancelPreview(order!.id),
    enabled: open && !!order,
    staleTime: 0,
  });

  const revert = useMutation({
    mutationFn: () => OmsApi.revertCancel(order!.id, reason.trim()),
    onSuccess: () => onDone(),
    onError: (e: Error) => {
      setError(e.message);
      setStep('reason');
      void preview.refetch();
    },
  });

  if (!order) return null;
  const busy = revert.isPending;
  const p = preview.data;
  const blockers = p?.blockers ?? [];
  const reasonOk = reason.trim().length >= CANCEL_REASON_MIN;
  const canProceed = !!p?.canRevert && reasonOk;
  const target = p?.restoreTo ? omsCommercialStatusLabel(p.restoreTo) : '—';

  const footer =
    step === 'reason' ? (
      <>
        <Button type="button" disabled={!canProceed} onClick={() => setStep('confirm')} data-testid="revert-cancel-continue">
          {t('Continue', 'متابعة')}
        </Button>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('Keep cancelled', 'إبقاء الإلغاء')}
        </Button>
      </>
    ) : (
      <>
        <Button type="button" loading={busy} onClick={() => revert.mutate()} data-testid="revert-cancel-confirm">
          {t('Yes, revert', 'نعم، تراجع')}
        </Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => setStep('reason')}>
          {t('Back', 'رجوع')}
        </Button>
      </>
    );

  return (
    <Modal open={open} onClose={() => !busy && onClose()} title={t(`Revert the cancellation of ${order.orderNumber}?`, `التراجع عن إلغاء ${order.orderNumber}؟`)} footer={footer}>
      <div className="space-y-3 text-sm" data-testid="revert-cancel-dialog">
        {preview.isLoading ? <p>{t('Checking what can be restored…', 'جارٍ التحقق مما يمكن استعادته…')}</p> : null}
        {preview.isError ? (
          <p role="alert" className="text-status-error-fg">
            {(preview.error as Error).message}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-status-error-fg">
            {error}
          </p>
        ) : null}

        {blockers.length > 0 ? (
          <div role="alert" data-testid="revert-cancel-blockers" className="rounded border border-status-error-border bg-status-error-bg p-3 text-status-error-fg">
            <p className="font-medium">{t('This cancellation cannot be reverted:', 'لا يمكن التراجع عن هذا الإلغاء:')}</p>
            <ul className="mt-1 list-disc ps-5">
              {blockers.map((b, i) => (
                <li key={`${b.code}-${i}`} data-code={b.code}>
                  {b.message}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {p && step === 'reason' ? (
          <>
            <ul className="list-disc ps-5" data-testid="revert-cancel-summary">
              <li>
                {t('The order goes back to', 'يعود الطلب إلى')} <strong>{target}</strong>.
              </li>
              {p.stockRowsToTakeAgain > 0 ? (
                <li>{t('The stock put back at the cancel is taken again from the same locations.', 'يُسحب المخزون الذي أُعيد عند الإلغاء من المواقع نفسها.')}</li>
              ) : null}
              {p.stockWaitingToComeBack ? (
                <li>{t('The goods have not come back yet; nothing is waiting any more after the revert.', 'لم تعد البضاعة بعد؛ لا ينتظر شيء بعد التراجع.')}</li>
              ) : null}
              {p.codStatusToRestore ? (
                <li>
                  {t('The COD goes back to', 'يعود التحصيل إلى')} <strong>{p.codStatusToRestore}</strong>.
                </li>
              ) : null}
            </ul>
            {p.canRevert ? (
              <label className="block">
                <span className="font-medium">{t('Reason (required)', 'السبب (إلزامي)')}</span>
                <textarea
                  className="mt-1 w-full rounded border border-slate-300 p-2"
                  rows={2}
                  maxLength={1000}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  data-testid="revert-cancel-reason"
                />
              </label>
            ) : null}
          </>
        ) : null}

        {step === 'confirm' ? (
          <p className="font-medium" data-testid="revert-cancel-sure">
            {t(`Are you sure? ${order.orderNumber} goes back to ${target}.`, `هل أنت متأكد؟ يعود ${order.orderNumber} إلى ${target}.`)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
