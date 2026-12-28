import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import type { OutboundOrder } from '../../api/outbound';
import { OutboundApi } from '../../api/outbound';
import { Alert, Button } from '@ds5';
import { ConfirmModal } from '../ConfirmModal';
import { CarrierShippingDetailsForm } from '../shipping/CarrierShippingDetailsForm';
import { stripPackedErrorBlock } from '../../lib/safe-error-text';
import { parsePackedShipmentError, parseShipmentError, shipmentErrorText } from '../shipping/ShipmentErrorActions';
import {
  buildCarrierShippingFormFromOrder,
  carrierFormToSavePayload,
  getBabelPackingValidationError,
  hasOverPacking,
  isBabelProvider,
  packingSummary,
  type CarrierShippingFormValue,
} from '../shipping/carrier-shipping-form';
import { useToast } from '../ToastProvider';
import { QK } from '../../constants/query-keys';
import { invalidateWorkflowTasksInventory } from '../../lib/invalidate-wms-queries';
import { formatStoredPayerLabel } from '../../lib/shipping-payer';
import { isArabicUi, tr } from '../../lib/ui-text';
import { currencyMark, formCurrency } from '../../../../shared/lib/order-form-currency';

type Props = {
  order: OutboundOrder;
  /** When false, workers may save only (carrier send/complete stay on Admin order page). */
  allowSendAndComplete?: boolean;
};

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value || '—'}</dd>
    </div>
  );
}

export function ShippingDetailsStageCard({
  order,
  allowSendAndComplete = true,
}: Props) {
  const toast = useToast();
  const qc = useQueryClient();
  const carrierMethod = order.shippingMethod === 'carrier';
  const latestShipment = order.carrierShipments?.[0] ?? null;
  const sendError = shipmentErrorText(parsePackedShipmentError(latestShipment?.lastErrorSafe));
  const shipmentCreated = latestShipment?.status === 'created';
  const detailsLocked = shipmentCreated;

  const [editing, setEditing] = useState(!detailsLocked);
  const [form, setForm] = useState<CarrierShippingFormValue>(() =>
    buildCarrierShippingFormFromOrder(order),
  );
  const [sendOpen, setSendOpen] = useState(false);
  const [quotesRefreshing, setQuotesRefreshing] = useState(false);
  const [selectedCarrierAvailable, setSelectedCarrierAvailable] = useState(() =>
    Boolean(order.shippingProviderCode?.trim()),
  );

  useEffect(() => {
    setForm(buildCarrierShippingFormFromOrder(order));
    setSelectedCarrierAvailable(Boolean(order.shippingProviderCode?.trim()));
    if (detailsLocked) setEditing(false);
  }, [order, detailsLocked]);

  const codAmount = useMemo(() => {
    const raw = order.codAmount;
    if (raw == null || raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }, [order.codAmount]);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: [...QK.outboundOrders, order.id] });
    qc.invalidateQueries({ queryKey: QK.outboundOrders });
    invalidateWorkflowTasksInventory(qc, {
      referenceId: order.id,
      referenceType: 'outbound_order',
    });
  };

  const saveMut = useMutation({
    mutationFn: () =>
      OutboundApi.saveShippingDetails(
        order.id,
        {
          ...carrierFormToSavePayload(form),
          shippingMethod: order.shippingMethod ?? 'carrier',
          shippingProviderCode:
            form.shippingProviderCode.trim() || order.shippingProviderCode || null,
        },
        order.companyId,
      ),
    onSuccess: () => {
      toast.success(tr('Shipping details saved.', 'تم حفظ تفاصيل الشحن.'));
      setEditing(false);
      invalidate();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const sendMut = useMutation({
    mutationFn: () =>
      OutboundApi.sendShippingDetails(order.id, order.companyId, {
        ...(form.quoteFingerprint ? { quoteFingerprint: form.quoteFingerprint } : {}),
      }),
    onSuccess: () => {
      toast.success(tr('Shipment sent to carrier. AWB created.', 'أُرسلت الشحنة إلى الناقل. تم إنشاء بوليصة الشحن.'));
      setSendOpen(false);
      setEditing(false);
      invalidate();
    },
    onError: (err: Error) => toast.error(shipmentErrorText(parseShipmentError(err, err.message)).problem),
  });

  const completeMut = useMutation({
    mutationFn: () => OutboundApi.completeShippingDetails(order.id, order.companyId),
    onSuccess: () => {
      toast.success(tr('Shipping details complete. Waiting for Dispatch.', 'اكتملت تفاصيل الشحن. بانتظار الإرسال.'));
      invalidate();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const isBabel = isBabelProvider(form.shippingProviderCode);
  const babelValidationError = useMemo(
    () => (isBabel && form.packageType === 'box' ? getBabelPackingValidationError(form.cartons, form.catalog, false) : null),
    [isBabel, form.packageType, form.cartons, form.catalog],
  );

  const canSend =
    allowSendAndComplete &&
    carrierMethod &&
    !shipmentCreated &&
    (!isBabel || !babelValidationError) &&
    order.status === 'waiting_for_shipping_details';
  const canComplete =
    allowSendAndComplete &&
    order.status === 'waiting_for_shipping_details' &&
    (!carrierMethod || shipmentCreated);

  const deliveryLabel =
    order.shippingDeliveryType === 'hub'
      ? tr('Branch delivery', 'تسليم إلى الفرع')
      : order.shippingDeliveryType === 'address'
        ? tr('Home delivery', 'تسليم إلى المنزل')
        : String(order.shippingDeliveryType || '').trim() || '—';

  const packingInvalid = useMemo(
    () => hasOverPacking(packingSummary(form.cartons, form.catalog)) || Boolean(babelValidationError),
    [form.cartons, form.catalog, babelValidationError],
  );

  const canSaveEdit =
    !quotesRefreshing &&
    !packingInvalid &&
    (!isBabel || !babelValidationError) &&
    form.shippingProviderCode.trim() !== '' &&
    selectedCarrierAvailable;

  return (
    <>
      <section className="ed-card">
        <div className="ed-card-head">
          <h2 className="ed-card-title">{tr('Shipping Details', 'تفاصيل الشحن')}</h2>
          <div className="ed-card-action">
            {!detailsLocked && !editing ? (
              <Button
                type="button"
                size="sm"
                icon="pencil"
                onClick={() => setEditing(true)}
              >{tr('Edit', 'تعديل')}</Button>
            ) : null}
            {!detailsLocked && editing ? (
              <Button
                type="button"
                size="sm"
                icon="check"
                disabled={!canSaveEdit || saveMut.isPending}
                title={
                  quotesRefreshing
                    ? tr('Wait until carrier availability finishes updating.', 'انتظر حتى ينتهي تحديث توفر الناقلين.')
                    : !form.shippingProviderCode.trim()
                      ? tr('Select an available carrier.', 'اختر ناقلاً متاحاً.')
                      : !selectedCarrierAvailable
                        ? tr('Selected carrier is not available for the current details.', 'الناقل المحدد غير متاح للتفاصيل الحالية.')
                        : undefined
                }
                onClick={() => saveMut.mutate()}
              >
                {quotesRefreshing ? tr('Updating carriers…', 'جارٍ تحديث الناقلين…') : tr('Save', 'حفظ')}
              </Button>
            ) : null}
            {canSend ? (
              <Button
                type="button"
                tone="info"
                size="sm"
                icon="send"
                disabled={editing}
                title={editing ? tr('Save shipping details before sending.', 'احفظ تفاصيل الشحن قبل الإرسال.') : undefined}
                onClick={() => setSendOpen(true)}
              >{tr('Send Shipment', 'إرسال الشحنة')}</Button>
            ) : null}
            {canComplete ? (
              <Button
                type="button"
                variant="primary"
                size="sm"
                icon="check-check"
                disabled={completeMut.isPending}
                onClick={() => completeMut.mutate()}
              >{tr('Mark Shipping Details as Complete', 'تعليم تفاصيل الشحن كمكتملة')}</Button>
            ) : null}
          </div>
        </div>
        <div className="ed-card-body ed-stack">
          {carrierMethod && shipmentCreated ? (
            <Alert tone="success" title={tr('Carrier shipment created', 'تم إنشاء شحنة الناقل')}>{tr('AWB', 'رقم البوليصة')}{' '}
              <span className="ed-mono">
                {latestShipment?.externalAwb?.trim() ||
                  latestShipment?.trackingNumber?.trim() ||
                  order.trackingNumber?.trim() ||
                  '—'}
              </span>{tr('. Status remains Waiting for Shipping Details until you mark complete.', '. تبقى الحالة «بانتظار تفاصيل الشحن» حتى تعلّمها كمكتملة.')}</Alert>
          ) : null}

          {carrierMethod && latestShipment?.status === 'failed' &&
          /^Manually cancelled by admin/i.test(latestShipment?.lastErrorSafe || '') ? (
            <Alert tone="warning" title={tr('Cancelled locally — carrier not notified', 'أُلغيت محليًا — لم يُبلَّغ الناقل')}>
              {stripPackedErrorBlock(latestShipment.lastErrorSafe).replace(/^Manually cancelled by admin:\s*/i, '') ||
                tr('The order was cancelled locally. Cancel manually in the carrier portal if needed.', 'أُلغي الطلب محليًا. ألغه يدويًا في بوابة الناقل إذا لزم.')}
            </Alert>
          ) : carrierMethod && latestShipment?.status === 'failed' ? (
            <Alert tone="danger" title={tr('Carrier send failed', 'فشل الإرسال إلى الناقل')}>
              {sendError.problem || tr('Submission failed. Fix details and Send again.', 'فشل الإرسال. صحّح التفاصيل وأرسل مجددًا.')}
              {sendError.action ? (
                <div className="ed-help">{sendError.action}</div>
              ) : null}
            </Alert>
          ) : null}

          {carrierMethod &&
          shipmentCreated &&
          /cancellation is not confirmed/i.test(latestShipment?.lastErrorSafe || '') ? (
            <Alert tone="warning" title={tr('Carrier lookup pending', 'بحث الناقل قيد الانتظار')}>{tr('The carrier did not return this shipment. Cancellation is not confirmed. The current AWB stays assigned until you replace the carrier from Shipping Details.', 'لم يُرجع الناقل هذه الشحنة. الإلغاء غير مؤكد. يبقى رقم البوليصة الحالي معيَّنًا حتى تستبدل الناقل من تفاصيل الشحن.')}</Alert>
          ) : null}

          {!allowSendAndComplete && carrierMethod ? (
            <Alert tone="info" title={tr('Admin completes carrier handoff', 'المسؤول يكمل التسليم إلى الناقل')}>{tr('Save package details here. An admin must Send Shipment and Mark Complete on the outbound order page.', 'احفظ تفاصيل الطرد هنا. يجب أن يقوم مسؤول بإرسال الشحنة وتعليمها كمكتملة من صفحة طلب الصادر.')}</Alert>
          ) : null}

          {editing && !detailsLocked && carrierMethod ? (
            <CarrierShippingDetailsForm
              value={form}
              onChange={setForm}
              disabled={saveMut.isPending}
              codAmount={codAmount}
              showTitle={false}
              onQuotesRefreshingChange={setQuotesRefreshing}
              onSelectedCarrierAvailableChange={setSelectedCarrierAvailable}
            />
          ) : (
            <dl className="ed-facts">
              <DetailRow
                label={tr('Method', 'الطريقة')}
                value={carrierMethod ? tr('Carrier', 'ناقل') : tr('Manual', 'يدوي')}
              />
              {carrierMethod ? (
                <DetailRow
                  label={tr('Company', 'الشركة')}
                  value={order.shippingProviderCode?.trim() || '—'}
                />
              ) : null}
              <DetailRow label={tr('Governorate', 'المحافظة')} value={order.city?.trim() || '—'} />
              <DetailRow label={tr('City / Region', 'المدينة / المنطقة')} value={order.district?.trim() || '—'} />
              <DetailRow
                label={tr('Town / Neighborhood', 'البلدة / الحي')}
                value={order.addressLine1?.trim() || '—'}
              />
              <DetailRow
                label={tr('Street / Detailed Address', 'الشارع / العنوان التفصيلي')}
                value={order.addressLine2?.trim() || '—'}
              />
              {carrierMethod ? (
                <>
                  <DetailRow
                    label={tr('Shipment type', 'نوع الشحنة')}
                    value={
                      order.shippingPackageType === 'envelope'
                        ? tr('Envelope', 'مغلف')
                        : order.shippingPackageType === 'box'
                          ? tr('Parcel', 'طرد')
                          : '—'
                    }
                  />
                  <DetailRow
                    label={tr('Weight (kg)', 'الوزن (كغ)')}
                    value={
                      order.shippingWeightKg != null ? String(order.shippingWeightKg) : '—'
                    }
                  />
                  <DetailRow label={tr('Delivery', 'التسليم')} value={deliveryLabel} />
                  <DetailRow
                    label={tr('Currency', 'العملة')}
                    value={currencyMark(formCurrency(order.currency), isArabicUi())}
                  />
                  <DetailRow
                    label={tr('Payer', 'الدافع')}
                    value={
                      order.shippingPayer === 'receiver'
                        ? `${formatStoredPayerLabel(order.shippingPayer, false)} (المستلم يتحمل تكلفة الشحن)`
                        : `${formatStoredPayerLabel(order.shippingPayer, false)} (إمداد تتحمل تكلفة الشحن)`
                    }
                  />
                  <DetailRow
                    label={tr('Contents', 'المحتويات')}
                    value={order.shippingContents?.trim() || '—'}
                  />
                </>
              ) : (
                <DetailRow
                  label={tr('Note', 'ملاحظة')}
                  value="Manual shipping — no carrier API. Mark complete when ready for dispatch."
                />
              )}
              {shipmentCreated ? (
                <>
                  <DetailRow
                    label={tr('AWB', 'رقم البوليصة')}
                    value={
                      latestShipment?.externalAwb?.trim() ||
                      order.trackingNumber?.trim() ||
                      '—'
                    }
                  />
                  <DetailRow
                    label={tr('Tracking', 'التتبع')}
                    value={
                      latestShipment?.trackingNumber?.trim() ||
                      order.trackingNumber?.trim() ||
                      '—'
                    }
                  />
                </>
              ) : null}
            </dl>
          )}
        </div>
      </section>

      <ConfirmModal
        open={sendOpen}
        title={tr('Send Shipment?', 'إرسال الشحنة؟')}
        confirmLabel={tr('Send Shipment', 'إرسال الشحنة')}
        loading={sendMut.isPending}
        onClose={() => !sendMut.isPending && setSendOpen(false)}
        onConfirm={() => sendMut.mutate()}
      >{tr('This submits the shipment to the carrier and creates an AWB. The order stays in Waiting for Shipping Details until you mark shipping details complete.', 'يرسل هذا الشحنة إلى الناقل وينشئ بوليصة. يبقى الطلب «بانتظار تفاصيل الشحن» حتى تعلّم تفاصيل الشحن كمكتملة.')}</ConfirmModal>
    </>
  );
}
