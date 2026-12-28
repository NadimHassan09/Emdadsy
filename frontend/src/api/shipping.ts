import { api } from './client';

export type ShippingMethod = 'manual' | 'carrier';
export type ShippingPackageType = 'box' | 'envelope';
export type ShippingDeliveryType = 'address' | 'hub';
export type ShippingPickupType = 'address' | 'hub';
export type ShippingPayer = 'sender' | 'receiver' | 'reseller';
export type CarrierShipmentStatus = 'pending' | 'created' | 'failed';

export type CarrierFilterOption = {
  value: string;
  label: string;
  labelAr: string;
  indent?: boolean;
};

export type ShippingProviderAdminView = {
  code: string;
  name: string;
  enabled: boolean;
  status: 'disconnected' | 'connected';
  connected: boolean;
  usernameMasked: string | null;
  connectedBy: { id: string; email: string; fullName: string } | null;
  lastTestedAt: string | null;
  lastTestStatus: string | null;
  lastErrorSafe: string | null;
  webhookRegistered: boolean;
  supportsWebhooks: boolean;
  /** M1-01b (FIN-0220): off = this carrier's webhooks are stored, never applied. */
  webhooksEnabled?: boolean;
  /** D-168: may this carrier collect a COD in lira? */
  liraCodAllowed?: boolean;
};

export type RegisterShippingWebhookResult = {
  ok: boolean;
  webhookId?: string;
  secretSaved?: boolean;
  secretPrefix?: string | null;
  testPing?: { ok: boolean; message?: string };
  message?: string;
};

export type ConnectShippingProviderInput = {
  username: string;
  password?: string;
  webhookSecret?: string;
};

export type ShippingOriginAddress = {
  contactName: string;
  phone: string;
  city: string;
  district: string | null;
  street: string;
  lat: number | null;
  lng: number | null;
  updatedAt: string;
};

export type ShippingOriginAddressInput = {
  contactName: string;
  phone: string;
  city: string;
  district?: string;
  street: string;
  lat?: number;
  lng?: number;
};

export type ShippingProviderTestResult = {
  ok: boolean;
  message?: string;
};

export type ShippingDestinationArea = {
  governorate?: string;
  city?: string;
  neighborhood?: string;
};

export type ShippingAreaBoundary = {
  found?: boolean;
  query?: string;
  displayName?: string;
  geometry: { type: string; coordinates: unknown } | null;
  bbox?: { south: number; north: number; west: number; east: number } | null;
  source?: 'nominatim' | null;
};

export type BabelGeoCity = { id: number; name: string; syncedAt?: string };
export type BabelGeoArea = { id: number; cityId: number; name: string; syncedAt?: string };
export type BabelGeoNeighbourhood = {
  id: number;
  areaId: number;
  name: string;
  syncedAt?: string;
};

export type ShippingRatePrice = {
  price: number;
  currency: string;
};

export type ShippingRateQuote = {
  carrierId: string;
  carrierName: string;
  serviceId: string;
  serviceName: string;
  available: boolean;
  unavailableReason?: string;
  price: number;
  currency: string;
  /** Pound unit the carrier itself uses for SYP amounts; null when not confirmed. */
  sypUnit?: 'new' | 'old' | null;
  /**
   * When the provider API returns multiple currencies, list them here.
   * UI shows USD first, then SYP. If omitted, `price` + `currency` are used.
   */
  prices?: ShippingRatePrice[];
  estimatedDeliveryMin?: number;
  estimatedDeliveryMax?: number;
  deliveryType?: string;
  restrictions?: string[];
  providerName?: string;
  logoUrl?: string;
  hubs?: Array<{ id: string; name: string; nearest?: boolean }>;
  nearestHubId?: string | null;
  nearestHubDetermined?: boolean;
  /** Verified COD currencies for this service. Empty means unknown, not both. */
  supportedCodCurrencies?: string[];
  isCheapest?: boolean;
  isFastest?: boolean;
  isRecommended?: boolean;
};

export type ShippingRateError = {
  carrierId: string;
  carrierName: string;
  message: string;
};

export type QuoteShippingRatesInput = {
  receiverLat?: number;
  receiverLng?: number;
  neighbourhoodId?: number | null;
  packageType: ShippingPackageType;
  weightKg: number;
  deliveryType: ShippingDeliveryType;
  pickupType?: ShippingPickupType;
  volumeCbm?: number | null;
  codAmount?: number | null;
  governorate?: string;
  city?: string;
  neighborhood?: string;
  /** One entry per carton — Babel part weight (kg). */
  parts?: Array<{ weight: number }>;
  /** Bulk shipping-details: address + hub in one response. */
  includeAllDeliveryTypes?: boolean;
  /** Quote a single provider (progress / isolation). */
  providerCode?: string;
  /** Collection currency used for availability. Separate from the shipping-fee currency. */
  currency?: string;
  /** Shipping-fee currency preference. Does not change COD capability. */
  rateCurrency?: string;
  /** all preserves the order currency when supported. explicit never substitutes. */
  collectionMode?: 'all' | 'explicit';
  /** Shipping-fee payer. Changing it must refetch availability. */
  payer?: ShippingPayer;
  /** Provider hub/branch id when requoting a Hub Delivery selection. */
  hubId?: string;
};

export type QuoteShippingRatesResult = {
  inSelectedArea: boolean | null;
  quotes: ShippingRateQuote[];
  errors: ShippingRateError[];
};

export type CarrierShipment = {
  id: string;
  outboundOrderId: string;
  providerId: string;
  providerCode: string;
  externalAwb: string | null;
  trackingNumber: string | null;
  status: CarrierShipmentStatus;
  shippingCost?: string | number | null;
  currency?: string | null;
  lastErrorSafe: string | null;
  supersededAt?: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Shared shipping config payload for OMS / Outbound create & update. */
export type ShippingConfigPayload = {
  shippingMethod?: ShippingMethod;
  shippingProviderCode?: string | null;
  shippingServiceId?: string | null;
  shippingHubId?: string | null;
  shippingReceiverLat?: number | null;
  shippingReceiverLng?: number | null;
  shippingPackageType?: ShippingPackageType | null;
  shippingContents?: string | null;
  shippingDeliveryType?: ShippingDeliveryType | null;
  shippingPickupType?: ShippingPickupType | null;
  shippingPayer?: ShippingPayer | null;
  shippingWeightKg?: number | null;
  shippingVolumeCbm?: number | null;
  shippingPackages?: Array<{
    lines: Array<{ productId: string; quantity: number }>;
    lengthCm: number;
    widthCm: number;
    heightCm: number;
  }> | null;
  shippingQuotedPrice?: number | null;
  shippingQuotedCurrency?: string | null;
  shippingPhoneCountry?: string | null;
  babelNeighbourhoodId?: number | null;
};

/** Form-friendly shipping field state (string inputs). */
export type OrderShippingFieldsValue = {
  shippingMethod: ShippingMethod;
  shippingProviderCode: string;
  shippingServiceId: string;
  shippingHubId: string;
  shippingReceiverLat: string;
  shippingReceiverLng: string;
  shippingPackageType: ShippingPackageType | '';
  shippingContents: string;
  shippingDeliveryType: ShippingDeliveryType | '';
  shippingPickupType: ShippingPickupType | '';
  shippingPayer: ShippingPayer | '';
  shippingWeightKg: string;
  shippingVolumeCbm: string;
  shippingPhoneCountry: string;
  babelNeighbourhoodId: string;
};

export function emptyOrderShippingFields(): OrderShippingFieldsValue {
  return {
    shippingMethod: 'manual',
    shippingProviderCode: '',
    shippingServiceId: '',
    shippingHubId: '',
    shippingReceiverLat: '',
    shippingReceiverLng: '',
    shippingPackageType: '',
    shippingContents: '',
    shippingDeliveryType: '',
    shippingPickupType: '',
    shippingPayer: 'sender',
    shippingWeightKg: '',
    shippingVolumeCbm: '',
    shippingPhoneCountry: '',
    babelNeighbourhoodId: '',
  };
}

function numOrEmpty(v: string | number | null | undefined): string {
  if (v == null || v === '') return '';
  return String(v);
}

export function orderShippingFieldsFromApi(
  src: Partial<ShippingConfigPayload> | null | undefined,
): OrderShippingFieldsValue {
  const base = emptyOrderShippingFields();
  if (!src) return base;
  return {
    shippingMethod: src.shippingMethod === 'carrier' ? 'carrier' : 'manual',
    shippingProviderCode: src.shippingProviderCode?.trim() ?? '',
    shippingServiceId: src.shippingServiceId?.trim() ?? '',
    shippingHubId: src.shippingHubId?.trim() ?? '',
    shippingReceiverLat: numOrEmpty(src.shippingReceiverLat),
    shippingReceiverLng: numOrEmpty(src.shippingReceiverLng),
    shippingPackageType: (src.shippingPackageType as ShippingPackageType | null) ?? '',
    shippingContents: src.shippingContents?.trim() ?? '',
    shippingDeliveryType: (src.shippingDeliveryType as ShippingDeliveryType | null) ?? '',
    shippingPickupType: (src.shippingPickupType as ShippingPickupType | null) ?? '',
    shippingPayer: (src.shippingPayer as ShippingPayer | null) || 'sender',
    shippingWeightKg: numOrEmpty(src.shippingWeightKg),
    shippingVolumeCbm: numOrEmpty(src.shippingVolumeCbm),
    shippingPhoneCountry: src.shippingPhoneCountry?.trim() ?? '',
    babelNeighbourhoodId: numOrEmpty(src.babelNeighbourhoodId),
  };
}

function parseOptionalNumber(raw: string): number | null | undefined {
  const t = raw.trim();
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n)) return undefined;
  return n;
}

/** Build API payload. Manual method clears carrier-only fields. */
export function orderShippingFieldsToPayload(
  value: OrderShippingFieldsValue,
): ShippingConfigPayload {
  if (value.shippingMethod !== 'carrier') {
    return { shippingMethod: 'manual' };
  }
  return {
    shippingMethod: 'carrier',
    shippingProviderCode: value.shippingProviderCode.trim() || null,
    shippingServiceId: value.shippingServiceId?.trim() || null,
    shippingHubId:
      value.shippingDeliveryType === 'hub' ? value.shippingHubId?.trim() || null : null,
    shippingReceiverLat: parseOptionalNumber(value.shippingReceiverLat) ?? null,
    shippingReceiverLng: parseOptionalNumber(value.shippingReceiverLng) ?? null,
    shippingPackageType: value.shippingPackageType || null,
    shippingContents: value.shippingContents.trim() || null,
    shippingDeliveryType: value.shippingDeliveryType || null,
    shippingPickupType: value.shippingPickupType || null,
    shippingPayer: value.shippingPayer || null,
    shippingWeightKg: parseOptionalNumber(value.shippingWeightKg) ?? null,
    shippingVolumeCbm: parseOptionalNumber(value.shippingVolumeCbm) ?? null,
    shippingPhoneCountry: value.shippingPhoneCountry.trim() || null,
    babelNeighbourhoodId: parseOptionalNumber(value.babelNeighbourhoodId) ?? null,
  };
}

/** Intent-only payload for OMS / early outbound (method + provider). */
export function orderShippingIntentToPayload(
  value: Pick<OrderShippingFieldsValue, 'shippingMethod' | 'shippingProviderCode'> & {
    shippingServiceId?: string | null;
  },
): ShippingConfigPayload {
  if (value.shippingMethod !== 'carrier') {
    return { shippingMethod: 'manual' };
  }
  return {
    shippingMethod: 'carrier',
    shippingProviderCode: value.shippingProviderCode.trim() || null,
    shippingServiceId: value.shippingServiceId?.trim() || null,
  };
}

/** Full details payload for Shipping Details Save, including method/provider. */
export function orderShippingDetailsToPayload(
  value: OrderShippingFieldsValue,
): ShippingConfigPayload {
  return {
    shippingMethod: value.shippingMethod,
    shippingProviderCode:
      value.shippingMethod === 'carrier' ? value.shippingProviderCode.trim() || null : null,
    shippingServiceId:
      value.shippingMethod === 'carrier' ? value.shippingServiceId?.trim() || null : null,
    shippingHubId:
      value.shippingMethod === 'carrier' && value.shippingDeliveryType === 'hub'
        ? value.shippingHubId?.trim() || null
        : null,
    shippingReceiverLat: parseOptionalNumber(value.shippingReceiverLat) ?? null,
    shippingReceiverLng: parseOptionalNumber(value.shippingReceiverLng) ?? null,
    shippingPackageType: value.shippingPackageType || null,
    shippingContents: value.shippingContents.trim() || null,
    shippingDeliveryType: value.shippingDeliveryType || null,
    shippingPickupType: value.shippingPickupType || null,
    shippingPayer: value.shippingPayer || null,
    shippingWeightKg: parseOptionalNumber(value.shippingWeightKg) ?? null,
    shippingVolumeCbm: parseOptionalNumber(value.shippingVolumeCbm) ?? null,
    shippingPhoneCountry: value.shippingPhoneCountry.trim() || null,
    babelNeighbourhoodId: parseOptionalNumber(value.babelNeighbourhoodId) ?? null,
  };
}

/** Authoritative order weight: Σ(unitWeight × quantity). */
export function calculateOrderWeight(
  lines: Array<{ productId: string; requestedQuantity: string | number }>,
  weightByProductId: Map<string, number | string | null | undefined> | Iterable<{
    id: string;
    weightKg?: number | string | null;
  }>,
): number | null {
  return computeSuggestedWeightKg(lines, weightByProductId);
}

/** Sum product.weightKg × qty; null if no usable weights. */
export function computeSuggestedWeightKg(
  lines: Array<{ productId: string; requestedQuantity: string | number }>,
  weightByProductId: Map<string, number | string | null | undefined> | Iterable<{
    id: string;
    weightKg?: number | string | null;
  }>,
): number | null {
  const map =
    weightByProductId instanceof Map
      ? weightByProductId
      : new Map(
          Array.from(weightByProductId).map((p) => [p.id, p.weightKg] as const),
        );
  let sum = 0;
  let any = false;
  for (const line of lines) {
    if (!line.productId) continue;
    const w = map.get(line.productId);
    if (w == null || w === '') continue;
    const weight = Number(w);
    const qty = Number(line.requestedQuantity);
    if (!Number.isFinite(weight) || !Number.isFinite(qty) || weight < 0 || qty <= 0) continue;
    any = true;
    sum += weight * qty;
  }
  return any ? Math.round(sum * 10000) / 10000 : null;
}

/** Authoritative order volume: Σ(unitVolume × quantity). */
export function calculateOrderVolume(
  lines: Array<{ productId: string; requestedQuantity: string | number }>,
  volumeByProductId: Map<string, number | string | null | undefined> | Iterable<{
    id: string;
    volumeCbm?: number | string | null;
  }>,
): number | null {
  return computeSuggestedVolumeCbm(lines, volumeByProductId);
}

/** Sum product.volumeCbm × qty; null if no usable volumes. */
export function computeSuggestedVolumeCbm(
  lines: Array<{ productId: string; requestedQuantity: string | number }>,
  volumeByProductId: Map<string, number | string | null | undefined> | Iterable<{
    id: string;
    volumeCbm?: number | string | null;
  }>,
): number | null {
  const map =
    volumeByProductId instanceof Map
      ? volumeByProductId
      : new Map(
          Array.from(volumeByProductId).map((p) => [p.id, p.volumeCbm] as const),
        );
  let sum = 0;
  let any = false;
  for (const line of lines) {
    if (!line.productId) continue;
    const v = map.get(line.productId);
    if (v == null || v === '') continue;
    const volume = Number(v);
    const qty = Number(line.requestedQuantity);
    if (!Number.isFinite(volume) || !Number.isFinite(qty) || volume < 0 || qty <= 0) continue;
    any = true;
    sum += volume * qty;
  }
  return any ? Math.round(sum * 1_000_000) / 1_000_000 : null;
}

export const SHIPPING_LOCKED_OUTBOUND_STATUSES = new Set([
  'ready_to_ship',
  'shipped',
  'delivered',
  'cancelled',
  'failed_delivery',
  'returned',
]);

export function isShippingConfigLocked(outboundStatus: string | null | undefined): boolean {
  if (!outboundStatus) return false;
  return SHIPPING_LOCKED_OUTBOUND_STATUSES.has(outboundStatus);
}

/** FIN-0221: manual USD/SYP rate only; an old automatic rate is read-only history. */
export type ShippingFxSettings = {
  mode: 'manual';
  direction: string;
  manualRate: number | null;
  activeRate: number | null;
  activeSource: 'manual' | null;
  lastSuccessfulAt: string | null;
  stale: boolean;
  usable: boolean;
  retiredAutomaticRate: { rate: number; at: string | null; source: string | null } | null;
  updatedAt: string | null;
};

export type ShippingFxSaveBody = {
  mode: 'manual';
  manualRate: number;
};

export const ShippingApi = {
  getFx(): Promise<ShippingFxSettings> {
    return api.get<ShippingFxSettings>('/shipping/fx').then((r) => r.data);
  },

  saveFx(body: ShippingFxSaveBody): Promise<ShippingFxSettings> {
    return api.put<ShippingFxSettings>('/shipping/fx', body).then((r) => r.data);
  },

  getOriginAddress(): Promise<ShippingOriginAddress | null> {
    return api.get<ShippingOriginAddress | null>('/shipping/origin-address').then((r) => r.data);
  },

  saveOriginAddress(body: ShippingOriginAddressInput): Promise<ShippingOriginAddress> {
    return api.put<ShippingOriginAddress>('/shipping/origin-address', body).then((r) => r.data);
  },

  /** Options for the OMS list "Carrier" filter (providers, Sila couriers, Manual, none). */
  carrierFilterOptions(): Promise<CarrierFilterOption[]> {
    return api.get<CarrierFilterOption[]>('/shipping/carrier-filter-options').then((r) => r.data);
  },

  listProviders(): Promise<ShippingProviderAdminView[]> {
    return api.get<ShippingProviderAdminView[]>('/shipping/providers').then((r) => r.data);
  },

  connectProvider(
    code: string,
    body: ConnectShippingProviderInput,
  ): Promise<ShippingProviderAdminView> {
    return api
      .post<ShippingProviderAdminView>(`/shipping/providers/${encodeURIComponent(code)}/connect`, body)
      .then((r) => r.data);
  },

  testProvider(code: string): Promise<ShippingProviderTestResult> {
    return api
      .post<ShippingProviderTestResult>(`/shipping/providers/${encodeURIComponent(code)}/test`)
      .then((r) => r.data);
  },

  disconnectProvider(code: string): Promise<ShippingProviderAdminView> {
    return api
      .post<ShippingProviderAdminView>(
        `/shipping/providers/${encodeURIComponent(code)}/disconnect`,
      )
      .then((r) => r.data);
  },

  /** M1-01b (FIN-0220, D-023): switch a carrier's webhook updates on or off (reason 3 to 500 characters). */
  setProviderWebhooks(
    code: string,
    body: { enabled: boolean; reason: string },
  ): Promise<{ ok: boolean; code: string; enabled: boolean; changed: boolean }> {
    return api
      .patch<{ ok: boolean; code: string; enabled: boolean; changed: boolean }>(
        `/shipping/providers/${encodeURIComponent(code)}/webhooks`,
        body,
      )
      .then((r) => r.data);
  },

  /** D-168: let a carrier collect lira, or stop it (super admin only, reason 3 to 500 characters). */
  setProviderLiraCod(
    code: string,
    body: { allowed: boolean; reason: string },
  ): Promise<{ ok: boolean; code: string; allowed: boolean; changed: boolean }> {
    return api
      .patch<{ ok: boolean; code: string; allowed: boolean; changed: boolean }>(
        `/shipping/providers/${encodeURIComponent(code)}/lira-cod`,
        body,
      )
      .then((r) => r.data);
  },

  registerWebhook(
    code: string,
    body: { webhookUrl: string; secret?: string },
  ): Promise<RegisterShippingWebhookResult> {
    return api
      .post<RegisterShippingWebhookResult>(
        `/shipping/providers/${encodeURIComponent(code)}/register-webhook`,
        body,
      )
      .then((r) => r.data);
  },

  retryShipment(
    outboundOrderId: string,
    body?: { acknowledgeNoExternalShipment?: boolean },
  ): Promise<{ ok: boolean }> {
    return api
      .post<{ ok: boolean }>(
        `/shipping/shipments/${encodeURIComponent(outboundOrderId)}/retry`,
        body ?? {},
      )
      .then((r) => r.data);
  },

  getAreaBoundary(params: {
    governorate?: string;
    city?: string;
    neighborhood?: string;
  }): Promise<ShippingAreaBoundary> {
    const qs = new URLSearchParams();
    if (params.governorate?.trim()) qs.set('governorate', params.governorate.trim());
    if (params.city?.trim()) qs.set('city', params.city.trim());
    if (params.neighborhood?.trim()) qs.set('neighborhood', params.neighborhood.trim());
    return api
      .get<ShippingAreaBoundary>(`/shipping/geo/boundary?${qs.toString()}`)
      .then((r) => r.data);
  },

  listBabelCities(): Promise<BabelGeoCity[]> {
    return api.get<BabelGeoCity[]>('/shipping/babel/geo/cities').then((r) => r.data);
  },

  listBabelAreas(cityId: number): Promise<BabelGeoArea[]> {
    return api
      .get<BabelGeoArea[]>(`/shipping/babel/geo/cities/${cityId}/areas`)
      .then((r) => r.data);
  },

  listBabelNeighbourhoods(areaId: number): Promise<BabelGeoNeighbourhood[]> {
    return api
      .get<BabelGeoNeighbourhood[]>(`/shipping/babel/geo/areas/${areaId}/neighbourhoods`)
      .then((r) => r.data);
  },

  resolveAddressFromPin(
    lat: number,
    lng: number,
  ): Promise<
    | {
        found: true;
        governorate: string;
        cityRegion: string;
        townNeighborhood: string;
        lat: number;
        lng: number;
        distanceMeters: number;
      }
    | {
        found: false;
        message: string;
        nearestLabel?: string;
        distanceMeters?: number;
      }
  > {
    return api
      .post('/shipping/address/resolve-from-pin', { lat, lng })
      .then((r) => r.data);
  },

  resolveAddressFromNames(
    input: {
      governorate: string;
      cityRegion: string;
      townNeighborhood: string;
    },
    signal?: AbortSignal,
  ): Promise<
    | {
        found: true;
        lat: number;
        lng: number;
        source: 'neighborhood' | 'city' | 'governorate';
        resolvedLabel: string;
      }
    | { found: false; message: string }
  > {
    return api
      .post('/shipping/address/resolve-from-names', input, { signal })
      .then((r) => r.data);
  },

  /** The fee we charge for a destination, from the configured fee rates (super admin only). Read only. */
  previewClientFee(body: {
    scope: 'local';
    companyId?: string;
    governorate: string;
    cityRegion: string;
    townNeighborhood?: string;
    weightKg: number;
  }): Promise<{ amount: number; currency: string; groupNameAr?: string; isClientSpecific?: boolean }> {
    return api.post('/shipping/fee-rates/preview', body).then((r) => r.data);
  },

  quoteRates(body: QuoteShippingRatesInput, signal?: AbortSignal): Promise<QuoteShippingRatesResult> {
    return api.post<QuoteShippingRatesResult>('/shipping/rates', body, { signal }).then((r) => r.data);
  },

  bulkPreview(outboundOrderIds: string[]): Promise<BulkShippingPreviewResult> {
    return api
      .post<BulkShippingPreviewResult>('/shipping/bulk/preview', { outboundOrderIds })
      .then((r) => r.data);
  },

  bulkConfirm(
    items: BulkShippingConfirmItem[],
  ): Promise<BulkShippingJobView> {
    return api
      .post<BulkShippingJobView>('/shipping/bulk/jobs', { items })
      .then((r) => r.data);
  },

  bulkGetJob(jobId: string): Promise<BulkShippingJobView> {
    return api
      .get<BulkShippingJobView>(`/shipping/bulk/jobs/${encodeURIComponent(jobId)}`)
      .then((r) => r.data);
  },

  bulkRetryItem(
    jobId: string,
    outboundOrderId: string,
    body?: { acknowledgeNoExternalShipment?: boolean },
  ): Promise<BulkShippingJobView> {
    return api
      .post<BulkShippingJobView>(
        `/shipping/bulk/jobs/${encodeURIComponent(jobId)}/items/${encodeURIComponent(outboundOrderId)}/retry`,
        body ?? {},
      )
      .then((r) => r.data);
  },

  bulkGetLabels(jobId: string): Promise<BulkShippingLabelsResult> {
    return api
      .get<BulkShippingLabelsResult>(
        `/shipping/bulk/jobs/${encodeURIComponent(jobId)}/labels`,
      )
      .then((r) => r.data);
  },
};

export type BulkShippingPreviewLine = {
  outboundOrderId: string;
  orderNumber: string;
  omsOrderNumber: string | null;
  companyId: string;
  companyName: string | null;
  weightKg: number | null;
  volumeCbm: number | null;
  currentMethod: ShippingMethod;
  currentProviderCode: string | null;
  quotes: Array<{
    providerCode: string;
    providerName: string;
    price: number;
    currency: string;
    serviceId?: string | null;
    serviceName?: string | null;
    deliveryType?: string | null;
    supportedCodCurrencies?: string[];
  }>;
  recommendedProviderCode: string | null;
  recommendedPrice: number | null;
  recommendedCurrency: string | null;
  selectedProviderCode: string;
  recommendationNote: string | null;
  labelDeliveryHint: string;
  codAmount?: number | null;
  codCurrency?: string | null;
  supportedCodCurrencies?: string[];
};

export type BulkShippingSelectableProvider = {
  code: string;
  name: string;
  supportsQuote: boolean;
  supportsLabelPrinting: boolean;
  labelDelivery: string;
  connected: boolean;
};

export type BulkShippingPreviewResult = {
  lines: BulkShippingPreviewLine[];
  /** D-168: one estimate per currency; the single total only when there is one currency. */
  estimatedTotals?: Array<{ currency: string; amount: string }>;
  estimatedTotalCost: number | null;
  estimatedCurrency: string | null;
  selectableProviders: BulkShippingSelectableProvider[];
};

export type BulkShippingConfirmItem = {
  outboundOrderId: string;
  providerCode: string;
  quotedPrice?: number | null;
  quotedCurrency?: string | null;
  recommendedProviderCode?: string | null;
};

export type BulkShippingJobItemView = {
  id: string;
  outboundOrderId: string;
  status: 'pending' | 'processing' | 'succeeded' | 'skipped' | 'failed';
  selectedProviderCode: string;
  recommendedProviderCode: string | null;
  quotedPrice: string | null;
  quotedCurrency: string | null;
  externalAwb: string | null;
  labelCapability: string | null;
  lastErrorSafe: string | null;
  processedAt: string | null;
  orderNumber: string | null;
  omsOrderNumber: string | null;
  companyName: string | null;
  outboundStatus: string | null;
};

export type BulkShippingJobView = {
  id: string;
  status:
    | 'pending'
    | 'processing'
    | 'completed'
    | 'completed_with_errors'
    | 'failed'
    | 'cancelled';
  totalCount: number;
  successCount: number;
  failedCount: number;
  skippedCount: number;
  progressPercent: number;
  estimatedTotals?: Array<{ currency: string; amount: string }>;
  estimatedTotalCost: string | null;
  estimatedCurrency: string | null;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  items: BulkShippingJobItemView[];
};

export type BulkShippingLabelsResult = {
  jobId: string;
  labels: Array<{
    outboundOrderId: string;
    orderNumber: string;
    awb: string | null;
    providerCode: string;
    labelDelivery: string;
    url?: string;
    pdfBase64?: string;
    message: string;
  }>;
};

/** Post-release carrier catch-up (2026-12-12): polled carrier statuses the order has not reached. */
export type CatchUpBlockReason =
  | 'not_left_warehouse'
  | 'order_returned'
  | 'order_cancelled'
  | 'order_delivered'
  | 'updates_stopped'
  | 'carrier_switch_off'
  | 'cod_paid_out'
  | 'in_progress';

export type CatchUpRow = {
  orderId: string;
  orderNumber: string;
  companyId: string;
  carrierCode: string;
  carrierName: string | null;
  awb: string | null;
  orderStatus: string;
  carrierStatus: string;
  carrierLabelAr: string;
  carrierLabelEn: string;
  carrierRawStatus: string | null;
  carrierText: string | null;
  eventAt: string | null;
  polledAt: string;
  eventId: string;
  canApply: boolean;
  blockedReason: CatchUpBlockReason | null;
  blockedMessage: string | null;
};

export type CatchUpReport = { since: string; generatedAt: string; rows: CatchUpRow[] };

export type CatchUpApplyResult = {
  orderId: string;
  orderNumber: string | null;
  outcome: 'applied' | 'already_applied' | 'refused' | 'recorded_only' | 'nothing_to_apply';
  reason?: CatchUpBlockReason;
  action?: string;
  message: string;
};

export const ReleaseCatchUpApi = {
  report(since: string): Promise<CatchUpReport> {
    return api.get<CatchUpReport>('/shipping/release-catch-up', { params: { since } }).then((r) => r.data);
  },

  apply(body: { since: string; orderIds: string[] }): Promise<{ results: CatchUpApplyResult[] }> {
    return api
      .post<{ results: CatchUpApplyResult[] }>('/shipping/release-catch-up/apply', body)
      .then((r) => r.data);
  },
};
