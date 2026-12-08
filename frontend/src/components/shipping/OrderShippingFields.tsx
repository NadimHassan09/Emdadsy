import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';

import {
  ShippingApi,
  type OrderShippingFieldsValue,
  type ShippingDestinationArea,
} from '../../api/shipping';
import { QK } from '../../constants/query-keys';
import { pointInGeoJson } from '../../lib/geo-polygon';
import { useDebounced } from '../../lib/useDebounced';
import { SelectField } from '../SelectField';
import { TextField } from '../TextField';
import { ShippingCarrierCards } from './ShippingCarrierCards';
import {
  mapPayerForCarrier,
  resolvePaymentModeFromPayer,
  type ShippingPaymentMode,
} from '../../lib/shipping-payer';
import { tr } from '../../lib/ui-text';


type Props = {
  value: OrderShippingFieldsValue;
  onChange: (next: OrderShippingFieldsValue) => void;
  /** When true, all fields are read-only. */
  locked?: boolean;
  /** Lock method/provider only (details remain editable). */
  lockIntent?: boolean;
  /** Hide Shipping method dropdown (parent already chose Manual vs Company). */
  hideMethodSelect?: boolean;
  /** Override lock explanation (defaults to ready-to-ship lock message). */
  lockMessage?: string;
  /** Hide the inner "Shipping" title when the parent section already has a heading. */
  showTitle?: boolean;
  /** Prefill weight when carrier is selected (sum of product.weightKg × qty). */
  suggestedWeightKg?: number | null;
  /** Prefill volume when carrier is selected (sum of product.volumeCbm × qty). */
  suggestedVolumeCbm?: number | null;
  disabled?: boolean;
  /** Governorate / city / neighborhood used for map bounds and rate quotes. */
  destination?: ShippingDestinationArea;
  /** COD amount forwarded to adapters that price COD. */
  codAmount?: number | null;
};

function patch(
  value: OrderShippingFieldsValue,
  partial: Partial<OrderShippingFieldsValue>,
): OrderShippingFieldsValue {
  return { ...value, ...partial };
}

function sourceBadge(
  currentRaw: string,
  suggested: number | null | undefined,
): string | null {
  if (suggested == null) return null;
  const current = currentRaw.trim();
  if (current === '') return tr('Calculated', 'محسوب');
  const n = Number(current);
  if (!Number.isFinite(n)) return tr('Edited', 'معدَّل');
  return Math.abs(n - suggested) < 1e-9 ? tr('Calculated', 'محسوب') : tr('Edited', 'معدَّل');
}

function parseCoord(raw: string): number | null {
  const t = raw.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}


export function OrderShippingFields({
  value,
  onChange,
  locked = false,
  lockIntent = false,
  hideMethodSelect = false,
  lockMessage,
  showTitle = true,
  suggestedWeightKg = null,
  suggestedVolumeCbm = null,
  disabled = false,
  destination,
  codAmount = null,
}: Props) {
  const readOnly = locked || disabled;
  const intentReadOnly = readOnly || lockIntent;
  const lastSuggestedWeightRef = useRef<number | null>(null);
  const lastSuggestedVolumeRef = useRef<number | null>(null);

  const providersQuery = useQuery({
    queryKey: QK.shipping.providers,
    queryFn: () => ShippingApi.listProviders(),
    staleTime: 60_000,
  });

  const listedProviders = useMemo(() => providersQuery.data ?? [], [providersQuery.data]);

  const connectedProviders = useMemo(
    () => listedProviders.filter((p) => p.connected && p.enabled),
    [listedProviders],
  );

  useEffect(() => {
    if (value.shippingMethod !== 'carrier') return;
    if (suggestedWeightKg == null) return;
    const prev = lastSuggestedWeightRef.current;
    lastSuggestedWeightRef.current = suggestedWeightKg;
    const current = value.shippingWeightKg.trim();
    const matchesPrev =
      prev != null && current !== '' && Number(current) === prev;
    if (current === '' || matchesPrev) {
      onChange(patch(value, { shippingWeightKg: String(suggestedWeightKg) }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sync only when suggestion / method changes
  }, [suggestedWeightKg, value.shippingMethod]);

  useEffect(() => {
    if (value.shippingMethod !== 'carrier') return;
    if (suggestedVolumeCbm == null) return;
    const prev = lastSuggestedVolumeRef.current;
    lastSuggestedVolumeRef.current = suggestedVolumeCbm;
    const current = value.shippingVolumeCbm.trim();
    const matchesPrev =
      prev != null && current !== '' && Number(current) === prev;
    if (current === '' || matchesPrev) {
      onChange(patch(value, { shippingVolumeCbm: String(suggestedVolumeCbm) }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sync only when suggestion / method changes
  }, [suggestedVolumeCbm, value.shippingMethod]);

  const carrier = value.shippingMethod === 'carrier';
  const weightSource = sourceBadge(value.shippingWeightKg, suggestedWeightKg);
  const volumeSource = sourceBadge(value.shippingVolumeCbm, suggestedVolumeCbm);
  const [weightEditable, setWeightEditable] = useState(false);
  const [volumeEditable, setVolumeEditable] = useState(false);
  const [contentsEditable, setContentsEditable] = useState(false);

  const destKey = {
    governorate: destination?.governorate?.trim() || '',
    city: destination?.city?.trim() || '',
    neighborhood: destination?.neighborhood?.trim() || '',
  };
  const debouncedDest = useDebounced(destKey, 400);
  const hasDestination = Boolean(debouncedDest.governorate && debouncedDest.city);

  const boundaryQuery = useQuery({
    queryKey: QK.shipping.boundary(
      debouncedDest.governorate,
      debouncedDest.city,
      debouncedDest.neighborhood,
    ),
    queryFn: () => ShippingApi.getAreaBoundary(debouncedDest),
    enabled: carrier && hasDestination,
    staleTime: 60 * 60_000,
  });

  const geometry = boundaryQuery.data?.geometry ?? null;

  useEffect(() => {
    if (!carrier || !geometry) return;
    const lat = parseCoord(value.shippingReceiverLat);
    const lng = parseCoord(value.shippingReceiverLng);
    if (lat == null || lng == null) return;
    if (pointInGeoJson(geometry, { lat, lng })) return;
    onChange(patch(value, { shippingReceiverLat: '', shippingReceiverLng: '' }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- clear pin only when area/geometry changes
  }, [carrier, geometry, debouncedDest.governorate, debouncedDest.city, debouncedDest.neighborhood]);

  const latN = parseCoord(value.shippingReceiverLat);
  const lngN = parseCoord(value.shippingReceiverLng);
  const weightN = Number(value.shippingWeightKg);
  const volumeN = Number(value.shippingVolumeCbm);
  const hasPin = latN != null && lngN != null;
  const hasWeight = value.shippingWeightKg.trim() !== '' && Number.isFinite(weightN) && weightN > 0;
  const hasVolume =
    value.shippingVolumeCbm.trim() !== '' && Number.isFinite(volumeN) && volumeN >= 0;
  const hasPackage = Boolean(value.shippingPackageType);
  const hasDelivery = Boolean(value.shippingDeliveryType);
  const hasBabelHood = parseCoord(value.babelNeighbourhoodId) != null;
  const ratesReady =
    carrier &&
    (hasPin || hasBabelHood) &&
    hasWeight &&
    hasVolume &&
    hasPackage &&
    hasDelivery;

  const rateParams = {
    receiverLat: latN,
    receiverLng: lngN,
    neighbourhoodId: parseCoord(value.babelNeighbourhoodId),
    packageType: value.shippingPackageType,
    weightKg: weightN,
    volumeCbm: volumeN,
    deliveryType: value.shippingDeliveryType,
    hubId:
      value.shippingDeliveryType === 'hub' ? value.shippingHubId.trim() : '',
    pickupType: value.shippingPickupType || 'address',
    governorate: destKey.governorate,
    city: destKey.city,
    neighborhood: destKey.neighborhood,
    codAmount,
  };
  const debouncedRates = useDebounced(rateParams, 600);

  const ratesQuery = useQuery({
    queryKey: QK.shipping.rates(debouncedRates as unknown as Record<string, unknown>),
    queryFn: () =>
      ShippingApi.quoteRates({
        ...(debouncedRates.receiverLat != null
          ? { receiverLat: debouncedRates.receiverLat as number }
          : {}),
        ...(debouncedRates.receiverLng != null
          ? { receiverLng: debouncedRates.receiverLng as number }
          : {}),
        ...(debouncedRates.neighbourhoodId != null
          ? { neighbourhoodId: debouncedRates.neighbourhoodId as number }
          : {}),
        packageType: debouncedRates.packageType as 'box' | 'envelope',
        weightKg: debouncedRates.weightKg,
        deliveryType: debouncedRates.deliveryType as 'address' | 'hub',
        ...(debouncedRates.pickupType
          ? { pickupType: debouncedRates.pickupType as 'address' | 'hub' }
          : {}),
        ...(Number.isFinite(debouncedRates.volumeCbm)
          ? { volumeCbm: debouncedRates.volumeCbm }
          : {}),
        ...(debouncedRates.governorate ? { governorate: debouncedRates.governorate } : {}),
        ...(debouncedRates.city ? { city: debouncedRates.city } : {}),
        ...(debouncedRates.neighborhood
          ? { neighborhood: debouncedRates.neighborhood }
          : {}),
        ...(debouncedRates.codAmount != null && Number.isFinite(debouncedRates.codAmount)
          ? { codAmount: debouncedRates.codAmount }
          : {}),
        ...(debouncedRates.hubId ? { hubId: debouncedRates.hubId } : {}),
      }),
    enabled: Boolean(
      ratesReady &&
        (debouncedRates.neighbourhoodId != null ||
          (debouncedRates.receiverLat != null && debouncedRates.receiverLng != null)) &&
        debouncedRates.packageType &&
        debouncedRates.deliveryType,
    ),
    staleTime: 30_000,
  });

  const quotes = ratesQuery.data?.quotes ?? [];
  const rateErrors = ratesQuery.data?.errors ?? [];

  // Clear selection only if the selected provider is no longer connected/enabled.
  useEffect(() => {
    if (!carrier || lockIntent || intentReadOnly) return;
    if (!value.shippingProviderCode) return;
    const stillConnected = connectedProviders.some((p) => p.code === value.shippingProviderCode);
    if (!stillConnected) {
      onChange(patch(value, { shippingProviderCode: '' }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carrier, connectedProviders, value.shippingProviderCode]);

  // When Babel only serves a pin via hub delivery, align delivery type so Save/Send match the quote.
  useEffect(() => {
    if (!carrier || readOnly || ratesQuery.isFetching || !ratesQuery.isFetched) return;
    const hubQuote = quotes.find((q) => q.deliveryType === 'hub');
    if (hubQuote && value.shippingDeliveryType === 'address') {
      onChange(patch(value, { shippingDeliveryType: 'hub' }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carrier, quotes, ratesQuery.isFetching, ratesQuery.isFetched, value.shippingDeliveryType]);

  useEffect(() => {
    if (!carrier || readOnly || value.shippingDeliveryType !== 'hub' || value.shippingHubId.trim()) {
      return;
    }
    const quote =
      quotes.find((q) => q.serviceId === value.shippingServiceId) ??
      quotes.find((q) => q.carrierId === value.shippingProviderCode);
    if (quote?.nearestHubDetermined && quote.nearestHubId) {
      onChange(patch(value, { shippingHubId: quote.nearestHubId }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carrier, quotes, value.shippingServiceId, value.shippingDeliveryType, value.shippingHubId, readOnly]);

  let emptyHint: string | null = null;
  if (carrier && !ratesQuery.isFetching) {
    if (!hasDestination) {
      emptyHint = tr('Select a receiver location — carriers stay listed while you complete shipping details.', 'اختر موقع المستلم — تبقى شركات الشحن ظاهرة أثناء إكمال تفاصيل الشحن.');
    } else if (!hasPin) {
      emptyHint = tr('Place or enter map coordinates to calculate rates. Carriers remain listed below.', 'ضع الإحداثيات على الخريطة أو أدخلها لحساب الأسعار. تبقى شركات الشحن مدرجة أدناه.');
    } else if (!hasWeight) {
      emptyHint = tr('Enter the shipment weight to calculate shipping rates.', 'أدخل وزن الشحنة لحساب أسعار الشحن.');
    } else if (!hasPackage) {
      emptyHint = tr('Select a package type to calculate shipping rates.', 'اختر نوع الطرد لحساب أسعار الشحن.');
    } else if (!hasVolume) {
      emptyHint = tr('Enter the shipment volume to calculate shipping rates.', 'أدخل حجم الشحنة لحساب أسعار الشحن.');
    } else if (!hasDelivery) {
      emptyHint = tr('Select a delivery type to calculate shipping rates.', 'اختر نوع التسليم لحساب أسعار الشحن.');
    }
  }


  return (
    <div className="space-y-3">
      {showTitle ? (
        <div className="text-sm font-medium text-text-strong">{tr('Shipping', 'الشحن')}</div>
      ) : null}
      {locked ? (
        <p className="rounded-lg border border-border-subtle bg-surface-sunken px-3 py-2 text-xs text-text-body">
          {lockMessage ??
            tr('Shipping settings are locked after the order reaches ready to ship.', 'إعدادات الشحن مقفلة بعد وصول الطلب إلى «جاهز للشحن».')}
        </p>
      ) : null}

      {hideMethodSelect ? null : (
        <SelectField
          label={tr('Shipping method', 'طريقة الشحن')}
          value={value.shippingMethod}
          disabled={intentReadOnly}
          onChange={(e) =>
            onChange(
              patch(value, {
                shippingMethod: e.target.value === 'carrier' ? 'carrier' : 'manual',
                shippingProviderCode:
                  e.target.value === 'carrier' ? value.shippingProviderCode : '',
              }),
            )
          }
          options={[
            { value: 'manual', label: tr('Manual', 'يدوي') },
            { value: 'carrier', label: tr('Shipping Company', 'شركة شحن') },
          ]}
        />
      )}

      {carrier ? (
        <>
          {value.shippingReceiverLat && value.shippingReceiverLng ? (
            <div className="rounded-lg border border-border bg-surface-card-muted px-3 py-2 text-sm">
              <div className="text-xs font-semibold uppercase text-text-muted">{tr('Delivery Location', 'موقع التسليم')}</div>
              <div className="mt-1 text-text-body">{tr('Lat: ', 'خط العرض: ')}{value.shippingReceiverLat}{tr(' · Lng: ', ' · خط الطول: ')}{value.shippingReceiverLng}
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-status-warning-border bg-status-warning-bg px-3 py-2 text-xs text-status-warning-fg">{tr('Delivery coordinates not set. Edit the order address to place a delivery pin.', 'لم تُحدد إحداثيات التسليم. عدّل عنوان الطلب لوضع دبوس التسليم.')}</div>
          )}

          <div className="grid gap-3 md:grid-cols-2">
            <SelectField
              label={tr('Package type', 'نوع الطرد')}
              value={value.shippingPackageType}
              disabled={readOnly}
              onChange={(e) =>
                onChange(
                  patch(value, {
                    shippingPackageType: e.target.value as OrderShippingFieldsValue['shippingPackageType'],
                  }),
                )
              }
              options={[
                { value: '', label: '—' },
                { value: 'box', label: tr('Box', 'صندوق') },
                { value: 'envelope', label: tr('Envelope', 'مغلف') },
              ]}
            />
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-medium text-text-body">{tr('Weight (kg)', 'الوزن (كغ)')}</label>
                {!readOnly && !weightEditable ? (
                  <button
                    type="button"
                    onClick={() => setWeightEditable(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-600 hover:text-brand-700"
                    title={tr('Edit weight', 'تعديل الوزن')}
                  >
                    <i className="fa-solid fa-pencil text-[10px]" aria-hidden="true" />{tr('Edit', 'تعديل')}</button>
                ) : null}
              </div>
              <TextField
                value={value.shippingWeightKg}
                disabled={readOnly || !weightEditable}
                onChange={(e) =>
                  onChange(patch(value, { shippingWeightKg: e.target.value }))
                }
                placeholder={
                  suggestedWeightKg != null ? String(suggestedWeightKg) : 'e.g. 1.5'
                }
                hint={
                  weightSource
                    ? tr(`${weightSource} from product unit weight × quantity.`, `${weightSource} من وزن وحدة المنتج × الكمية.`)
                    : tr('Actual package weight in kilograms.', 'الوزن الفعلي للطرد بالكيلوغرام.')
                }
              />
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-medium text-text-body">{tr('Volume (m³)', 'الحجم (م³)')}</label>
                {!readOnly && !volumeEditable ? (
                  <button
                    type="button"
                    onClick={() => setVolumeEditable(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-600 hover:text-brand-700"
                    title={tr('Edit volume', 'تعديل الحجم')}
                  >
                    <i className="fa-solid fa-pencil text-[10px]" aria-hidden="true" />{tr('Edit', 'تعديل')}</button>
                ) : null}
              </div>
              <TextField
                value={value.shippingVolumeCbm}
                disabled={readOnly || !volumeEditable}
                onChange={(e) =>
                  onChange(patch(value, { shippingVolumeCbm: e.target.value }))
                }
                placeholder={
                  suggestedVolumeCbm != null ? String(suggestedVolumeCbm) : 'e.g. 0.05'
                }
                hint={
                  volumeSource
                    ? tr(`${volumeSource} from product unit volume × quantity.`, `${volumeSource} من حجم وحدة المنتج × الكمية.`)
                    : tr('Actual packed shipment volume (optional override).', 'الحجم الفعلي للشحنة المعبأة (تجاوز اختياري).')
                }
              />
            </div>
            <SelectField
              label={tr('Delivery type', 'نوع التسليم')}
              value={value.shippingDeliveryType}
              disabled={readOnly}
              onChange={(e) =>
                onChange(
                  patch(value, {
                    shippingDeliveryType: e.target.value as OrderShippingFieldsValue['shippingDeliveryType'],
                    shippingHubId:
                      e.target.value === 'hub' ? value.shippingHubId : '',
                  }),
                )
              }
              options={[
                { value: '', label: '—' },
                { value: 'address', label: tr('Address (door delivery)', 'العنوان (تسليم للباب)') },
                { value: 'hub', label: tr('Hub (customer collects)', 'المركز (يستلم العميل)') },
              ]}
            />
            <SelectField
              label={tr('Pickup type', 'نوع الاستلام من المرسل')}
              value={value.shippingPickupType}
              disabled={readOnly}
              onChange={(e) =>
                onChange(
                  patch(value, {
                    shippingPickupType: e.target.value as OrderShippingFieldsValue['shippingPickupType'],
                  }),
                )
              }
              options={[
                { value: '', label: '—' },
                { value: 'address', label: tr('Address (courier pickup)', 'العنوان (يستلم المندوب)') },
                { value: 'hub', label: tr('Hub (drop at Babel hub)', 'المركز (التسليم في مركز Babel)') },
              ]}
            />
            <SelectField
              label={tr('Payer (دافع الشحن)', 'دافع الشحن')}
              value={resolvePaymentModeFromPayer(value.shippingPayer)}
              disabled={readOnly}
              onChange={(e) => {
                const mode = e.target.value as ShippingPaymentMode;
                const carrier = value.shippingProviderCode || '';
                onChange(
                  patch(value, {
                    shippingPayer: carrier
                      ? mapPayerForCarrier(mode, carrier)
                      : mode === 'RECIPIENT_PAYS'
                        ? 'receiver'
                        : 'sender',
                  }),
                );
              }}
              options={[
                { value: 'EMDAD_PAYS', label: 'Emdad Pays / إمداد تتحمل تكلفة الشحن' },
                { value: 'RECIPIENT_PAYS', label: 'Recipient Pays / المستلم يتحمل تكلفة الشحن' },
              ]}
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-medium text-text-body">{tr('Contents', 'المحتويات')}</label>
              {!readOnly && !contentsEditable ? (
                <button
                  type="button"
                  onClick={() => setContentsEditable(true)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-600 hover:text-brand-700"
                  title={tr('Edit contents', 'تعديل المحتويات')}
                >
                  <i className="fa-solid fa-pencil text-[10px]" aria-hidden="true" />{tr('Edit', 'تعديل')}</button>
              ) : null}
            </div>
            <TextField
              value={value.shippingContents}
              disabled={readOnly || !contentsEditable}
              onChange={(e) =>
                onChange(patch(value, { shippingContents: e.target.value }))
              }
              placeholder={tr('Auto-generated from product names', 'تُولَّد تلقائيًا من أسماء المنتجات')}
              hint={!contentsEditable ? tr('Auto-generated from order products.', 'مولَّدة تلقائيًا من منتجات الطلب.') : undefined}
            />
          </div>

          <ShippingCarrierCards
            providers={listedProviders}
            quotes={quotes}
            errors={rateErrors}
            selectedCarrierId={value.shippingProviderCode}
            selectedServiceId={value.shippingServiceId}
            selectedHubId={value.shippingHubId}
            onSelect={(carrierId, serviceId) => {
              const quote = quotes.find((q) => q.serviceId === serviceId);
              onChange(
                patch(value, {
                  shippingProviderCode: carrierId,
                  shippingServiceId: serviceId ?? '',
                  shippingHubId:
                    quote?.deliveryType === 'hub'
                      ? value.shippingHubId || quote.nearestHubId || ''
                      : '',
                }),
              );
            }}
            onSelectHub={(carrierId, serviceId, hubId) =>
              onChange(
                patch(value, {
                  shippingProviderCode: carrierId,
                  shippingServiceId: serviceId,
                  shippingHubId: hubId,
                }),
              )
            }
            loading={Boolean(ratesReady && ratesQuery.isFetching)}
            providersLoading={providersQuery.isLoading}
            disabled={intentReadOnly || Boolean(ratesReady && ratesQuery.isFetching)}
            emptyHint={emptyHint}
          />
        </>
      ) : null}
    </div>
  );
}
