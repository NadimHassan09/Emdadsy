import { useEffect, useState } from 'react';

import type { OmsStaffMovementLabel } from '../../api/oms';
import { MOVEMENT_ENTRY_COMMENT_MAX } from '../../lib/oms-movement-entry';
import { Button } from '../Button';
import { Modal } from '../Modal';

export interface AddMovementEntryModalProps {
  open: boolean;
  /** The built-in labels the server offers for this order. */
  labels: OmsStaffMovementLabel[];
  /** The page runs the request; the modal only collects the label and the optional comment. */
  onConfirm: (labelKey: string, comment: string) => void;
  onClose: () => void;
  busy?: boolean;
  isArabic?: boolean;
}

/**
 * M1-01b (D-127): "Add movement entry". A staff entry in the shipment-movement log, picked from the
 * built-in labels, with an optional internal comment. The order status never changes. Clients see the
 * label only, never the comment.
 */
export function AddMovementEntryModal({
  open,
  labels,
  onConfirm,
  onClose,
  busy = false,
  isArabic = false,
}: AddMovementEntryModalProps) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [labelKey, setLabelKey] = useState('');
  const [comment, setComment] = useState('');

  useEffect(() => {
    if (open) {
      setLabelKey('');
      setComment('');
    }
  }, [open]);

  const footer = (
    <>
      <Button
        type="button"
        loading={busy}
        disabled={!labelKey}
        onClick={() => onConfirm(labelKey, comment)}
        data-testid="add-movement-entry-confirm"
      >
        {t('Add entry', 'إضافة')}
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
      title={t('Add movement entry', 'إضافة حركة للشحنة')}
      footer={footer}
    >
      <div className="space-y-3 text-sm" data-testid="add-movement-entry-dialog">
        <p>
          {t(
            'The entry is added to the shipment movement. The order status does not change.',
            'تُضاف الحركة إلى سجل حركة الشحنة. لا تتغير حالة الطلب.',
          )}
        </p>
        <label className="block">
          <span className="font-medium">{t('Movement', 'الحركة')}</span>
          <select
            className="mt-1 w-full rounded border border-slate-300 bg-white p-2"
            value={labelKey}
            onChange={(e) => setLabelKey(e.target.value)}
            data-testid="add-movement-entry-label"
            required
          >
            <option value="">{t('Choose a movement…', 'اختر الحركة…')}</option>
            {labels.map((l) => (
              <option key={l.key} value={l.key}>
                {isArabic ? l.ar : l.en}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="font-medium">{t('Comment (optional)', 'تعليق (اختياري)')}</span>
          <textarea
            className="mt-1 w-full rounded border border-slate-300 p-2"
            rows={3}
            maxLength={MOVEMENT_ENTRY_COMMENT_MAX}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            data-testid="add-movement-entry-comment"
          />
        </label>
        <p className="text-xs text-text-muted">
          {t('The comment is for staff only. Clients do not see it.', 'التعليق للموظفين فقط ولا يراه العملاء.')}
        </p>
      </div>
    </Modal>
  );
}
