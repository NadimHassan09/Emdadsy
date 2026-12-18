import { useEffect, useState } from 'react';

import type { OmsStaffMovementLabel } from '../../api/oms';
import {
  CUSTOM_MOVEMENT_MAX,
  isValidCustomMovement,
  MOVEMENT_ENTRY_COMMENT_MAX,
  type MovementEntrySelection,
} from '../../lib/oms-movement-entry';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { isArabicUi } from '../../lib/ui-text';

const CUSTOM_OPTION = '__custom__';

/** Owner 2026-12-11: why a step is greyed out (the server decides; this is only its wording). */
export function blockedReasonText(reason: OmsStaffMovementLabel['blockedReason'], isArabic: boolean): string {
  if (reason === 'already_used') return isArabic ? 'مُضافة مسبقًا' : 'already added';
  if (reason === 'out_of_order') return isArabic ? 'خطوة سابقة لحركة مُسجّلة' : 'comes before a step already recorded';
  if (reason === 'closed') return isArabic ? 'الشحنة مُغلقة (تم التسليم أو مرتجعة)' : 'shipment closed (delivered or returned)';
  return isArabic ? 'غير متاحة الآن' : 'not available now';
}

export interface AddMovementEntryModalProps {
  open: boolean;
  /** The built-in labels the server offers for this order. */
  labels: OmsStaffMovementLabel[];
  /** The page runs the request; the modal only collects the label and the optional comment. */
  /** D-145: the third argument is sent (true) only when staff ticked "Show this comment to the client". */
  onConfirm: (selection: MovementEntrySelection, comment: string, commentForClient?: true) => void;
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
  isArabic = isArabicUi(),
}: AddMovementEntryModalProps) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [labelKey, setLabelKey] = useState('');
  const [comment, setComment] = useState('');
  const [customText, setCustomText] = useState('');
  const [shareComment, setShareComment] = useState(false);
  const custom = labelKey === CUSTOM_OPTION;
  // A failed attempt's comment always stays internal (M1-01).
  const canShare = labelKey !== 'failed_attempt' && comment.trim().length > 0;
  const valid = custom ? isValidCustomMovement(customText) : Boolean(labelKey);

  useEffect(() => {
    if (open) {
      setLabelKey('');
      setComment('');
      setCustomText('');
      setShareComment(false);
    }
  }, [open]);

  const footer = (
    <>
      <Button
        type="button"
        loading={busy}
        disabled={!valid}
        onClick={() => {
          const selection = custom ? { customLabel: customText.trim() } : labelKey;
          if (canShare && shareComment) onConfirm(selection, comment, true);
          else onConfirm(selection, comment);
        }}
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
            {labels.map((l) => {
              const blocked = l.available === false;
              const why = blocked ? blockedReasonText(l.blockedReason, isArabic) : '';
              return (
                <option key={l.key} value={l.key} disabled={blocked} title={why || undefined}>
                  {isArabic ? l.ar : l.en}
                  {blocked ? ` — ${why}` : ''}
                </option>
              );
            })}
            <option value={CUSTOM_OPTION}>{t('Other movement (type it)', 'حركة أخرى (اكتبها)')}</option>
          </select>
        </label>
        {custom ? (
          <label className="block">
            <span className="font-medium">{t('Movement text', 'نص الحركة')}</span>
            <input
              type="text"
              className="mt-1 w-full rounded border border-slate-300 p-2"
              maxLength={CUSTOM_MOVEMENT_MAX}
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              data-testid="add-movement-entry-custom"
            />
            <span className="text-xs text-text-muted">
              {t(
                'Used once, on this order only. 3 to 120 characters. Do not type phone numbers or emails.',
                'تُستخدم مرة واحدة لهذا الطلب فقط. من 3 إلى 120 حرفًا. لا تكتب أرقام هواتف أو بريدًا إلكترونيًا.',
              )}
            </span>
          </label>
        ) : null}
        {labels.some((l) => l.available === false) ? (
          <p className="text-xs text-text-muted" data-testid="add-movement-entry-order-hint">
            {t(
              'Journey steps are added once and in order. Contact attempts can repeat. "Other movement" is always possible.',
              'تُضاف خطوات الشحن مرة واحدة وبالترتيب. يمكن تكرار محاولات التواصل. «حركة أخرى» متاحة دائمًا.',
            )}
          </p>
        ) : null}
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
        {canShare ? (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={shareComment}
              onChange={(e) => setShareComment(e.target.checked)}
              data-testid="add-movement-entry-share"
            />
            <span>{t('Show this comment to the client', 'إظهار التعليق للعميل')}</span>
          </label>
        ) : null}
        <p className="text-xs text-text-muted" data-testid="add-movement-entry-comment-hint">
          {canShare && shareComment
            ? t(
                'The client sees this comment under the movement. Do not type phone numbers or emails.',
                'سيرى العميل هذا التعليق تحت الحركة. لا تكتب أرقام هواتف أو بريدًا إلكترونيًا.',
              )
            : t('The comment is for staff only. Clients do not see it.', 'التعليق للموظفين فقط ولا يراه العملاء.')}
        </p>
      </div>
    </Modal>
  );
}
