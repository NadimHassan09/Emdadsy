import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';

import { ShippingApi } from '../../api/shipping';
import {
  mapPayerForCarrier,
  resolvePaymentModeFromPayer,
  type ShippingPaymentMode,
} from '../../lib/shipping-payer';
import { QK } from '../../constants/query-keys';
import {
  applyQuoteCurrency,
  buildClientDestinationKey,
  createClientQuoteFingerprint,
  isClientHubQuoteStale,
  type RateCurrencyFilter,
} from '../../lib/shipping-compare';
import { useDebounced } from '../../lib/useDebounced';
import { CascadingAddressSelector } from '../CascadingAddressSelector';
import { TextField } from '../TextField';
import {
  codCurrencyLockedFor,
  getBabelPackingValidationError,
  hasOverPacking,
  isBabelProvider,
  packingSummary,
  providerSupportedCurrencies,
  resizeCartons,
  toBabelPartsFromCartons,
  totalCartonsVolumeCbm,
  totalCartonsWeightKg,
  type CarrierShippingFormValue,
  type ShippingCurrency,
} from './carrier-shipping-form';
import { PackingSummaryPanel, ShippingCartonEditor } from './ShippingCartonEditor';
import { ShippingCarrierCards } from './ShippingCarrierCards';
import { ResolvedDeliveryLocationPreview } from './ResolvedDeliveryLocationPreview';
import { tr } from '../../lib/ui-text';
import { moneyText } from '../../../../shared/lib/money-text';

type Props = {
  value: CarrierShippingFormValue;
  onChange: (next: CarrierShippingFormValue) => void;
  locked?: boolean;
  disabled?: boolean;
  /** Hide carrier selection (already chosen / locked). */
  hideCarrierSelect?: boolean;
  codAmount?: number | null;
  showTitle?: boolean;
  isArabic?: boolean;
  /**
   * Fires whenever carrier quote refresh state changes.
   * Parents must disable Continue / Save while true.
   */
  onQuotesRefreshingChange?: (refreshing: boolean) => void;
  /** Selected carrier is still available for the latest settled quotes. */
  onSelectedCarrierAvailableChange?: (available: boolean) => void;
};

/** Wait for form edits to settle before address resolve + carrier quotes. */
const SHIPPING_QUOTE_DEBOUNCE_MS = 650;

type ShippingQuoteSnapshot = {
  governorate: string;
  city: string;
  neighborhood: string;
  packageType: CarrierShippingFormValue['packageType'];
  weightKg: number;
  volumeCbm: number;
  deliveryType: CarrierShippingFormValue['deliveryType'];
  pickupType: 'address';
  currency: ShippingCurrency;
  codAmount: number | null;
  parts: Array<{ weight: number }>;
  packingInvalid: boolean;
  hubId: string;
};

type SettledQuoteRequest = ShippingQuoteSnapshot & {
  receiverLat: number;
  receiverLng: number;
};

function stableRateKey(params: Record<string, unknown>): string {
  return JSON.stringify(params);
}

function patch(
  value: CarrierShippingFormValue,
  partial: Partial<CarrierShippingFormValue>,
): CarrierShippingFormValue {
  return { ...value, ...partial };
}

function PillToggle<T extends string>({
  options,
  value,
  onChange,
  disabled,
}: {
  options: Array<{ value: T; label: string; icon?: string }>;
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            disabled={disabled}
            onClick={() => onChange(opt.value)}
            className={[
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors',
              active
                ? 'border-status-info-border bg-status-info-bg text-status-info-fg   '
                : 'border-border-subtle bg-surface-card text-text-body hover:bg-surface-sunken',
              disabled ? 'cursor-not-allowed opacity-60' : '',
            ].join(' ')}
          >
            {opt.icon ? <i className={opt.icon} aria-hidden="true" /> : null}
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Shipping Details for carrier flow: address + cartons + currency + delivery,
 * then carrier cards. Prefill lives in state (defaults always set).
 */
export function CarrierShippingDetailsForm({
  value,
  onChange,
  locked = false,
  disabled = false,
  hideCarrierSelect = false,
  codAmount = null,
  showTitle = true,
  isArabic: isArabicProp,
  onQuotesRefreshingChange,
  onSelectedCarrierAvailableChange,
}: Props) {
  const isArabic = isArabicProp ?? (typeof document !== 'undefined' && document.documentElement.dir === 'rtl');
  const qc = useQueryClient();
  const readOnly = locked || disabled;
  const [rateCurrency, setRateCurrency] = useState<RateCurrencyFilter>('all');
  /** Monotonic id — late responses from superseded requests are discarded. */
  const quoteGenerationRef = useRef(0);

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

  const isBabel = isBabelProvider(value.shippingProviderCode);
  // Owner 2026-12-12: a carrier that accepts one COD currency (Sena: USD) has it locked.
  const lockedCodCurrency = codCurrencyLockedFor(value.shippingProviderCode);
  const partsCount = value.cartons.length;
  const weightKg =
    value.packageType === 'envelope' ? 1 : totalCartonsWeightKg(value.cartons, value.catalog);
  const volumeCbm =
    value.packageType === 'envelope' ? 0 : totalCartonsVolumeCbm(value.cartons);
  const packingRows = packingSummary(value.cartons, value.catalog);
  const babelValidationError = useMemo(
    () => (isBabel && value.packageType === 'box' ? getBabelPackingValidationError(value.cartons, value.catalog, false) : null),
    [isBabel, value.packageType, value.cartons, value.catalog],
  );
  const packingInvalid = hasOverPacking(packingRows) || Boolean(babelValidationError);
  const babelParts = toBabelPartsFromCartons(
    value.cartons,
    value.catalog,
    value.packageType,
  );
  const quoteWeight =
    value.packageType === 'envelope' ? Math.max(weightKg, 1) : Math.max(weightKg, 0.001);

  const liveAddressSnapshot = useMemo(
    () => ({
      governorate: value.city.trim(),
      city: value.district.trim(),
      neighborhood: value.addressLine1.trim(),
    }),
    [value.city, value.district, value.addressLine1],
  );

  const debouncedAddress = useDebounced(liveAddressSnapshot, SHIPPING_QUOTE_DEBOUNCE_MS);
  const addressPending =
    liveAddressSnapshot.governorate !== debouncedAddress.governorate ||
    liveAddressSnapshot.city !== debouncedAddress.city ||
    liveAddressSnapshot.neighborhood !== debouncedAddress.neighborhood;

  const inputsHaveAddress = Boolean(liveAddressSnapshot.governorate && liveAddressSnapshot.city);

  const addressResolveQuery = useQuery({
    queryKey: QK.shipping.resolveAddress({
      governorate: debouncedAddress.governorate,
      city: debouncedAddress.city,
      neighborhood: debouncedAddress.neighborhood,
    }),
    queryFn: ({ signal }) =>
      ShippingApi.resolveAddressFromNames(
        {
          governorate: debouncedAddress.governorate,
          cityRegion: debouncedAddress.city,
          townNeighborhood: debouncedAddress.neighborhood,
        },
        signal,
      ),
    enabled:
      Boolean(debouncedAddress.governorate && debouncedAddress.city) && !addressPending,
    staleTime: 30_000,
    gcTime: 60_000,
  });

  const resolvedLocation = useMemo(() => {
    if (addressPending || addressResolveQuery.isFetching) return null;
    if (addressResolveQuery.data?.found !== true) return null;
    return addressResolveQuery.data;
  }, [addressPending, addressResolveQuery.isFetching, addressResolveQuery.data]);

  const isResolvingLocation =
    inputsHaveAddress && (addressPending || addressResolveQuery.isFetching);

  const locationResolveError =
    inputsHaveAddress &&
    !isResolvingLocation &&
    addressResolveQuery.isSuccess &&
    addressResolveQuery.data?.found === false
      ? addressResolveQuery.data.message
      : null;

  const settledQuoteRequest = useMemo<SettledQuoteRequest | null>(() => {
    if (addressPending || !resolvedLocation || packingInvalid) return null;
    if (
      !debouncedAddress.governorate ||
      !debouncedAddress.city ||
      !value.packageType ||
      !value.deliveryType ||
      !Number.isFinite(quoteWeight) ||
      quoteWeight <= 0
    ) {
      return null;
    }
    return {
      governorate: debouncedAddress.governorate,
      city: debouncedAddress.city,
      neighborhood: debouncedAddress.neighborhood,
      packageType: value.packageType,
      weightKg: quoteWeight,
      volumeCbm,
      deliveryType: value.deliveryType,
      pickupType: 'address',
      currency: value.collectionCurrency || value.currency,
      codAmount,
      parts: babelParts,
      packingInvalid,
      hubId: value.deliveryType === 'hub' ? value.shippingHubId.trim() : '',
      receiverLat: resolvedLocation.lat,
      receiverLng: resolvedLocation.lng,
    };
  }, [
    addressPending,
    resolvedLocation,
    packingInvalid,
    debouncedAddress,
    value.packageType,
    value.deliveryType,
    value.shippingHubId,
    value.currency,
    value.collectionCurrency,
    quoteWeight,
    volumeCbm,
    codAmount,
    babelParts,
  ]);

  const settledQuoteKey = settledQuoteRequest
    ? stableRateKey(settledQuoteRequest as unknown as Record<string, unknown>)
    : null;

  // Increment the generation counter whenever the settled quote request changes.
  // The queryFn checks this to discard superseded responses without cancelling the query.
  useEffect(() => {
    if (!settledQuoteKey) return;
    quoteGenerationRef.current += 1;
  }, [settledQuoteKey]);

  const ratesQuery = useQuery({
    queryKey: settledQuoteRequest
      ? QK.shipping.rates(settledQuoteRequest as unknown as Record<string, unknown>)
      : ['shipping', 'rates', 'idle'],
    queryFn: async ({ signal }) => {
      if (!settledQuoteRequest) {
        throw new DOMException(tr('Quote inputs not ready', 'مدخلات التسعير غير جاهزة'), 'AbortError');
      }
      const generation = quoteGenerationRef.current;
      const result = await ShippingApi.quoteRates(
        {
          packageType: settledQuoteRequest.packageType,
          weightKg: settledQuoteRequest.weightKg,
          deliveryType: settledQuoteRequest.deliveryType,
          pickupType: settledQuoteRequest.pickupType,
          volumeCbm: settledQuoteRequest.volumeCbm,
          governorate: settledQuoteRequest.governorate,
          city: settledQuoteRequest.city,
          neighborhood: settledQuoteRequest.neighborhood,
          receiverLat: settledQuoteRequest.receiverLat,
          receiverLng: settledQuoteRequest.receiverLng,
          parts: settledQuoteRequest.parts,
          ...(settledQuoteRequest.codAmount != null &&
          Number.isFinite(settledQuoteRequest.codAmount)
            ? {
                codAmount: settledQuoteRequest.codAmount,
                // Collection currency decides which carriers can actually take this COD.
                currency: settledQuoteRequest.currency,
                collectionMode: 'explicit' as const,
              }
            : {}),
          ...(settledQuoteRequest.hubId ? { hubId: settledQuoteRequest.hubId } : {}),
        },
        signal,
      );
      if (signal.aborted || generation !== quoteGenerationRef.current) {
        throw new DOMException('Quote request superseded', 'AbortError');
      }
      return result;
    },
    enabled: Boolean(settledQuoteRequest) && !hideCarrierSelect,
    staleTime: 0,
    gcTime: 30_000,
    retry: (failureCount, error) => {
      if (error instanceof DOMException && error.name === 'AbortError') return false;
      return failureCount < 1;
    },
  });

  const inputsReady =
    inputsHaveAddress &&
    Boolean(settledQuoteRequest) &&
    Number.isFinite(quoteWeight) &&
    quoteWeight > 0 &&
    Boolean(value.packageType) &&
    Boolean(value.deliveryType) &&
    !packingInvalid;

  const isRefreshingCarrierQuotes =
    !hideCarrierSelect &&
    inputsHaveAddress &&
    (addressPending ||
      isResolvingLocation ||
      (inputsReady && (ratesQuery.isFetching || ratesQuery.isPending)));

  const quotes = applyQuoteCurrency(
    isRefreshingCarrierQuotes || !ratesQuery.isSuccess ? [] : (ratesQuery.data?.quotes ?? []),
    rateCurrency,
  );
  const rateErrors =
    isRefreshingCarrierQuotes || !ratesQuery.isSuccess ? [] : (ratesQuery.data?.errors ?? []);

  const selectedQuote =
    quotes.find((q) => q.serviceId === value.shippingServiceId) ??
    quotes.find((q) => q.carrierId === value.shippingProviderCode);
  const hubRequired =
    selectedQuote?.deliveryType === 'hub' && (selectedQuote.hubs?.length ?? 0) > 0;
  const hubReady = !hubRequired || Boolean(value.shippingHubId.trim());

  const hubQuoteStale = isClientHubQuoteStale({
    deliveryType: value.deliveryType,
    selectedHubId: value.shippingHubId,
    fingerprintHubId: value.quoteFingerprint?.hubId,
  });

  const selectedAvailable = Boolean(
    value.shippingProviderCode &&
      quotes.some((q) => q.carrierId === value.shippingProviderCode && q.available !== false) &&
      hubReady &&
      !hubQuoteStale &&
      !ratesQuery.isError,
  );

  useEffect(() => {
    onQuotesRefreshingChange?.(isRefreshingCarrierQuotes);
  }, [isRefreshingCarrierQuotes, onQuotesRefreshingChange]);

  useEffect(() => {
    onSelectedCarrierAvailableChange?.(selectedAvailable);
  }, [selectedAvailable, onSelectedCarrierAvailableChange]);

  useEffect(() => {
    if (readOnly || hideCarrierSelect) return;
    if (!value.shippingProviderCode) return;
    const stillConnected = connectedProviders.some((p) => p.code === value.shippingProviderCode);
    if (!stillConnected) {
      onChange(patch(value, { shippingProviderCode: '' }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectedProviders, value.shippingProviderCode, readOnly, hideCarrierSelect]);

  useEffect(() => {
    if (isRefreshingCarrierQuotes || !selectedQuote) return;
    const fp = createClientQuoteFingerprint({
      providerCode: selectedQuote.carrierId,
      serviceId: selectedQuote.serviceId,
      currency: selectedQuote.currency,
      amount: selectedQuote.price,
      deliveryType: selectedQuote.deliveryType || value.deliveryType,
      packageType: value.packageType,
      weightKg: quoteWeight,
      destinationKey: buildClientDestinationKey({
        governorate: value.city,
        city: value.district,
        neighborhood: value.addressLine1,
      }),
      partsKey: babelParts.map((p) => String(p.weight)).join(','),
      hubId: value.deliveryType === 'hub' ? value.shippingHubId : '',
    });
    const prev = value.quoteFingerprint;
    if (
      prev &&
      prev.serviceId === fp.serviceId &&
      prev.amount === fp.amount &&
      prev.currency === fp.currency &&
      (prev.hubId || '') === (fp.hubId || '') &&
      prev.deliveryType === fp.deliveryType
    ) {
      return;
    }
    onChange(patch(value, { quoteFingerprint: fp }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isRefreshingCarrierQuotes,
    selectedQuote,
    value.shippingHubId,
    value.deliveryType,
    quoteWeight,
  ]);

  useEffect(() => {
    if (readOnly || hideCarrierSelect) return;
    if (value.deliveryType !== 'hub' || value.shippingHubId.trim()) return;
    const quote =
      quotes.find((q) => q.serviceId === value.shippingServiceId) ??
      quotes.find((q) => q.carrierId === value.shippingProviderCode);
    if (quote?.nearestHubDetermined && quote.nearestHubId) {
      onChange(patch(value, { shippingHubId: quote.nearestHubId }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotes, value.shippingServiceId, value.deliveryType, value.shippingHubId, readOnly, hideCarrierSelect]);

  const handleSelectCarrier = (carrierId: string, serviceId?: string) => {
    if (isRefreshingCarrierQuotes) return;
    const quote = quotes.find((q) => q.serviceId === serviceId);
    const nextHub =
      quote?.deliveryType === 'hub'
        ? value.shippingHubId || quote.nearestHubId || ''
        : '';
    const currentMode = resolvePaymentModeFromPayer(value.shippingPayer);
    const nextPayer = carrierId ? mapPayerForCarrier(currentMode, carrierId) : value.shippingPayer;
    onChange(
      patch(value, {
        shippingProviderCode: carrierId,
        shippingServiceId: serviceId ?? '',
        shippingHubId: nextHub,
        shippingPayer: nextPayer,
        ...(quote?.deliveryType === 'hub' && nextHub !== (value.quoteFingerprint?.hubId || '')
          ? { quoteFingerprint: null }
          : {}),
      }),
    );
  };

  const handleSelectHub = (carrierId: string, serviceId: string, hubId: string) => {
    if (isRefreshingCarrierQuotes) return;
    const currentMode = resolvePaymentModeFromPayer(value.shippingPayer);
    const nextPayer = carrierId ? mapPayerForCarrier(currentMode, carrierId) : value.shippingPayer;
    onChange(
      patch(value, {
        shippingProviderCode: carrierId,
        shippingServiceId: serviceId,
        shippingHubId: hubId,
        shippingPayer: nextPayer,
        quoteFingerprint: null,
      }),
    );
    qc.invalidateQueries({ queryKey: ['shipping', 'rates'] });
  };

  const handleRefreshHubQuote = () => {
    qc.invalidateQueries({ queryKey: ['shipping', 'rates'] });
    void ratesQuery.refetch();
  };

  let emptyHint: string | null = null;
  if (!isRefreshingCarrierQuotes) {
    if (!inputsHaveAddress) {
      emptyHint = tr('Complete Governorate and City/Region to calculate carrier rates.', 'أكمل المحافظة والمدينة/المنطقة لحساب أسعار الناقلين.');
    } else if (packingInvalid) {
      emptyHint = tr('Fix over-packed quantities before requesting carrier rates.', 'صحّح الكميات الزائدة قبل طلب أسعار الشحن.');
    } else if (!resolvedLocation) {
      emptyHint = tr('Resolving delivery pin from address…', 'جارٍ تحديد دبوس التسليم من العنوان…');
    } else if (!(weightKg > 0) && value.packageType !== 'envelope') {
      emptyHint = tr('Assign products to packages so total weight can be calculated.', 'وزّع المنتجات على الطرود ليُحسب الوزن الإجمالي.');
    } else if (ratesQuery.isError) {
      emptyHint =
        ratesQuery.error instanceof Error
          ? ratesQuery.error.message
          : tr('Carrier quote failed. Confirm the destination and retry before sending.', 'فشل تسعير الناقل. أكد الوجهة وأعد المحاولة قبل الإرسال.');
    }
  }

  const mapLat = resolvedLocation?.lat ?? null;
  const mapLng = resolvedLocation?.lng ?? null;

  return (
    <div className="space-y-5">
      {showTitle ? (
        <div>
          <div className="text-sm font-semibold text-text-strong">{tr('Shipping Details', 'تفاصيل الشحن')}</div>
          <p className="mt-1 text-xs text-text-muted">{tr('Prefilled from the OMS / outbound order. Edit before choosing a carrier.', 'معبأة مسبقًا من طلب OMS / الصادر. عدّلها قبل اختيار الناقل.')}</p>
        </div>
      ) : null}

      <section className="space-y-3 rounded-xl border border-border-subtle bg-surface-card p-4">
        <div className="text-[11px] font-bold uppercase tracking-[0.1em] text-brand-600 dark:text-brand-400">{tr('Shipping address', 'عنوان الشحن')}</div>
        <CascadingAddressSelector
          value={{
            city: value.city,
            district: value.district,
            addressLine1: value.addressLine1,
          }}
          onChange={(next) =>
            onChange(
              patch(value, {
                city: next.city,
                district: next.district,
                addressLine1: next.addressLine1,
              }),
            )
          }
          disabled={readOnly}
          cityRequired
          districtRequired
          addressLine1Required
        />
        <div>
          <TextField
            label={tr('Street / Detailed Address (optional)', 'الشارع / العنوان التفصيلي (اختياري)')}
            value={value.addressLine2}
            onChange={(e) => onChange(patch(value, { addressLine2: e.target.value }))}
            disabled={readOnly}
            placeholder={tr('Street, building, floor…', 'الشارع، المبنى، الطابق…')}
          />
          <p className="mt-1 text-xs text-text-muted">
            Add it if you have it / أضفه إن توفر — الشارع، البناء، الطابق
          </p>
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-border-subtle bg-surface-card p-4">
        <div className="text-[11px] font-bold uppercase tracking-[0.1em] text-brand-600 dark:text-brand-400">{tr('Delivery location', 'موقع التسليم')}</div>
        <ResolvedDeliveryLocationPreview
          lat={mapLat}
          lng={mapLng}
          loading={isResolvingLocation}
          error={locationResolveError}
          resolveSource={resolvedLocation?.source ?? null}
          resolvedLabel={resolvedLocation?.resolvedLabel ?? ''}
        />
      </section>

      <section className="space-y-4 rounded-xl border border-border-subtle bg-surface-card p-4">
        <div className="text-[11px] font-bold uppercase tracking-[0.1em] text-brand-600 dark:text-brand-400">{tr('Shipment information', 'معلومات الشحنة')}</div>

        <div>
          <div className="mb-1.5 text-xs font-medium text-text-muted">{tr('Shipment type', 'نوع الشحنة')}</div>
          <PillToggle
            disabled={readOnly}
            value={value.packageType}
            onChange={(packageType) => onChange(patch(value, { packageType }))}
            options={[
              { value: 'box', label: 'Parcel (طرد)' },
              { value: 'envelope', label: 'Envelope (ظرف)' },
            ]}
          />
        </div>

        {value.packageType === 'box' ? (
          <>
            {isBabel ? (
              <div className="rounded-xl border border-status-info-border bg-status-info-bg p-3 space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-bold text-status-info-fg ">
                  <i className="fa-solid fa-boxes-stacked text-status-info-fg" />
                  <span>توزيع الطرود لشحنة بابل إكسبريس (Babel Multi-Package Breakdown)</span>
                </div>
                <p className="text-xs text-status-info-fg ">
                  شركة بابل تدعم تقسيم الطلب على عدة طرود وتصدر بوليصة شحن وباركود منفصل لكل طرد. يرجى تحديد عدد الطرود وتوزيع كميات المنتجات عليها بالكامل.
                </p>
                {babelValidationError ? (
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-status-warning-fg bg-amber-500/15 p-2 rounded-lg border border-status-warning-border">
                    <i className="fa-solid fa-triangle-exclamation text-status-warning-fg" />
                    <span>{babelValidationError}</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-status-success-fg bg-brand-500/15 p-2 rounded-lg border border-brand-500/30">
                    <i className="fa-solid fa-circle-check text-status-success-fg" />
                    <span>تم توزيع كافة المنتجات على {partsCount} طرد بنجاح.</span>
                  </div>
                )}
              </div>
            ) : null}

            <TextField
              label={tr('Number of packages / عدد الطرود', 'عدد الطرود')}
              type="number"
              min={1}
              max={50}
              step={1}
              value={value.packageCount}
              disabled={readOnly}
              onChange={(e) => {
                const n = Math.max(1, Math.min(50, Math.floor(Number(e.target.value)) || 1));
                onChange(
                  patch(value, {
                    packageCount: String(n),
                    cartons: resizeCartons(value.cartons, n, value.catalog),
                  }),
                );
              }}
            />
            <p className="text-[11px] text-text-faint">{tr('Physical cartons the carrier will receive (not product quantity).', 'الكراتين الفعلية التي سيستلمها الناقل (وليست كمية المنتجات).')}</p>

            <PackingSummaryPanel rows={packingRows} />

            <ShippingCartonEditor
              cartons={value.cartons}
              catalog={value.catalog}
              readOnly={readOnly}
              onChange={(cartons) => onChange(patch(value, { cartons }))}
            />

            <div>
              <div className="text-xs font-medium text-text-muted">{tr('Total shipment weight', 'الوزن الإجمالي للشحنة')}</div>
              <div className="mt-1 text-sm font-semibold tabular-nums text-text-strong">
                {weightKg}{tr(' kg', ' كغ')}</div>
              <p className="mt-0.5 text-[11px] text-text-faint">{tr('Sum of calculated carton weights (', 'مجموع أوزان الكراتين المحسوبة (')}{partsCount}{tr(' package', ' طرد')}{partsCount === 1 ? '' : 's'}).
              </p>
            </div>
          </>
        ) : (
          <p className="text-sm text-text-muted">{tr('Envelope shipments use a single 1 kg part; package breakdown is not required.', 'شحنات المغلف تستخدم جزءًا واحدًا بوزن 1 كغ؛ لا يلزم تفصيل الطرود.')}</p>
        )}

        {value.codFixed ? (
          <div data-testid="cod-to-collect">
            <div className="text-xs font-medium text-text-muted">{tr('COD to collect', 'مبلغ التحصيل')}</div>
            <div className="mt-1 text-sm font-semibold tabular-nums text-text-strong">
              {codAmount ? <bdi>{moneyText(codAmount, value.currency, isArabic ? 'ar' : 'en')}</bdi> : tr('Nothing to collect', 'لا يوجد مبلغ للتحصيل')}
            </div>
            {codAmount ? (
              <p className="mt-0.5 text-[11px] text-text-faint">
                {tr('Sent to the carrier exactly as it is.', 'يُرسل إلى الناقل كما هو.')}
              </p>
            ) : null}
          </div>
        ) : (
        <div data-testid="cod-currency-choice">
          <div className="mb-1.5 text-xs font-medium text-text-muted">
            COD currency / عملة التحصيل
          </div>
          <PillToggle<ShippingCurrency>
            disabled={readOnly || lockedCodCurrency != null}
            value={lockedCodCurrency ?? (value.collectionCurrency || value.currency)}
            onChange={(collectionCurrency) => onChange(patch(value, { collectionCurrency }))}
            options={[
              { value: 'USD', label: 'USD' },
              { value: 'SYP', label: isArabic ? 'ل.س' : 'SYP' },
            ]}
          />
          <p className="mt-1 text-[11px] text-text-faint">
            {lockedCodCurrency
              ? tr(
                  `This carrier collects COD only in ${lockedCodCurrency}. The COD is sent as it is, with no conversion.`,
                  `الناقل هذه تحصّل فقط بـ ${lockedCodCurrency}. يُرسل مبلغ التحصيل كما هو دون تحويل.`,
                )
              : tr('Collection currency for the carrier. Changing it converts the amount with the USD/SYP rate and leaves the original order value unchanged.', 'عملة التحصيل للناقل. تغييرها يحوّل المبلغ بسعر USD/SYP ويُبقي قيمة الطلب الأصلية دون تغيير.')}
          </p>
        </div>
        )}

        <div>
          <div className="mb-1.5 text-xs font-medium text-text-muted">{tr('Delivery type', 'نوع التسليم')}</div>
          <PillToggle
            disabled={readOnly}
            value={value.deliveryType}
            onChange={(deliveryType) =>
              onChange(
                patch(value, {
                  deliveryType,
                  shippingHubId: deliveryType === 'hub' ? value.shippingHubId : '',
                }),
              )
            }
            options={[
              {
                value: 'address',
                label: tr('Home delivery', 'تسليم إلى المنزل'),
                icon: 'fa-solid fa-house text-[10px]',
              },
              {
                value: 'hub',
                label: tr('Branch delivery', 'تسليم إلى الفرع'),
                icon: 'fa-solid fa-building text-[10px]',
              },
            ]}
          />
        </div>

        <div>
          <div className="mb-1.5 text-xs font-medium text-text-muted">
            {isArabic ? 'دافع أجور الشحن' : 'Shipping Payer'}
          </div>
          <PillToggle<ShippingPaymentMode>
            disabled={readOnly}
            value={resolvePaymentModeFromPayer(value.shippingPayer)}
            onChange={(mode) => {
              const carrier = value.shippingProviderCode.trim();
              const nextPayer = carrier
                ? mapPayerForCarrier(mode, carrier)
                : mode === 'RECIPIENT_PAYS'
                  ? 'receiver'
                  : 'sender';
              onChange(patch(value, { shippingPayer: nextPayer }));
            }}
            options={[
              {
                value: 'EMDAD_PAYS',
                label: isArabic ? 'إمداد تتحمل تكلفة الشحن (افتراضي)' : 'Emdad Pays (Default)',
              },
              {
                value: 'RECIPIENT_PAYS',
                label: isArabic ? 'المستلم يتحمل تكلفة الشحن' : 'Recipient Pays',
              },
            ]}
          />
          <p className="mt-1 text-[11px] text-text-faint">
            {isArabic
              ? 'إمداد تسدد أجور الشحن لشركة النقل وتفوتر المتجر؛ لا يُطلب من المستلم دفع أجور شحن.'
              : 'Emdad settles shipping charges with the carrier; client is billed separately; recipient pays 0 shipping.'}
          </p>
        </div>
      </section>

      {!hideCarrierSelect ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-text-muted">Rate currency / عملة السعر</span>
            {(
              [
                { value: 'all', label: 'All' },
                { value: 'USD', label: 'USD' },
                { value: 'SYP', label: isArabic ? 'ل.س' : 'SYP' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                disabled={readOnly}
                onClick={() => setRateCurrency(opt.value)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                  rateCurrency === opt.value
                    ? 'border-brand-500 bg-status-success-bg text-status-success-fg'
                    : 'border-border-subtle text-text-muted'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

        {hubQuoteStale ? (
          <div className="mb-4 rounded-xl border border-status-warning-border bg-status-warning-bg p-3 text-xs text-status-warning-fg flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <i className={`fa-solid fa-arrows-rotate text-status-warning-fg ${ratesQuery.isFetching ? 'fa-spin' : ''}`} />
              <span>
                {isArabic
                  ? 'تم تغيير فرع التسليم — يرجى تحديث سعر الشحن وتأكيده قبل إرسال الشحنة.'
                  : 'Delivery hub selection changed. Refresh the quote and confirm the new rate before sending.'}
              </span>
            </div>
            <button
              type="button"
              disabled={ratesQuery.isFetching}
              onClick={handleRefreshHubQuote}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-amber-700 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <i className={`fa-solid fa-rotate text-[11px] ${ratesQuery.isFetching ? 'fa-spin' : ''}`} />
              <span>{isArabic ? 'تحديث وتأكيد السعر' : 'Refresh & Confirm Rate'}</span>
            </button>
          </div>
        ) : null}

        <ShippingCarrierCards
          providers={listedProviders}
          quotes={quotes}
          errors={rateErrors}
          selectedCarrierId={value.shippingProviderCode}
          selectedServiceId={value.shippingServiceId}
          selectedHubId={value.shippingHubId}
          onSelect={handleSelectCarrier}
          onSelectHub={handleSelectHub}
          loading={isRefreshingCarrierQuotes}
          disabled={readOnly || isRefreshingCarrierQuotes}
          emptyHint={emptyHint}
          providersLoading={providersQuery.isLoading}
          preferredCurrency={value.currency}
          getSupportedCurrencies={providerSupportedCurrencies}
          quotedAtMs={ratesQuery.isSuccess ? ratesQuery.dataUpdatedAt : undefined}
          onRefresh={readOnly ? undefined : () => { void ratesQuery.refetch(); }}
        />
        </div>
      ) : null}
    </div>
  );
}
