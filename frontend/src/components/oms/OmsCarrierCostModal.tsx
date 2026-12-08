import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';

import { Button, Modal, TextField } from '@ds';
import { OmsApi } from '../../api/oms';
import { useToast } from '../ToastProvider';
import { carrierCostLine, hasFeeReason, type CarrierCostView } from '../../lib/shipping-fee-rates';
import { tr } from '../../lib/ui-text';

/**
 * FIN-0035 / FIN-0213 / FIN-0039: staff enter the real carrier cost (USD, or SYP with the
 * admin's SYP-per-USD rate), or only the rate for a carrier SYP cost. A reason is required.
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
  const rateOnly = current?.missing === 'no_rate' && current.originalAmount != null;
  const [mode, setMode] = useState<'cost' | 'rate'>(rateOnly ? 'rate' : 'cost');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<'USD' | 'SYP'>('USD');
  const [fxRate, setFxRate] = useState('');
  const [fxRateDate, setFxRateDate] = useState(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!open) return;
    setMode(rateOnly ? 'rate' : 'cost');
    setAmount('');
    setCurrency('USD');
    setFxRate('');
    setReason('');
  }, [open, rateOnly]);

  const needsRate = mode === 'rate' || currency === 'SYP';
  const amountOk = mode === 'rate' || Number(amount) > 0;
  const rateOk = !needsRate || Number(fxRate) > 0;
  const canSave = amountOk && rateOk && hasFeeReason(reason);

  const mut = useMutation({
    mutationFn: () =>
      OmsApi.adjustCarrierCost(orderId, {
        ...(mode === 'cost' ? { amount: Number(amount), currency } : {}),
        ...(needsRate ? { fxRate: Number(fxRate), fxRateDate } : {}),
        reason: reason.trim(),
      }),
    onSuccess: () => {
      toast.success(tr('Carrier cost saved.', 'تم حفظ تكلفة شركة الشحن.'));
      onSuccess?.();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Modal open={open} onClose={mut.isPending ? () => {} : onClose} title={tr('Carrier cost', 'تكلفة شركة الشحن')} widthClass="max-w-lg">
      <div className="space-y-4">
        <p className="text-xs text-text-muted">{tr('Current: ', 'الحالية: ')}<span className="font-semibold text-text-strong">{carrierCostLine(current, 'en')}</span>{tr('. Internal only; the client never sees it.', '. للاستخدام الداخلي فقط؛ لا يراها العميل أبدًا.')}</p>
        {current?.originalCurrency === 'SYP' ? (
          <div className="flex gap-2 text-xs">
            <Button variant={mode === 'cost' ? 'primary' : 'secondary'} onClick={() => setMode('cost')}>{tr('Enter a new cost', 'إدخال تكلفة جديدة')}</Button>
            <Button variant={mode === 'rate' ? 'primary' : 'secondary'} onClick={() => setMode('rate')}>{tr('Only set the SYP rate', 'تحديد سعر صرف الليرة السورية فقط')}</Button>
          </div>
        ) : null}
        {mode === 'cost' ? (
          <div className="grid grid-cols-2 gap-3">
            <TextField
              label={tr('Amount', 'المبلغ')}
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <label className="flex flex-col gap-1 text-xs font-semibold text-text-strong">{tr('Currency', 'العملة')}<select
                className="rounded border border-border-subtle bg-white px-2 py-2 text-sm"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as 'USD' | 'SYP')}
              >
                <option value="USD">USD</option>
                <option value="SYP">SYP</option>
              </select>
            </label>
          </div>
        ) : null}
        {needsRate ? (
          <div className="grid grid-cols-2 gap-3">
            <TextField
              label={tr('SYP per 1 USD (same pound unit as the amount)', 'ليرة سورية لكل 1 USD (بنفس وحدة الليرة المستخدمة في المبلغ)')}
              type="number"
              value={fxRate}
              onChange={(e) => setFxRate(e.target.value)}
            />
            <TextField
              label={tr('Rate date', 'تاريخ سعر الصرف')}
              type="date"
              value={fxRateDate}
              onChange={(e) => setFxRateDate(e.target.value)}
            />
          </div>
        ) : null}
        <TextField
          label={tr('Reason (required)', 'السبب (مطلوب)')}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={tr('e.g. Carrier invoice received', 'مثال: استلام فاتورة شركة الشحن')}
        />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={mut.isPending}>{tr('Cancel', 'إلغاء')}</Button>
          <Button loading={mut.isPending} disabled={!canSave} onClick={() => mut.mutate()}>{tr('Save', 'حفظ')}</Button>
        </div>
      </div>
    </Modal>
  );
}
