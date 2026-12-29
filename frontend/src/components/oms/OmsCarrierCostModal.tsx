import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';

import { Button, Modal, TextField } from '@ds';
import { OmsApi } from '../../api/oms';
import { useToast } from '../ToastProvider';
import { carrierCostLine, hasFeeReason, type CarrierCostView } from '../../lib/shipping-fee-rates';
import { isArabicUi, tr } from '../../lib/ui-text';

/**
 * FIN-0035 / FIN-0039: staff enter the real carrier cost, in USD or SYP. A reason is required.
 * D-183: a cost in SYP needs no rate here; the rate of the settlement counts.
 */
export function OmsCarrierCostModal({
  open,
  onClose,
  orderId,
  current,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  orderId: string;
  current: CarrierCostView | null | undefined;
  onSuccess?: () => void;
}) {
  const toast = useToast();
  // The carrier's own currency is the likely one.
  const usual = current?.originalCurrency === 'SYP' || current?.originalCurrency === 'SYP_NEW' ? 'SYP' : 'USD';
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<'USD' | 'SYP'>(usual);
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!open) return;
    setAmount('');
    setCurrency(usual);
    setReason('');
  }, [open, usual]);

  const canSave = Number(amount) > 0 && hasFeeReason(reason);

  const mut = useMutation({
    mutationFn: () => OmsApi.adjustCarrierCost(orderId, { amount: Number(amount), currency, reason: reason.trim() }),
    onSuccess: () => {
      toast.success(tr('Carrier cost saved.', 'تم حفظ تكلفة الناقل.'));
      onSuccess?.();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Modal open={open} onClose={mut.isPending ? () => {} : onClose} title={tr('Carrier cost', 'تكلفة الناقل')} widthClass="max-w-lg">
      <div className="space-y-4">
        <p className="text-xs text-text-muted">{tr('Current: ', 'الحالية: ')}<span className="font-semibold text-text-strong">{carrierCostLine(current, isArabicUi() ? 'ar' : 'en')}</span>{tr('. Internal only; the client never sees it.', '. للاستخدام الداخلي فقط؛ لا يراها العميل أبدًا.')}</p>
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label={tr('Amount', 'المبلغ')}
            type="number"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <label className="flex flex-col gap-1 text-xs font-semibold text-text-strong">{tr('Currency', 'العملة')}<select
              className="rounded border border-border-subtle bg-surface-card px-2 py-2 text-sm text-text-strong"
              value={currency}
              onChange={(e) => setCurrency(e.target.value as 'USD' | 'SYP')}
            >
              <option value="USD">USD</option>
              <option value="SYP">SYP</option>
            </select>
          </label>
        </div>
        <TextField
          label={tr('Reason (required)', 'السبب (مطلوب)')}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={tr('e.g. Carrier invoice received', 'مثال: استلام فاتورة الناقل')}
        />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={mut.isPending}>{tr('Cancel', 'إلغاء')}</Button>
          <Button loading={mut.isPending} disabled={!canSave} onClick={() => mut.mutate()}>{tr('Save', 'حفظ')}</Button>
        </div>
      </div>
    </Modal>
  );
}
