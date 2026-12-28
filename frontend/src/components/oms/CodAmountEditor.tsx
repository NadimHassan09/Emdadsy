import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';

import { CodApi } from '../../api/oms';
import {
  codEditPayload,
  codEditProblem,
  emptyCodEditDraft,
  nextCodAmount,
  type CodEditDraft,
  type CodEditLine,
  type CodEditMode,
} from '../../lib/cod-amount-edit';
import { isArabicUi, tr } from '../../lib/ui-text';
import { moneyText } from '../../../../shared/lib/money-text';
import { currencyMark, formCurrency } from '../../../../shared/lib/order-form-currency';
import { Button } from '../Button';
import { Modal } from '../Modal';

const fmt = (n: number, currency: string) => moneyText(n, currency, isArabicUi() ? 'ar' : 'en');

/**
 * D-146: the fields of a COD change: a new amount (0 allowed) or the broken units per product, and the
 * reason. Used in the COD change modal and inside the OMS edit form.
 */
export function CodAmountFields({
  current,
  currency,
  lines,
  draft,
  onChange,
  idPrefix = 'cod-edit',
}: {
  current: number;
  currency: string;
  lines: CodEditLine[];
  draft: CodEditDraft;
  onChange: (next: CodEditDraft) => void;
  idPrefix?: string;
}) {
  const next = nextCodAmount(current, lines, draft);
  const lira = formCurrency(currency) === 'SYP';
  const mark = currencyMark(formCurrency(currency), isArabicUi());
  const setMode = (mode: CodEditMode) => onChange({ ...draft, mode });
  const tab = (mode: CodEditMode, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={draft.mode === mode}
      data-testid={`${idPrefix}-mode-${mode}`}
      onClick={() => setMode(mode)}
      className={`rounded-full px-3 py-1 text-xs font-medium ${
        draft.mode === mode ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-text-body hover:bg-slate-200'
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-3 text-sm" data-testid={`${idPrefix}-fields`}>
      <div className="flex flex-wrap gap-2" role="tablist">
        {tab('amount', tr('New amount', 'مبلغ جديد'))}
        {tab('broken', tr('Broken units', 'وحدات تالفة'))}
      </div>

      {draft.mode === 'amount' ? (
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-text-muted">
            {tr(`New COD (${mark}), 0 allowed`, `مبلغ التحصيل الجديد (${mark})، يُسمح بـ 0`)}
          </span>
          <input
            type="number"
            min="0"
            step={lira ? '1' : '0.01'}
            inputMode={lira ? 'numeric' : 'decimal'}
            className="ed-input w-full"
            value={draft.amount}
            onChange={(e) => onChange({ ...draft, amount: e.target.value })}
            data-testid={`${idPrefix}-amount`}
          />
        </label>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-text-muted">
            {tr(
              'Enter how many units of each product are broken. Their price is taken off the COD. The order stays as it is and no stock moves.',
              'أدخل عدد الوحدات التالفة من كل منتج. يُخصم سعرها من مبلغ التحصيل. يبقى الطلب كما هو ولا يتغير المخزون.',
            )}
          </p>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-text-muted">
                <th className="py-1 text-start font-medium">{tr('Product', 'المنتج')}</th>
                <th className="py-1 text-start font-medium">{tr('Qty', 'الكمية')}</th>
                <th className="py-1 text-start font-medium">{tr('Price', 'السعر')}</th>
                <th className="py-1 text-start font-medium">{tr('Broken', 'تالف')}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.productId} className="border-t border-slate-100">
                  <td className="py-1 pe-2">{l.label}</td>
                  <td className="py-1">{l.quantity}</td>
                  <td className="py-1">{l.unitPrice == null ? '—' : fmt(l.unitPrice, currency)}</td>
                  <td className="py-1">
                    <input
                      type="number"
                      min="0"
                      max={l.quantity}
                      step="1"
                      className="ed-input w-20"
                      value={draft.broken[l.productId] ?? ''}
                      placeholder="0"
                      onChange={(e) => onChange({ ...draft, broken: { ...draft.broken, [l.productId]: e.target.value } })}
                      data-testid={`${idPrefix}-broken-${l.productId}`}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-text-body" data-testid={`${idPrefix}-preview`}>
        {tr('Current COD: ', 'المبلغ الحالي: ')}
        <strong>{fmt(current, currency)}</strong>
        {next !== null ? (
          <>
            {tr(' → new COD: ', ' ← المبلغ الجديد: ')}
            <strong>{fmt(next, currency)}</strong>
          </>
        ) : null}
      </p>

      <label className="block">
        <span className="mb-1 block text-xs font-medium text-text-muted">{tr('Reason (required)', 'السبب (مطلوب)')}</span>
        <textarea
          className="ed-input w-full"
          rows={2}
          maxLength={500}
          value={draft.reason}
          placeholder={tr('e.g. 1 unit arrived broken, buyer refunded', 'مثال: وصلت وحدة تالفة وأُعيد المبلغ للمشتري')}
          onChange={(e) => onChange({ ...draft, reason: e.target.value })}
          data-testid={`${idPrefix}-reason`}
        />
      </label>
    </div>
  );
}

/**
 * D-146: change an order's COD (owner, admins, warehouse staff, finance). With a COD record id it goes
 * through the COD record, otherwise through the order (before its COD record exists).
 */
export function CodAmountModal({
  open,
  onClose,
  onDone,
  orderId,
  codRecordId,
  orderNumber,
  current,
  currency,
  lines,
  initialMode = 'amount',
}: {
  open: boolean;
  onClose: () => void;
  onDone?: () => void;
  orderId: string;
  codRecordId?: string | null;
  orderNumber?: string | null;
  current: number;
  currency: string;
  lines: CodEditLine[];
  initialMode?: CodEditMode;
}) {
  const [draft, setDraft] = useState<CodEditDraft>(emptyCodEditDraft(initialMode));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setDraft(emptyCodEditDraft(initialMode));
      setError(null);
    }
  }, [open, initialMode]);

  const mut = useMutation({
    mutationFn: () => {
      const body = codEditPayload(lines, draft);
      return codRecordId ? CodApi.setAmount(codRecordId, body) : CodApi.setOrderAmount(orderId, body);
    },
    onSuccess: () => {
      onDone?.();
      onClose();
    },
    onError: (e: Error) => setError(e.message),
  });

  const problem = codEditProblem(current, lines, draft, currency);
  const touched = draft.amount !== '' || draft.reason !== '' || Object.values(draft.broken).some((v) => v !== '');

  return (
    <Modal
      open={open}
      onClose={() => !mut.isPending && onClose()}
      title={tr(`Change COD${orderNumber ? ` · ${orderNumber}` : ''}`, `تعديل مبلغ التحصيل${orderNumber ? ` · ${orderNumber}` : ''}`)}
      footer={
        <>
          <Button
            type="button"
            disabled={!!problem}
            loading={mut.isPending}
            onClick={() => {
              setError(null);
              mut.mutate();
            }}
            data-testid="cod-edit-save"
          >
            {tr('Save COD', 'حفظ المبلغ')}
          </Button>
          <Button type="button" variant="secondary" disabled={mut.isPending} onClick={onClose}>
            {tr('Cancel', 'إلغاء')}
          </Button>
        </>
      }
    >
      <div className="space-y-3" data-testid="cod-edit-dialog">
        <CodAmountFields current={current} currency={currency} lines={lines} draft={draft} onChange={setDraft} />
        <p className="text-xs text-text-muted">
          {tr(
            'The order status, the stock and the fees do not change. Recorded with your name and the reason. Not possible once the COD is on an issued or paid settlement.',
            'لا تتغير حالة الطلب ولا المخزون ولا الرسوم. يُسجَّل باسمك مع السبب. غير ممكن بعد إدراج التحصيل في تسوية صادرة أو مدفوعة.',
          )}
        </p>
        {problem && touched ? (
          <p className="text-xs text-status-error-fg" data-testid="cod-edit-problem">{problem}</p>
        ) : null}
        {error ? (
          <p className="text-sm text-status-error-fg" role="alert" data-testid="cod-edit-error">{error}</p>
        ) : null}
      </div>
    </Modal>
  );
}
