import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import type { OutboundOrder } from '../../api/outbound';
import { OutboundApi } from '../../api/outbound';
import { Alert, Button, StatusCards } from '@ds5';
import { CarrierShippingDetailsForm } from '../shipping/CarrierShippingDetailsForm';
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
import { tr } from '../../lib/ui-text';

type Props = { order: OutboundOrder };

type MethodChoice = 'manual' | 'carrier' | null;

/**
 * Waiting-for-shipping-method stage:
 * 1) Choose Manual vs Shipping Company
 * 2) If company → prefilled Shipping Details + company cards (Available / Unavailable)
 */
export function ShippingMethodStageCard({ order }: Props) {
  const toast = useToast();
  const qc = useQueryClient();
  const [method, setMethod] = useState<MethodChoice>(null);
  const [form, setForm] = useState<CarrierShippingFormValue>(() =>
    buildCarrierShippingFormFromOrder(order),
  );
  const [quotesRefreshing, setQuotesRefreshing] = useState(false);
  const [selectedCarrierAvailable, setSelectedCarrierAvailable] = useState(false);

  useEffect(() => {
    setForm(buildCarrierShippingFormFromOrder(order));
  }, [order]);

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

  const submitMut = useMutation({
    mutationFn: () => {
      if (method === 'manual') {
        return OutboundApi.selectShippingMethod(
          order.id,
          { shippingMethod: 'manual' },
          order.companyId,
        );
      }
      const details = carrierFormToSavePayload(form);
      return OutboundApi.selectShippingMethod(
        order.id,
        {
          ...details,
          shippingMethod: 'carrier',
          shippingProviderCode: form.shippingProviderCode.trim() || undefined,
        },
        order.companyId,
      );
    },
    onSuccess: () => {
      toast.success(
        method === 'carrier'
          ? tr('Shipping company and details saved. Continue with Send / Complete on Shipping Details.', 'تم حفظ شركة الشحن والتفاصيل. تابع بالإرسال / الإكمال في تفاصيل الشحن.')
          : tr('Manual shipping selected. Proceed to shipping details.', 'تم اختيار الشحن اليدوي. تابع إلى تفاصيل الشحن.'),
      );
      invalidate();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const isBabel = isBabelProvider(form.shippingProviderCode);
  const babelValidationError = useMemo(
    () => (isBabel && form.packageType === 'box' ? getBabelPackingValidationError(form.cartons, form.catalog, false) : null),
    [isBabel, form.packageType, form.cartons, form.catalog],
  );

  const packingInvalid = useMemo(
    () => hasOverPacking(packingSummary(form.cartons, form.catalog)) || Boolean(babelValidationError),
    [form.cartons, form.catalog, babelValidationError],
  );

  const canSubmit =
    method === 'manual' ||
    (method === 'carrier' &&
      !quotesRefreshing &&
      !packingInvalid &&
      (!isBabel || !babelValidationError) &&
      selectedCarrierAvailable &&
      form.shippingProviderCode.trim() !== '' &&
      form.city.trim() !== '' &&
      form.district.trim() !== '' &&
      form.addressLine1.trim() !== '');

  const submitTitle =
    method === 'carrier' && packingInvalid
      ? tr('Fix over-packed product quantities in packages.', 'صحّح كميات المنتجات الزائدة في الطرود.')
      : method === 'carrier' && quotesRefreshing
        ? tr('Wait until carrier availability finishes updating.', 'انتظر حتى ينتهي تحديث توفر شركات الشحن.')
        : method === 'carrier' && !selectedCarrierAvailable
          ? tr('Select an available shipping company.', 'اختر شركة شحن متاحة.')
          : undefined;

  return (
    <section className="ed-card">
      <div className="ed-card-head">
        <h2 className="ed-card-title">{tr('Select Shipping Method', 'اختيار طريقة الشحن')}</h2>
      </div>
      <div className="ed-card-body ed-stack">
        <p className="ed-card-sub">{tr('Choose how this order will be shipped. For Shipping Company, review the prefilled shipment details, then pick an available carrier.', 'اختر كيف سيُشحن هذا الطلب. لشركة الشحن، راجع تفاصيل الشحنة المعبأة مسبقًا ثم اختر شركة متاحة.')}</p>

        <StatusCards
          layout="cards"
          label={tr('Shipping method', 'طريقة الشحن')}
          value={method ?? '__none'}
          items={[
            {
              value: 'manual',
              label: tr('Manual', 'يدوي'),
              tone: 'success',
              icon: 'package-check',
              sub: tr('Handle shipping manually without a carrier API', 'تولَّ الشحن يدويًا دون API لشركة شحن'),
            },
            {
              value: 'carrier',
              label: tr('Shipping Company', 'شركة شحن'),
              tone: 'info',
              icon: 'truck',
              sub: tr('Use a connected carrier to create AWB and track', 'استخدم شركة شحن متصلة لإنشاء البوليصة والتتبع'),
            },
          ]}
          onChange={(v) => {
            if (v === 'manual') {
              setMethod('manual');
            } else {
              setMethod('carrier');
              setQuotesRefreshing(true);
              setSelectedCarrierAvailable(false);
            }
          }}
        />

        {method === 'carrier' ? (
          <div className="ed-stack">
            {!form.city || !form.district ? (
              <Alert tone="warning" title={tr('Address incomplete', 'العنوان غير مكتمل')}>{tr('Governorate / city are missing on this order. Complete the address so carriers can quote correctly.', 'المحافظة / المدينة مفقودة في هذا الطلب. أكمل العنوان لتتمكن شركات الشحن من التسعير بشكل صحيح.')}</Alert>
            ) : null}
            <CarrierShippingDetailsForm
              value={form}
              onChange={setForm}
              codAmount={codAmount}
              showTitle
              onQuotesRefreshingChange={setQuotesRefreshing}
              onSelectedCarrierAvailableChange={setSelectedCarrierAvailable}
            />
          </div>
        ) : null}

        <div className="ed-row" style={{ justifyContent: 'flex-end' }}>
          <Button
            type="button"
            variant="primary"
            icon="check"
            disabled={!canSubmit || submitMut.isPending}
            title={submitTitle}
            onClick={() => submitMut.mutate()}
          >
            {method === 'manual'
              ? tr('Continue with Manual Shipping', 'المتابعة بالشحن اليدوي')
              : quotesRefreshing
                ? tr('Updating carriers…', 'جارٍ تحديث شركات الشحن…')
                : tr('Continue with Selected Carrier', 'المتابعة مع شركة الشحن المحددة')}
          </Button>
        </div>
      </div>
    </section>
  );
}
