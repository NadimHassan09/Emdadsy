import { useEffect, useState } from 'react';

import { Button } from '../Button';
import { Modal } from '../Modal';
import { isArabicUi } from '../../lib/ui-text';

/** D-142: the reason is required (at least 3 characters), like every COD correction (FIN-0049). */
export const ZERO_COD_REASON_MIN = 3;

export interface ZeroCodModalProps {
  open: boolean;
  orderNumber: string;
  /** The COD amount now, with its currency, e.g. "45.00 USD". */
  currentText: string;
  onConfirm: (reason: string) => void;
  onClose: () => void;
  busy?: boolean;
  error?: string | null;
  isArabic?: boolean;
}

/**
 * D-142 (owner 2026-12-17): the product of a delivered order turned out broken. The COD becomes 0
 * (the buyer is paid back). The order stays Delivered, no stock comes back, the shipping fee is kept.
 */
export function ZeroCodModal({
  open,
  orderNumber,
  currentText,
  onConfirm,
  onClose,
  busy = false,
  error = null,
  isArabic = isArabicUi(),
}: ZeroCodModalProps) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (open) setReason('');
  }, [open]);

  const ok = reason.trim().length >= ZERO_COD_REASON_MIN;
  const footer = (
    <>
      <Button
        type="button"
        variant="danger"
        loading={busy}
        disabled={!ok}
        onClick={() => onConfirm(reason.trim())}
        data-testid="zero-cod-confirm"
      >
        {t('Set COD to 0', 'تصفير مبلغ التحصيل')}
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
      title={t('Set COD to 0 (broken product)', 'تصفير التحصيل (منتج تالف)')}
      footer={footer}
    >
      <div className="space-y-3 text-sm" data-testid="zero-cod-dialog">
        <p>
          {t(
            `The COD of ${orderNumber} goes from ${currentText} to 0, because the buyer gets the money back.`,
            `يصبح مبلغ التحصيل للطلب ${orderNumber} صفراً بدلاً من ${currentText}، لأن المبلغ يُعاد إلى المشتري.`,
          )}
        </p>
        <ul className="list-disc space-y-1 ps-5 text-text-muted">
          <li>{t('The order stays Delivered. No return is created and no stock comes back.', 'يبقى الطلب مُسلَّماً. لا يُنشأ مرتجع ولا يعود أي مخزون.')}</li>
          <li>{t('The shipping fee is still charged to the client.', 'تبقى أجور الشحن على العميل.')}</li>
          <li>{t('This is recorded with your name and the reason.', 'يُسجَّل هذا باسمك مع السبب.')}</li>
        </ul>
        <label className="block">
          <span className="font-medium">{t('Reason (required)', 'السبب (مطلوب)')}</span>
          <textarea
            className="mt-1 w-full rounded border border-slate-300 p-2"
            rows={3}
            maxLength={500}
            value={reason}
            placeholder={t('e.g. product arrived broken, checked after the buyer sent it back', 'مثال: وصل المنتج تالفاً، تم التحقق بعد إعادته من المشتري')}
            onChange={(e) => setReason(e.target.value)}
            data-testid="zero-cod-reason"
          />
        </label>
        {error ? (
          <p className="text-danger-600" role="alert" data-testid="zero-cod-error">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
