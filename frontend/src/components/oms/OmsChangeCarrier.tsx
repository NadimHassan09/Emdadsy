import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type ReactElement } from 'react';

import type { OmsOrderDetail } from '../../api/oms';
import { OmsApi } from '../../api/oms';
import { ShippingApi } from '../../api/shipping';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { SelectField } from '../SelectField';
import { TextField } from '../TextField';
import { useToast } from '../ToastProvider';
import { isArabicUi } from '../../lib/ui-text';

/**
 * M1-07 (D-131; REMAINING-WORK-AGREED.md section 8): "Change carrier" on the order page.
 * Allowed only while the carrier does not have the parcel (the server decides: `editRules.carrierChange`).
 * After handover the button is disabled and the server's reason is shown next to it: the return flow applies.
 */
export function OmsChangeCarrierControl({
  order,
  onChanged,
  isArabic = isArabicUi(),
}: {
  order: Pick<OmsOrderDetail, 'id' | 'status' | 'editRules'>;
  onChanged: () => void;
  isArabic?: boolean;
}): ReactElement | null {
  const [open, setOpen] = useState(false);
  const rule = order.editRules?.carrierChange;
  if (!rule || !order.editRules?.hasActiveShipment || order.status === 'cancelled') return null;

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="change-carrier">
      <Button
        variant="secondary"
        disabled={!rule.allowed}
        onClick={() => setOpen(true)}
        aria-describedby={rule.allowed ? undefined : 'change-carrier-reason'}
      >
        <i className="fa-solid fa-right-left mr-1.5 text-xs" aria-hidden="true" />
        {isArabic ? 'تغيير الناقل' : 'Change carrier'}
      </Button>
      {!rule.allowed ? (
        <span id="change-carrier-reason" data-testid="carrier-change-reason" className="text-xs text-text-muted">
          {rule.reason}
        </span>
      ) : null}
      {rule.allowed ? (
        <ChangeCarrierModal
          open={open}
          orderId={order.id}
          isArabic={isArabic}
          onClose={() => setOpen(false)}
          onChanged={() => {
            setOpen(false);
            onChanged();
          }}
        />
      ) : null}
    </div>
  );
}

function ChangeCarrierModal({
  open,
  orderId,
  isArabic = isArabicUi(),
  onClose,
  onChanged,
}: {
  open: boolean;
  orderId: string;
  isArabic: boolean;
  onClose: () => void;
  onChanged: () => void;
}): ReactElement {
  const toast = useToast();
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const providers = useQuery({
    queryKey: ['shipping', 'providers', 'for-change-carrier'],
    queryFn: () => ShippingApi.listProviders(),
    enabled: open,
  });
  const connected = (providers.data ?? []).filter((p) => p.connected && p.enabled);

  const mut = useMutation({
    mutationFn: () =>
      OmsApi.changeCarrier(orderId, {
        shippingProviderCode: code || undefined,
        reason: reason.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success(
        isArabic
          ? 'أُلغيت الشحنة الحالية. اختر الناقل الجديد وأعد الإرسال من تفاصيل الشحن.'
          : 'The current shipment was cancelled. Send the order again to the new carrier from Shipping Details.',
      );
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Modal open={open} onClose={onClose} title={isArabic ? 'تغيير الناقل' : 'Change carrier'}>
      <div className="space-y-3">
        <p className="text-sm text-text-body">
          {isArabic
            ? 'تُلغى الشحنة الحالية لدى الناقل ثم تُفصل عن الطلب، فتبقى شحنة واحدة فعالة فقط.'
            : 'The current shipment is cancelled at the carrier and unlinked, so exactly one active shipment remains.'}
        </p>
        <SelectField
          label={isArabic ? 'الناقل الجديد' : 'New carrier'}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          options={[
            { value: '', label: isArabic ? 'اختر لاحقاً من تفاصيل الشحن' : 'Choose later in Shipping Details' },
            ...connected.map((p) => ({ value: p.code, label: p.name })),
          ]}
        />
        <TextField label={isArabic ? 'السبب (اختياري)' : 'Reason (optional)'} value={reason} onChange={(e) => setReason(e.target.value)} />
        <div className="flex justify-end gap-2 border-t border-border-subtle pt-3">
          <Button type="button" variant="secondary" onClick={onClose}>
            {isArabic ? 'إغلاق' : 'Close'}
          </Button>
          <Button type="button" loading={mut.isPending} onClick={() => mut.mutate()}>
            {isArabic ? 'تأكيد التغيير' : 'Confirm change'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
