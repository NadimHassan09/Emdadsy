import { useState } from 'react';

import type { CalculatedField, LineAmountField, LineAmountsBody, SettlementLine } from '../../api/settlements';
import { isTypedAmount, reasonProblem, signedAmountProblem } from '../../lib/settlements';
import { Button } from '../Button';
import { Modal } from '../Modal';

/** D-143: the amounts each line type has (the server checks the same list). */
export function LINE_AMOUNT_FIELDS(line: Pick<SettlementLine, 'lineType' | 'codRecordId'>): LineAmountField[] {
  // D-170: a correction line that pays a COD has only that COD and its fee.
  if (line.lineType === 'correction' && line.codRecordId) return ['codAmount', 'codFee'];
  switch (line.lineType) {
    case 'oms_order':
      return line.codRecordId
        ? ['codAmount', 'codFee', 'fulfillmentFee', 'shippingFee', 'carrierCost']
        : ['codFee', 'fulfillmentFee', 'shippingFee', 'carrierCost'];
    case 'outbound_order':
      return ['fulfillmentFee', 'shippingFee', 'carrierCost'];
    case 'inbound_order':
      return ['fulfillmentFee'];
    case 'subscription_cycle':
      return ['subscriptionFee'];
    case 'custom':
    case 'correction':
      return ['adjustment'];
    default:
      return [];
  }
}

const LABEL: Record<LineAmountField, { en: string; ar: string }> = {
  codAmount: { en: 'COD', ar: 'التحصيل' },
  codFee: { en: 'COD fee', ar: 'رسوم التحصيل' },
  fulfillmentFee: { en: 'Fulfillment fee', ar: 'رسوم التجهيز' },
  shippingFee: { en: 'Shipping fee', ar: 'رسوم الشحن' },
  carrierCost: { en: 'Carrier cost', ar: 'تكلفة الناقل' },
  subscriptionFee: { en: 'Subscription fee', ar: 'رسوم الاشتراك' },
  adjustment: { en: 'Amount (+ Emdad owes the client, − the client owes Emdad)', ar: 'المبلغ (+ إمداد تدين للعميل، − العميل يدين لإمداد)' },
};

const HINT: Partial<Record<LineAmountField, { en: string; ar: string }>> = {
  codAmount: {
    en: 'Saved as an audited COD correction; the order’s COD follows. 0 is allowed. The COD fee follows the fixed COD % unless you change it.',
    ar: 'يُحفظ كتصحيح تحصيل مسجّل؛ ويتبعه مبلغ التحصيل في الطلب. يُسمح بـ 0. رسوم التحصيل تتبع النسبة الثابتة ما لم تغيّرها.',
  },
  shippingFee: { en: 'The order keeps the new fee.', ar: 'يحتفظ الطلب بالرسوم الجديدة.' },
  carrierCost: { en: 'Internal: never shown to the client, not part of net.', ar: 'داخلية: لا تظهر للعميل ولا تدخل في الصافي.' },
};

/** D-176: on a SYP line the fee stays on the settlement. */
const LIRA_SHIPPING_HINT = { en: 'Only on this settlement. The order keeps its own price.', ar: 'في هذه التسوية فقط. يحتفظ الطلب بسعره.' };

const UNSIGNED = /^\d+(\.\d{1,2})?$/;

/** On a SYP line every amount is whole lira, except the carrier cost, which is in dollars. */
const inLira = (line: SettlementLine, f: LineAmountField) => line.currency === 'SYP_NEW' && f !== 'carrierCost';

const initialOf = (line: SettlementLine, f: LineAmountField) => {
  const v = line[f];
  if (v == null) return '';
  return inLira(line, f) ? String(Number(v)) : String(v);
};

const same = (a: string, b: string) => (a.trim() === '' && b.trim() === '') || (a.trim() !== '' && b.trim() !== '' && Number(a) === Number(b));

/**
 * D-143 (owner 2026-12-17): edit every money amount of one settlement line in a modal, with a required
 * reason inside it. Problems are shown inline next to the field (not only in a tooltip). Only the
 * amounts that change are sent. D-176: on a SYP line a typed fee can go back to the calculated price.
 */
export function LineAmountsModal({
  line,
  isArabic,
  pending,
  showCarrierCost = true,
  onClose,
  onSave,
}: {
  line: SettlementLine;
  isArabic: boolean;
  pending: boolean;
  /** False: this person does not read the dollars of a SYP line. */
  showCarrierCost?: boolean;
  onClose: () => void;
  onSave: (body: LineAmountsBody) => Promise<unknown> | unknown;
}) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const lira = line.currency === 'SYP_NEW';
  const fields = LINE_AMOUNT_FIELDS(line).filter((f) => f !== 'carrierCost' || showCarrierCost);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f, initialOf(line, f)])));
  const [calculated, setCalculated] = useState<CalculatedField[]>([]);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const fieldProblem = (f: LineAmountField): string | null => {
    const v = (values[f] ?? '').trim();
    if (v === '') return null;
    if (f === 'adjustment') return signedAmountProblem(v, isArabic, line.currency);
    if (inLira(line, f)) return /^\d+$/.test(v) ? null : t('Enter a whole number of SYP, like 300.', 'أدخل عدداً صحيحاً من الليرات، مثل 300.');
    return UNSIGNED.test(v) ? null : t('Enter an amount like 3.50 (0 or more, at most 2 decimals).', 'أدخل مبلغاً مثل 3.50 (0 أو أكثر، منزلتان عشريتان كحد أقصى).');
  };
  const changed = fields.filter((f) => !same(values[f] ?? '', initialOf(line, f)) && (values[f] ?? '').trim() !== '');
  const reasonError = reasonProblem(reason, true, isArabic);
  const anyFieldProblem = fields.some((f) => fieldProblem(f));
  const nothing = changed.length === 0 && calculated.length === 0 ? t('Nothing changed: enter a new amount.', 'لم يتغير شيء: أدخل مبلغاً جديداً.') : null;

  const save = async () => {
    setTried(true);
    setServerError(null);
    if (reasonError || anyFieldProblem || nothing) return;
    const body: LineAmountsBody = { reason: reason.trim() };
    for (const f of changed) body[f] = values[f].trim();
    if (calculated.length) body.calculated = calculated;
    try {
      await onSave(body);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : t('The change was refused.', 'تم رفض التغيير.'));
    }
  };

  const edit = (f: LineAmountField, value: string) => {
    setValues((v) => ({ ...v, [f]: value }));
    setCalculated((c) => c.filter((x) => x !== f));
  };
  const goBack = (f: CalculatedField) => {
    setValues((v) => ({ ...v, [f]: '' }));
    setCalculated((c) => [...c.filter((x) => x !== f), f]);
  };
  const unit = (f: LineAmountField) => (!lira ? '' : inLira(line, f) ? t(' (SYP)', ' (SYP)') : t(' (USD)', ' (دولار)'));

  const input = 'w-full rounded-md border bg-surface px-2 py-1 tabular-nums';
  return (
    <Modal
      open
      onClose={onClose}
      title={t(`Edit amounts · ${line.description}`, `تعديل المبالغ · ${line.description}`)}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} data-testid="line-amounts-cancel">
            {t('Cancel', 'إلغاء')}
          </Button>
          <Button data-testid="line-amounts-save" disabled={pending} loading={pending} onClick={() => void save()}>
            {t('Save amounts', 'حفظ المبالغ')}
          </Button>
        </div>
      }
    >
      <div className="space-y-3 text-sm" data-testid="line-amounts-modal">
        {fields.map((f) => {
          const problem = tried ? fieldProblem(f) : null;
          const hint = lira && f === 'shippingFee' ? LIRA_SHIPPING_HINT : HINT[f];
          const label = t(LABEL[f].en, LABEL[f].ar);
          const isBack = calculated.some((x) => x === f);
          return (
            <div key={f} className="flex flex-col items-start gap-1">
              <label className="flex w-full flex-col gap-1">
                <span className="font-medium">{label}{unit(f)}</span>
                <input
                  data-testid={`line-amount-${f}`}
                  inputMode="decimal"
                  className={`${input} ${problem ? 'border-red-500' : 'border-border-subtle'}`}
                  aria-invalid={problem ? 'true' : undefined}
                  value={values[f] ?? ''}
                  placeholder={isBack ? t('Calculated when you save', 'يُحسب عند الحفظ') : f === 'carrierCost' ? t('Not known', 'غير معروفة') : undefined}
                  onChange={(e) => edit(f, e.target.value)}
                />
                {hint && <span className="text-xs text-text-muted">{t(hint.en, hint.ar)}</span>}
                {problem && (
                  <span className="text-xs text-red-600 dark:text-red-300" data-testid={`line-amount-${f}-error`}>
                    {problem}
                  </span>
                )}
              </label>
              {lira && !isBack && isTypedAmount(line, f) && (
                <Button
                  size="sm"
                  variant="secondary"
                  data-testid={`line-amount-${f}-calculated`}
                  aria-label={`${t('Back to the calculated price', 'العودة إلى السعر المحسوب')}: ${label}`}
                  onClick={() => goBack(f as CalculatedField)}
                >
                  {t('Back to the calculated price', 'العودة إلى السعر المحسوب')}
                </Button>
              )}
            </div>
          );
        })}
        <label className="flex flex-col gap-1">
          <span className="font-medium">{t('Reason (required, at least 3 characters)', 'السبب (مطلوب، 3 أحرف على الأقل)')}</span>
          <input
            data-testid="line-amounts-reason"
            className={`${input} ${tried && reasonError ? 'border-red-500' : 'border-border-subtle'}`}
            aria-invalid={tried && reasonError ? 'true' : undefined}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          {tried && reasonError && (
            <span className="text-xs text-red-600 dark:text-red-300" data-testid="line-amounts-reason-error">
              {reasonError}
            </span>
          )}
        </label>
        {tried && (serverError || (!reasonError && !anyFieldProblem && nothing)) && (
          <div className="rounded-md bg-red-50 p-2 text-red-700 dark:bg-red-900/30 dark:text-red-200" data-testid="line-amounts-error">
            {serverError ?? nothing}
          </div>
        )}
      </div>
    </Modal>
  );
}
