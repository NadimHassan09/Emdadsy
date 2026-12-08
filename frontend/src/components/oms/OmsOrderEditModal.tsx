import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import {
  InternationalPhoneInput,
  RecipientNameInput,
  createInternationalPhoneValue,
  type InternationalPhoneValue,
} from '@ds';
import { OmsApi, type OmsOrderDetail } from '../../api/oms';
import { useToast } from '../ToastProvider';
import {
  MSG_CARRIER_NOT_UPDATED_AR,
  MSG_CARRIER_NOT_UPDATED_EN,
  contactChanges,
  showCarrierNotUpdatedWarning,
} from '../../lib/oms-contact-edit';
import { isValidRecipientName, phoneFromStoredValue } from '../../../../shared/lib/recipient-contact';

import { Button } from '../Button';
import { Modal } from '../Modal';
import { MSG_COD_LOCKED, MSG_COD_NO_RECORD, type AdminEditPlan } from '../../lib/oms-admin-edit';
import { tr } from '../../lib/ui-text';

/**
 * Owner request (2026-12-07): the "Edit" window for an order that can no longer get the full edit
 * (it left the warehouse, or picking started). It offers only the audited paths; see oms-admin-edit.ts.
 */
export function OmsOrderEditModal({
  open,
  onClose,
  plan,
  order,
  onSaved,
  onEditShippingFee,
}: {
  open: boolean;
  onClose: () => void;
  plan: Extract<AdminEditPlan, { mode: 'limited' }>;
  order?: OmsOrderDetail | null;
  onSaved?: () => void;
  onEditShippingFee: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState<InternationalPhoneValue>(createInternationalPhoneValue('SY'));
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => {
    if (!open || !order) return;
    setName(order.recipientName ?? '');
    const stored = phoneFromStoredValue(order.recipientPhone, order.shippingPhoneCountry);
    setPhone(createInternationalPhoneValue(stored.countryIso, stored.nationalNumber));
    setSubmitted(false);
  }, [open, order]);
  const changes = contactChanges(order ?? {}, { recipientName: name, recipientPhoneE164: phone.e164 || '' });
  const warn = showCarrierNotUpdatedWarning(order, changes);
  const saveContact = useMutation({
    mutationFn: () => {
      if (!order) throw new Error(tr('Order not loaded.', 'لم يتم تحميل الطلب.'));
      // Only the contact keys: never a shipping key, so the shipping lock cannot trip.
      return OmsApi.update(order.id, {
        ...(changes.nameChanged ? { recipientName: name.trim() } : {}),
        ...(changes.phoneChanged
          ? { recipientPhone: phone.e164 || undefined, shippingPhoneCountry: phone.countryIso || undefined }
          : {}),
      });
    },
    onSuccess: () => {
      toast.success(tr('Recipient details updated.', 'تم تحديث بيانات المستلم.'));
      onSaved?.();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const onSaveContact = () => {
    setSubmitted(true);
    if (!name.trim() || !isValidRecipientName(name)) return;
    if (phone.isEmpty || !phone.isValid) return;
    if (!changes.nameChanged && !changes.phoneChanged) return;
    saveContact.mutate();
  };
  return (
    <Modal open={open} onClose={onClose} title={tr('Edit order', 'تعديل الطلب')}>
      <div className="space-y-4" data-testid="order-edit-limited">
        <p className="text-sm text-text-muted">{tr('This order can no longer be edited in full. These changes are still possible, each with a reason in the order history:', 'لم يعد بالإمكان تعديل هذا الطلب بالكامل. هذه التغييرات لا تزال ممكنة، ويُسجل سبب كل منها في سجل الطلب:')}</p>
        <ul className="space-y-3">
          {plan.contact && order ? (
            <li className="space-y-2 rounded-lg border border-border-subtle p-3" data-testid="order-edit-contact">
              <div>
                <p className="text-sm font-medium text-text-strong">{tr('Recipient name and phone', 'اسم المستلم وهاتفه')}</p>
                <p className="text-xs text-text-muted">{tr('Saved in EMDAD and written to the order history.', 'يُحفظ في EMDAD ويُكتب في سجل الطلب.')}</p>
              </div>
              <RecipientNameInput label={tr('Recipient name', 'اسم المستلم')} value={name} onChange={setName} submitted={submitted} required />
              <InternationalPhoneInput
                label={tr('Recipient phone', 'هاتف المستلم')}
                value={phone}
                onChange={setPhone}
                submitted={submitted}
                required
              />
              {warn ? (
                <div
                  role="alert"
                  data-testid="carrier-not-updated-warning"
                  className="rounded-lg border border-status-warning-border bg-status-warning-bg px-3 py-2 text-sm text-status-warning-fg"
                >
                  <p className="font-medium">{MSG_CARRIER_NOT_UPDATED_EN}</p>
                  <p className="mt-1" dir="rtl">
                    {MSG_CARRIER_NOT_UPDATED_AR}
                  </p>
                </div>
              ) : null}
              <div className="flex justify-end">
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="order-edit-contact-save"
                  disabled={saveContact.isPending || (!changes.nameChanged && !changes.phoneChanged)}
                  onClick={onSaveContact}
                >{tr('Save recipient details', 'حفظ بيانات المستلم')}</Button>
              </div>
            </li>
          ) : null}
          {plan.fee ? (
            <li className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle p-3">
              <div>
                <p className="text-sm font-medium text-text-strong">{tr('Shipping fee', 'رسوم الشحن')}</p>
                <p className="text-xs text-text-muted">{tr('Audited fee adjustment.', 'تعديل رسوم موثق للتدقيق.')}</p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                data-testid="order-edit-fee"
                onClick={() => {
                  onClose();
                  onEditShippingFee();
                }}
              >{tr('Edit shipping fee', 'تعديل رسوم الشحن')}</Button>
            </li>
          ) : null}
          {plan.cod.state !== 'no_right' ? (
            <li className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle p-3">
              <div>
                <p className="text-sm font-medium text-text-strong">{tr('COD amount', 'مبلغ الدفع عند الاستلام')}</p>
                <p className="text-xs text-text-muted">
                  {plan.cod.state === 'open'
                    ? tr('Audited COD correction on the COD record.', 'تصحيح موثق على سجل الدفع عند الاستلام.')
                    : plan.cod.state === 'locked'
                      ? MSG_COD_LOCKED
                      : MSG_COD_NO_RECORD}
                </p>
              </div>
              {plan.cod.state === 'open' ? (
                <Link
                  to={`/oms/cod/${plan.cod.codRecordId}`}
                  state={{ openCorrection: true }}
                  data-testid="order-edit-cod"
                  className="text-sm font-medium text-brand-700 hover:underline"
                  onClick={onClose}
                >{tr('Correct COD', 'تصحيح الدفع عند الاستلام')}</Link>
              ) : null}
            </li>
          ) : null}
        </ul>
        {plan.lockedReasons.length > 0 ? (
          <div className="rounded-lg bg-surface-sunken p-3">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">{tr('Locked', 'مقفل')}</p>
            <ul className="list-disc space-y-1 ps-4 text-xs text-text-muted">
              {plan.lockedReasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="flex justify-end">
          <Button variant="secondary" onClick={onClose}>{tr('Close', 'إغلاق')}</Button>
        </div>
      </div>
    </Modal>
  );
}
