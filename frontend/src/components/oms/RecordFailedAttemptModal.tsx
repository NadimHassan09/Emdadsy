import { useEffect, useState } from 'react';

import { FAILED_ATTEMPT_COMMENT_MAX } from '../../lib/oms-failed-attempt';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { isArabicUi } from '../../lib/ui-text';

export interface RecordFailedAttemptModalProps {
  open: boolean;
  /** How many orders get the failed attempt (one order from a row or the detail page, or a bulk selection). */
  count: number;
  /** The page runs the request; the modal only collects the optional comment. */
  onConfirm: (comment: string) => void;
  onClose: () => void;
  busy?: boolean;
  isArabic?: boolean;
}

/**
 * M1-01 (D-127): "Record failed attempt". Adds a movement entry to an Out for delivery order; the
 * status stays Out for delivery. The comment is optional and staff-internal (never shown to clients).
 */
export function RecordFailedAttemptModal({
  open,
  count,
  onConfirm,
  onClose,
  busy = false,
  isArabic = isArabicUi(),
}: RecordFailedAttemptModalProps) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [comment, setComment] = useState('');

  useEffect(() => {
    if (open) setComment('');
  }, [open]);

  const footer = (
    <>
      <Button
        type="button"
        loading={busy}
        onClick={() => onConfirm(comment)}
        data-testid="record-failed-attempt-confirm"
      >
        {t('Confirm', 'تأكيد')}
      </Button>
      <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
        {t('Cancel', 'إلغاء')}
      </Button>
    </>
  );

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title={t('Record failed attempt', 'تسجيل محاولة فاشلة')}
      footer={footer}
    >
      <div className="space-y-3 text-sm" data-testid="record-failed-attempt-dialog">
        <p>
          {count > 1
            ? t(
                `A failed attempt is added to ${count} orders. They stay Out for delivery.`,
                `تُضاف محاولة تسليم فاشلة إلى ${count} طلبات. تبقى قيد التوصيل.`,
              )
            : t(
                'A failed attempt is added to the order. It stays Out for delivery.',
                'تُضاف محاولة تسليم فاشلة إلى الطلب. يبقى قيد التوصيل.',
              )}
        </p>
        <label className="block">
          <span className="font-medium">{t('Comment (optional)', 'تعليق (اختياري)')}</span>
          <textarea
            className="mt-1 w-full rounded border border-slate-300 p-2"
            rows={3}
            maxLength={FAILED_ATTEMPT_COMMENT_MAX}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            data-testid="record-failed-attempt-comment"
          />
        </label>
        <p className="text-xs text-text-muted">
          {t('The comment is for staff only. Clients do not see it.', 'التعليق للموظفين فقط ولا يراه العملاء.')}
        </p>
      </div>
    </Modal>
  );
}
